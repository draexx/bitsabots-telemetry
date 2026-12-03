export type NodeStatus = "OPERATIONAL" | "DEGRADED" | "DOWN";

export interface Env {
  STATUS_KV: KVNamespace;
  CF_VERSION_METADATA?: {
    id: string;
    tag: string;
    timestamp: string;
  };
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
}

export interface TargetNode {
  id: string;
  name: string;
  url: string;
}

export interface NodeMetric {
  id: string;
  name: string;
  url: string;
  status: NodeStatus;
  httpCode: number;
  latencyMs: number;
  checkedAt: string;
}

export interface StoredTelemetry {
  updatedAt: string;
  nodes: NodeMetric[];
  logs: string[];
  lastAlertStates: Record<string, NodeStatus>;
}

export interface PublicTelemetry {
  service: {
    name: string;
    brand: string;
    ecosystem: string;
    console: string;
    endpoint: string;
    version: string;
    deployedAt: string | null;
  };
  updatedAt: string;
  nodes: NodeMetric[];
  logs: string[];
}

export interface TelegramUpdate {
  update_id: number;
  message?: {
    chat?: {
      id?: number;
    };
    text?: string;
  };
}
