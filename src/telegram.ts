import type { Env, NodeMetric, NodeStatus } from "./types";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export async function sendTelegramMessage(
  env: Env,
  text: string,
  chatId = env.TELEGRAM_CHAT_ID,
): Promise<void> {
  if (!env.TELEGRAM_BOT_TOKEN || !chatId) {
    throw new Error("Telegram credentials are not configured");
  }

  const response = await fetch(
    `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
    },
  );

  if (!response.ok) {
    throw new Error(`Telegram API returned HTTP ${response.status}`);
  }
}

export async function notifyStatusTransition(
  env: Env,
  metric: NodeMetric,
  previousStatus: NodeStatus,
): Promise<void> {
  const recovered = metric.status === "OPERATIONAL";
  const title = recovered
    ? "SERVICIO RECUPERADO"
    : metric.status === "DOWN"
      ? "NODO CAÍDO / INACCESIBLE"
      : "NODO DEGRADADO";
  const icon = recovered ? "✅" : metric.status === "DOWN" ? "🔥" : "⚠️";
  const http = metric.httpCode === 0 ? "Sin respuesta HTTP" : `HTTP ${metric.httpCode}`;

  await sendTelegramMessage(
    env,
    [
      `${icon} <b>${title}</b>`,
      `• Nodo: <code>${escapeHtml(metric.id)}</code>`,
      `• URL: ${escapeHtml(metric.url)}`,
      `• Estado: <b>${escapeHtml(metric.status)}</b> (${previousStatus} → ${metric.status})`,
      `• Respuesta: ${escapeHtml(http)}`,
      `• Latencia: ${metric.latencyMs}ms`,
    ].join("\n"),
  );
}

export async function sendStatusSummary(
  env: Env,
  nodes: readonly NodeMetric[],
  chatId: string,
): Promise<void> {
  const summary = nodes
    .map(
      (node) =>
        `• <b>${escapeHtml(node.id)}</b>: ${escapeHtml(node.status)} (${node.latencyMs}ms)`,
    )
    .join("\n");

  await sendTelegramMessage(
    env,
    `📊 <b>Estado Actual BitsaBots</b>\n\n${summary}`,
    chatId,
  );
}
