import {
  DEGRADED_LATENCY_MS,
  MAX_LOG_ENTRIES,
  REQUEST_TIMEOUT_MS,
  TARGET_NODES,
  TELEMETRY_KEY,
} from "./config";
import { notifyStatusTransition } from "./telegram";
import type {
  Env,
  NodeMetric,
  NodeStatus,
  PublicTelemetry,
  StoredTelemetry,
  TargetNode,
} from "./types";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown error";
}

function isNodeStatus(value: unknown): value is NodeStatus {
  return value === "OPERATIONAL" || value === "DEGRADED" || value === "DOWN";
}

function isStoredTelemetry(value: unknown): value is StoredTelemetry {
  if (!value || typeof value !== "object") return false;

  const candidate = value as Partial<StoredTelemetry>;
  return (
    typeof candidate.updatedAt === "string" &&
    Array.isArray(candidate.nodes) &&
    Array.isArray(candidate.logs) &&
    candidate.logs.every((entry) => typeof entry === "string") &&
    !!candidate.lastAlertStates &&
    typeof candidate.lastAlertStates === "object" &&
    Object.values(candidate.lastAlertStates).every(isNodeStatus)
  );
}

function emptyTelemetry(): StoredTelemetry {
  return {
    updatedAt: "",
    nodes: [],
    logs: [],
    lastAlertStates: {},
  };
}

export async function readStoredTelemetry(
  env: Env,
): Promise<StoredTelemetry | null> {
  const raw = await env.STATUS_KV.get(TELEMETRY_KEY);
  if (!raw) return null;

  const parsed: unknown = JSON.parse(raw);
  return isStoredTelemetry(parsed) ? parsed : null;
}

export function toPublicTelemetry(
  data: StoredTelemetry,
  env: Env,
  endpoint: string,
): PublicTelemetry {
  return {
    service: {
      name: "BitsaBots Live Telemetry",
      brand: "Pedro Carranza · Software Strategist",
      ecosystem: "pedrocarranza.com",
      console: "https://pedrocarranza.com/bitsabots/monitor/",
      endpoint,
      version:
        env.CF_VERSION_METADATA?.tag ||
        env.CF_VERSION_METADATA?.id ||
        "development",
      deployedAt: env.CF_VERSION_METADATA?.timestamp || null,
    },
    updatedAt: data.updatedAt,
    nodes: data.nodes,
    logs: data.logs,
  };
}

async function checkTarget(target: TargetNode): Promise<NodeMetric> {
  const startedAt = Date.now();
  const checkedAt = new Date().toISOString();

  try {
    const response = await fetch(target.url, {
      headers: { "User-Agent": "BitsaBots-Sentinel/1.0" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const latencyMs = Date.now() - startedAt;

    await response.body?.cancel();

    return {
      ...target,
      status: !response.ok
        ? "DOWN"
        : latencyMs > DEGRADED_LATENCY_MS
          ? "DEGRADED"
          : "OPERATIONAL",
      httpCode: response.status,
      latencyMs,
      checkedAt,
    };
  } catch {
    return {
      ...target,
      status: "DOWN",
      httpCode: 0,
      latencyMs: Date.now() - startedAt,
      checkedAt,
    };
  }
}

function logMetric(metric: NodeMetric): string {
  const time = metric.checkedAt.slice(11, 19);
  const level =
    metric.status === "OPERATIONAL"
      ? "SUCCESS"
      : metric.status === "DEGRADED"
        ? "WARN"
        : "ERROR";
  const response =
    metric.httpCode === 0 ? "UNREACHABLE / TIMEOUT" : `HTTP ${metric.httpCode}`;

  return `${time} [${level}] ${metric.id} -> ${response} (${metric.latencyMs}ms)`;
}

export async function runHealthChecks(env: Env): Promise<StoredTelemetry> {
  const previous = (await readStoredTelemetry(env)) ?? emptyTelemetry();
  const nodes = await Promise.all(TARGET_NODES.map(checkTarget));
  const logs = [...nodes.map(logMetric), ...previous.logs];
  const lastAlertStates = { ...previous.lastAlertStates };

  for (const metric of nodes) {
    const previousStatus = previous.lastAlertStates[metric.id] ?? "OPERATIONAL";
    lastAlertStates[metric.id] = metric.status;

    if (metric.status === previousStatus) continue;

    try {
      await notifyStatusTransition(env, metric, previousStatus);
    } catch (error) {
      logs.unshift(
        `${new Date().toISOString().slice(11, 19)} [WARN] ${metric.id} -> Telegram alert failed: ${errorMessage(error)}`,
      );
    }
  }

  const telemetry: StoredTelemetry = {
    updatedAt: new Date().toISOString(),
    nodes,
    logs: logs.slice(0, MAX_LOG_ENTRIES),
    lastAlertStates,
  };

  await env.STATUS_KV.put(TELEMETRY_KEY, JSON.stringify(telemetry));
  return telemetry;
}
