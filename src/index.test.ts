import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "./index";
import { TELEMETRY_KEY } from "./config";
import { runHealthChecks } from "./telemetry";
import type { Env, StoredTelemetry } from "./types";

class MemoryKV {
  private readonly values = new Map<string, string>();

  async get(key: string): Promise<string | null> {
    return this.values.get(key) ?? null;
  }

  async put(key: string, value: string): Promise<void> {
    this.values.set(key, value);
  }
}

function createEnv(kv = new MemoryKV()): Env {
  return {
    STATUS_KV: kv as unknown as KVNamespace,
    TELEGRAM_BOT_TOKEN: "test-token",
    TELEGRAM_CHAT_ID: "123456",
    TELEGRAM_WEBHOOK_SECRET: "webhook-secret",
  };
}

function executionContext(): ExecutionContext {
  return {
    waitUntil: vi.fn(),
    passThroughOnException: vi.fn(),
  } as unknown as ExecutionContext;
}

async function invoke(
  request: Request,
  env: Env,
): Promise<Response> {
  if (!worker.fetch) throw new Error("Worker fetch handler is not defined");
  type WorkerRequest = Parameters<typeof worker.fetch>[0];
  return worker.fetch(
    request as unknown as WorkerRequest,
    env,
    executionContext(),
  );
}

function mockSuccessfulTargets(): ReturnType<typeof vi.fn> {
  return vi.fn(async () => new Response(null, { status: 200 }));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("telemetry Worker", () => {
  it("serves cached public telemetry without exposing internal alert state", async () => {
    const kv = new MemoryKV();
    const stored: StoredTelemetry = {
      updatedAt: "2026-12-01T00:00:00.000Z",
      nodes: [
        {
          id: "WEB-CORE",
          name: "Portal Principal (Astro)",
          url: "https://pedrocarranza.com",
          status: "OPERATIONAL",
          httpCode: 200,
          latencyMs: 42,
          checkedAt: "2026-12-01T00:00:00.000Z",
        },
      ],
      logs: ["00:00:00 [SUCCESS] WEB-CORE -> HTTP 200 (42ms)"],
      lastAlertStates: { "WEB-CORE": "OPERATIONAL" },
    };
    await kv.put(TELEMETRY_KEY, JSON.stringify(stored));
    const fetchMock = mockSuccessfulTargets();
    vi.stubGlobal("fetch", fetchMock);

    const response = await invoke(
      new Request("https://monitor.example/", {
        headers: { Origin: "https://pedrocarranza.com" },
      }),
      createEnv(kv),
    );
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(
      "https://pedrocarranza.com",
    );
    expect(response.headers.get("Cache-Control")).toBe(
      "public, max-age=60, s-maxage=60",
    );
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(body).toEqual({
      service: {
        name: "BitsaBots Live Telemetry",
        brand: "Pedro Carranza · Software Strategist",
        ecosystem: "pedrocarranza.com",
        console: "https://pedrocarranza.com/bitsabots/monitor/",
        endpoint: "https://monitor.example/",
        version: "development",
        deployedAt: null,
      },
      updatedAt: stored.updatedAt,
      nodes: stored.nodes,
      logs: stored.logs,
    });
    expect(body).not.toHaveProperty("lastAlertStates");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects Telegram webhooks with an invalid secret token", async () => {
    const fetchMock = mockSuccessfulTargets();
    vi.stubGlobal("fetch", fetchMock);

    const response = await invoke(
      new Request("https://monitor.example/webhook", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Telegram-Bot-Api-Secret-Token": "wrong",
        },
        body: JSON.stringify({ update_id: 1 }),
      }),
      createEnv(),
    );

    expect(response.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not run target checks when telemetry has not been initialized", async () => {
    const fetchMock = mockSuccessfulTargets();
    vi.stubGlobal("fetch", fetchMock);

    const response = await invoke(
      new Request("https://monitor.example/"),
      createEnv(),
    );

    expect(response.status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("replies to /status using the latest cron data", async () => {
    const kv = new MemoryKV();
    const stored: StoredTelemetry = {
      updatedAt: "2026-12-01T00:00:00.000Z",
      nodes: [
        {
          id: "WEB-CORE",
          name: "Portal Principal (Astro)",
          url: "https://pedrocarranza.com",
          status: "OPERATIONAL",
          httpCode: 200,
          latencyMs: 42,
          checkedAt: "2026-12-01T00:00:00.000Z",
        },
      ],
      logs: [],
      lastAlertStates: { "WEB-CORE": "OPERATIONAL" },
    };
    await kv.put(TELEMETRY_KEY, JSON.stringify(stored));
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, _init?: RequestInit) => {
        if (String(input).startsWith("https://api.telegram.org/")) {
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return new Response(null, { status: 200 });
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    const response = await invoke(
      new Request("https://monitor.example/webhook", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Telegram-Bot-Api-Secret-Token": "webhook-secret",
        },
        body: JSON.stringify({
          update_id: 2,
          message: { chat: { id: 123456 }, text: "/status" },
        }),
      }),
      createEnv(kv),
    );

    expect(response.status).toBe(200);
    expect(
      fetchMock.mock.calls.map(([input]) => String(input)),
    ).toEqual([
      "https://api.telegram.org/bottest-token/sendMessage",
    ]);
    const telegramCall = fetchMock.mock.calls.find(([input]) =>
      String(input).startsWith("https://api.telegram.org/"),
    );
    expect(telegramCall).toBeDefined();
    expect(String(telegramCall?.[1]?.body)).toContain("Estado Actual BitsaBots");
  });

  it("sends a recovery alert and stores the new alert state", async () => {
    const kv = new MemoryKV();
    const previous: StoredTelemetry = {
      updatedAt: "2026-11-30T00:00:00.000Z",
      nodes: [],
      logs: [],
      lastAlertStates: {
        "WEB-CORE": "DOWN",
        "QRE-NODE": "OPERATIONAL",
        "DSB-NODE": "OPERATIONAL",
        "DGS-NODE": "OPERATIONAL",
      },
    };
    await kv.put(TELEMETRY_KEY, JSON.stringify(previous));
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, _init?: RequestInit) => {
        if (String(input).startsWith("https://api.telegram.org/")) {
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return new Response(null, { status: 200 });
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    const env = createEnv(kv);
    await runHealthChecks(env);

    const persisted = JSON.parse(
      (await kv.get(TELEMETRY_KEY)) ?? "",
    ) as StoredTelemetry;
    expect(persisted.lastAlertStates["WEB-CORE"]).toBe("OPERATIONAL");
    const alertCalls = fetchMock.mock.calls.filter(([input]) =>
      String(input).startsWith("https://api.telegram.org/"),
    );
    expect(alertCalls).toHaveLength(1);
    expect(String(alertCalls[0]?.[1]?.body)).toContain(
      "SERVICIO RECUPERADO",
    );
  });
});
