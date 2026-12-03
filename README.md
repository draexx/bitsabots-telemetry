# BitsaBots Telemetry

Monitor de disponibilidad y latencia para Cloudflare Workers, con persistencia
en Cloudflare KV, ejecuciones programadas cada cinco minutos, API JSON y
alertas/comandos mediante Telegram.

## Funciones

- Comprueba los nodos productivos de BitsaBots.
- Clasifica cada nodo como `OPERATIONAL`, `DEGRADED` o `DOWN`.
- Conserva los últimos 20 eventos en KV.
- Envía alertas solo cuando cambia el estado de un nodo.
- Expone `GET /` con CORS restringido al dominio principal y caché edge de 60 segundos.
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

`GET /` sirve únicamente la última muestra guardada por el cron. No ejecuta
health checks por petición, evitando que visitas públicas amplifiquen tráfico
hacia los sitios monitorizados. La primera petición antes de que se ejecute el
cron devuelve `503`.

La respuesta se almacena en caché edge durante 60 segundos y devuelve:

```json
{
  "service": {
    "name": "BitsaBots Live Telemetry",
    "brand": "Pedro Carranza · Software Strategist",
    "ecosystem": "pedrocarranza.com",
    "console": "https://pedrocarranza.com/bitsabots/monitor/",
    "endpoint": "https://telemetry.pedrocarranza.com/",
    "version": "<versión o ID del despliegue Cloudflare>",
    "deployedAt": "2026-12-01T00:00:00.000Z"
  },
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
`name`, `brand` y `ecosystem` identifican el servicio, mientras que `endpoint`,
`version` y `deployedAt` se obtienen del despliegue activo. Esto permite que el
frontend muestre siempre la URL y versión realmente publicadas.

`keep_vars` evita que futuros despliegues Git eliminen secretos existentes que
no estén declarados en el archivo. Restaurar o rotar un secreto eliminado sigue
requiriendo agregarlo manualmente en **Settings → Variables and Secrets**.

## Protección adicional en Cloudflare

- El Worker limita CORS a `pedrocarranza.com`, `www.pedrocarranza.com` y los
  orígenes locales de Astro.
- `GET /` usa caché edge de 60 segundos y nunca inicia health checks.
- `POST /webhook` requiere obligatoriamente
  `X-Telegram-Bot-Api-Secret-Token`.

Para limitar abusos antes de llegar al Worker, configura opcionalmente una regla
en **Cloudflare → Security → WAF → Rate limiting rules** para el hostname
`telemetry.pedrocarranza.com`, por ejemplo 30 peticiones cada 10 segundos por
IP. La disponibilidad de esta regla depende del plan; verifica las cuotas antes
de activarla.

## Nodos monitorizados

Los nodos monitorizados están declarados en [`src/config.ts`](./src/config.ts).
Si un servicio aún no está disponible públicamente, elimina temporalmente su
entrada para evitar alertas falsas.
