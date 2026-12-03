import { sendStatusSummary } from "./telegram";
import {
  readStoredTelemetry,
  runHealthChecks,
  toPublicTelemetry,
} from "./telemetry";
import type { Env, TelegramUpdate } from "./types";

const ALLOWED_ORIGINS = new Set([
  "https://pedrocarranza.com",
  "https://www.pedrocarranza.com",
  "http://localhost:4321",
  "http://127.0.0.1:4321",
]);

function securityHeaders(): Record<string, string> {
  return {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "interest-cohort=()",
  };
}

function corsHeaders(requestOrigin: string | null): Record<string, string> {
  const allowedOrigin =
    requestOrigin && ALLOWED_ORIGINS.has(requestOrigin) ? requestOrigin : null;

  return {
    ...(allowedOrigin ? { "Access-Control-Allow-Origin": allowedOrigin } : {}),
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  };
}

function jsonResponse(
  body: unknown,
  init?: ResponseInit,
  requestOrigin?: string | null,
): Response {
  return new Response(JSON.stringify(body), {
    ...init,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...securityHeaders(),
      ...corsHeaders(requestOrigin ?? null),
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
  if (!env.TELEGRAM_WEBHOOK_SECRET) {
    console.error("TELEGRAM_WEBHOOK_SECRET is not configured");
    return new Response("Service Unavailable", { status: 503 });
  }

  if (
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
      const telemetry = await readStoredTelemetry(env);
      if (!telemetry) {
        throw new Error("Telemetry has not been initialized by the cron job");
      }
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

  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const requestOrigin = request.headers.get("Origin");

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          ...securityHeaders(),
          ...corsHeaders(requestOrigin),
        },
      });
    }

    if (url.pathname === "/webhook") {
      if (request.method !== "POST") {
        return jsonResponse(
          { error: "Method not allowed" },
          { status: 405 },
          requestOrigin,
        );
      }
      return handleWebhook(request, env);
    }

    if (request.method !== "GET" || url.pathname !== "/") {
      return jsonResponse(
        { error: "Not found" },
        { status: 404 },
        requestOrigin,
      );
    }

    try {
      const edgeCache =
        typeof caches === "undefined"
          ? undefined
          : (caches as CacheStorage & { default: Cache }).default;
      const cacheUrl = new URL("/__telemetry_cache", url.origin);
      cacheUrl.searchParams.set("origin", requestOrigin ?? "");
      const cacheKey = new Request(cacheUrl);
      const cached = await edgeCache?.match(cacheKey);
      if (cached) return cached;

      const stored = await readStoredTelemetry(env);
      if (!stored) {
        console.error("Telemetry has not been initialized by the cron job");
        return jsonResponse(
          { error: "Telemetry data is temporarily unavailable" },
          { status: 503 },
          requestOrigin,
        );
      }

      const response = jsonResponse(
        toPublicTelemetry(stored, env, `${url.origin}/`),
        {
          headers: {
            "Cache-Control": "public, max-age=60, s-maxage=60",
          },
        },
        requestOrigin,
      );
      if (edgeCache) ctx.waitUntil(edgeCache.put(cacheKey, response.clone()));
      return response;
    } catch (error) {
      console.error("Telemetry request failed", error);
      return jsonResponse(
        { error: "Telemetry data is temporarily unavailable" },
        { status: 503 },
        requestOrigin,
      );
    }
  },
};

export default worker;
