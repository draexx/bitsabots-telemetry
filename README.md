# BitsaBots Telemetry

Monitor de disponibilidad y latencia para Cloudflare Workers, con persistencia
en Cloudflare KV, ejecuciones programadas cada cinco minutos, API JSON y
alertas/comandos mediante Telegram.

## Funciones

- Comprueba los nodos productivos de BitsaBots.
- Clasifica cada nodo como `OPERATIONAL`, `DEGRADED` o `DOWN`.
- Conserva los últimos 20 eventos en KV.
- Envía alertas solo cuando cambia el estado de un nodo.
- Expone `GET /` con CORS para el frontend Astro.
- Acepta `/status` desde Telegram en `POST /webhook`.
- Excluye los datos internos de alertas de la respuesta pública.

## Stack

- Cloudflare Workers
- Cloudflare KV
- TypeScript estricto
- pnpm
- Vitest

No se ejecuta `wrangler` localmente. El archivo
[`wrangler.jsonc`](./wrangler.jsonc) solo describe el entrypoint y el cron que
consume la integración Git de Cloudflare.

## Desarrollo local

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm run check
```

Si Corepack ya activó pnpm en el equipo, los comandos equivalentes son
`pnpm install --frozen-lockfile` y `pnpm run check`.

## Despliegue desde Cloudflare

1. Sube este repositorio a GitHub.
2. En Cloudflare, crea un Worker y selecciona **Connect to Git**.
3. Conecta este repositorio y habilita los despliegues de la rama `main`.
4. Usa `pnpm install --frozen-lockfile && pnpm run check` como comando de build.
5. En **Workers & Pages → Storage & Databases → KV**, crea un namespace.
6. En **Settings → Bindings**, vincula el namespace con el nombre `STATUS_KV`.
7. En **Settings → Variables and Secrets**, añade:
   - `TELEGRAM_BOT_TOKEN` como **Secret**
   - `TELEGRAM_CHAT_ID` como **Secret**
   - `TELEGRAM_WEBHOOK_SECRET` como **Secret**
8. En **Settings → Triggers**, confirma el cron `*/5 * * * *`.
9. Publica el Worker desde el dashboard.

Los secretos deben configurarse como valores cifrados en Cloudflare. No los
agregues al repositorio ni a `.env` locales.

Si Cloudflare ofrece sincronizar las variables agregándolas a `vars` en
`wrangler.jsonc` o `wrangler.toml`, rechaza la sincronización. El objeto `vars`
guarda los valores como texto legible y los publicaría al sincronizar Git. Los
bindings del Worker ya reciben los secretos por nombre sin declararlos en el
archivo de configuración.

### Registrar el webhook de Telegram

Usa la URL del Worker publicada por Cloudflare y registra el mismo secreto
configurado en `TELEGRAM_WEBHOOK_SECRET`:

```sh
read -rsp "Telegram bot token: " TELEGRAM_BOT_TOKEN
echo
read -rsp "Webhook secret: " TELEGRAM_WEBHOOK_SECRET
echo

curl --fail-with-body -X POST \
  "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/setWebhook" \
  --data-urlencode \
  "url=https://URL-DE-TU-WORKER/webhook" \
  --data-urlencode \
  "secret_token=${TELEGRAM_WEBHOOK_SECRET}"
```

Para obtener `TELEGRAM_CHAT_ID`, envía `/start` al bot y consulta `getUpdates`
antes de registrar el webhook.

## Contrato de API

`GET /` devuelve:

```json
{
  "updatedAt": "2026-12-01T00:00:00.000Z",
  "nodes": [
    {
      "id": "WEB-CORE",
      "name": "Portal Principal (Astro)",
      "url": "https://pedrocarranza.com",
      "status": "OPERATIONAL",
      "httpCode": 200,
      "latencyMs": 120,
      "checkedAt": "2026-12-01T00:00:00.000Z"
    }
  ],
  "logs": ["00:00:00 [SUCCESS] WEB-CORE -> HTTP 200 (120ms)"]
}
```

Configura la URL del Worker como origen de telemetría en la página Astro.

## Nodos monitorizados

Los nodos monitorizados están declarados en [`src/config.ts`](./src/config.ts).
Si un servicio aún no está disponible públicamente, elimina temporalmente su
entrada para evitar alertas falsas.
