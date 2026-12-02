import { sendStatusSummary } from "./telegram";
import {
  readStoredTelemetry,
  runHealthChecks,
  toPublicTelemetry,
} from "./telemetry";
import type { Env, TelegramUpdate } from "./types";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Telegram-Bot-Api-Secret-Token",
};

function jsonResponse(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), {
    ...init,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...CORS_HEADERS,
      ...init?.headers,
    },
  });
}

function isTelegramUpdate(value: unknown): value is TelegramUpdate {
  return (
    !!value &&
    typeof value === "object" &&
    "update_id" in value &&
    typeof value.update_id === "number"
  );
}

async function handleWebhook(request: Request, env: Env): Promise<Response> {
  if (
    env.TELEGRAM_WEBHOOK_SECRET &&
    request.headers.get("X-Telegram-Bot-Api-Secret-Token") !==
      env.TELEGRAM_WEBHOOK_SECRET
  ) {
    return new Response("Unauthorized", { status: 401 });
  }

  let update: unknown;
  try {
    update = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!isTelegramUpdate(update)) {
    return jsonResponse({ error: "Invalid Telegram update" }, { status: 400 });
  }

  const chatId = update.message?.chat?.id?.toString();
  const command = update.message?.text?.trim();

  if (
    chatId &&
    chatId === env.TELEGRAM_CHAT_ID &&
    command?.split(/\s+/, 1)[0]?.split("@", 1)[0] === "/status"
  ) {
    try {
      const telemetry = await runHealthChecks(env);
      await sendStatusSummary(env, telemetry.nodes, chatId);
    } catch (error) {
      console.error("Telegram /status command failed", error);
      return jsonResponse(
        { error: "Unable to complete /status command" },
        { status: 502 },
      );
    }
  }

  return new Response("OK");
}

const worker: ExportedHandler<Env> = {
  scheduled(_event, env, ctx) {
    ctx.waitUntil(runHealthChecks(env));
  },

  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (url.pathname === "/webhook") {
      if (request.method !== "POST") {
        return jsonResponse({ error: "Method not allowed" }, { status: 405 });
      }
      return handleWebhook(request, env);
    }

    if (request.method !== "GET" || url.pathname !== "/") {
      return jsonResponse({ error: "Not found" }, { status: 404 });
    }

    try {
      const stored = await readStoredTelemetry(env);
      const telemetry = stored ?? (await runHealthChecks(env));
      return jsonResponse(toPublicTelemetry(telemetry));
    } catch (error) {
      console.error("Telemetry request failed", error);
      return jsonResponse(
        { error: "Telemetry data is temporarily unavailable" },
        { status: 503 },
      );
    }
  },
};

export default worker;
