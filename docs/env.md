# `.env` configuration

Klipin reads one `.env` file at the **repo root** (`klipin/.env`). The full template, with a comment per variable, is
[`.env.example`](../.env.example). Every new or changed variable must be added there too.

```bash
cp .env.example .env      # Windows: copy .env.example .env
```

`.env` is in `.gitignore` and `.dockerignore`. Never commit it, and never paste its contents into chats or issues.

## Who reads `.env`

| How you run Klipin | How `.env` is read |
|---|---|
| Docker dev (`docker-compose.dev.yml`) | Optional `env_file`. Database, Redis, storage, SMTP (Mailpit) and `PUBLIC_URL` are **overridden** by compose. Compose also reads `COMPOSE_PROFILES` and the `DEV_*` variables from it. |
| Docker production (`docker-compose.yml`) | Required `env_file`. Only `DATABASE_URL` and `REDIS_URL` are overridden by compose. |
| Without Docker (`npm run dev`) | `apps/api/src/config.ts` loads `apps/api/.env`, then the root `.env` (dotenv). |

## Applying changes

`.env` is only read when a container is **created**, so a plain `restart` is not enough:

```bash
docker compose -f docker-compose.dev.yml up -d     # dev: recreates every container whose settings changed
docker compose up -d                               # production
```

To check whether an integration was picked up, open the workspace settings page (Pengaturan → Akun sosial media).
Platforms that are not configured say the server admin has not set them up yet.

## Variables by group

### Required in production

| Variable | Value |
|---|---|
| `PUBLIC_URL` | Public URL of the web app, e.g. `https://klipin.example.com`. Used for OAuth redirects, email links, CORS and the `secure` cookie flag. |
| `DOMAIN` | Domain for Caddy (automatic HTTPS), e.g. `klipin.example.com`. |
| `JWT_SECRET` | Random, `openssl rand -hex 32`. Changing it signs every user out. |
| `ENCRYPTION_KEY` | Random, `openssl rand -hex 32`. Encrypts OAuth tokens and BYOK API keys. **Never change it** once accounts are connected, or the stored tokens can no longer be decrypted. |
| `POSTGRES_PASSWORD` | Production database password. |

In development `JWT_SECRET` and `ENCRYPTION_KEY` have built-in defaults, so `change-me` is fine.

### Development only (`docker-compose.dev.yml`)

| Variable | Value |
|---|---|
| `COMPOSE_PROFILES` | Set to `tunnel` to also run ngrok (HTTPS tunnel, e.g. for TikTok). See [dev-tunnel.md](dev-tunnel.md). |
| `NGROK_AUTHTOKEN` | Authtoken of **each developer's own** ngrok account. |
| `DEV_PUBLIC_URL` | Your ngrok dev domain, e.g. `https://name.ngrok-free.dev`. Empty = `http://localhost:3300`. |
| `DEV_WEB_PORT`, `DEV_API_PORT`, `DEV_DB_PORT`, `DEV_MAIL_PORT`, `DEV_NGROK_PORT` | Host ports, if they clash (defaults 3300, 4400, 5544, 8026, 4040). |

### AI

| Variable | Value |
|---|---|
| `GEMINI_API_KEY` | Google Gemini API key for the AI series media: character sheets (Nano Banana) and shot videos (Gemini Omni Flash). The operator pays per image and per second of video (see docs/PRICING.md); the API project needs billing enabled. Required while a series provider is `gemini`. |
| `SERIES_IMAGE_PROVIDER` | Engine drawing character sheets (default `gemini`, the only one for now). An unknown value stops the API at start. |
| `SERIES_VIDEO_PROVIDER` | Engine generating shot videos from the shot text and the characters' sheets (default `gemini`, the only one for now). An unknown value stops the API at start. |
| `ANTHROPIC_API_KEY` | Platform key for "Klipin AI" (clip suggestions, upload metadata, caption translation). The operator pays for it and charges workspaces in credits. |
| `AI_STANDARD_MODEL`, `AI_PREMIUM_MODEL` | Defaults `claude-haiku-5-5` and `claude-sonnet-5-5`. The credit rates in [PRICING.md](PRICING.md) assume these models' prices. |
| `OPENAI_API_KEY`, `OPENAI_BASE_URL` | Only when a tier model above is not `claude-*` (self-hosting, e.g. Ollama). |

### Social integrations

| Variables | Guide |
|---|---|
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | [youtube.md](youtube.md) (also "Sign in with Google") |
| `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` | [tiktok.md](tiktok.md) |
| `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET`, `FACEBOOK_GRAPH_VERSION` | [meta.md](meta.md) (Facebook and Instagram share one app) |

### Billing

| Variable | Value |
|---|---|
| `BILLING_ENABLED` | `false` = self-hosted mode: no credits, plans or file cleanup. |
| `MIDTRANS_SERVER_KEY`, `MIDTRANS_IS_PRODUCTION` | [midtrans.md](midtrans.md) |

### Email

`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`, `REQUIRE_EMAIL_VERIFICATION`.
See [email.md](email.md). Docker dev sends everything to Mailpit.

| Variable | Value |
|---|---|
| `SUPPORT_EMAIL` | Contact address shown on `/privacy` and `/terms`, where users send account deletion requests and questions. Platform reviews (Meta, Google, TikTok) expect one. Baked in when the web app is **built**, like `PUBLIC_URL`, so rebuild web after changing it. Empty = no address shown. |

### Operations

| Variable | Value |
|---|---|
| `TTS_PREVIEWS_PER_DAY` | Voice previews per user per day (default 100). |
| `WORKER_CONCURRENCY` | Heavy jobs in parallel. Match the CPU core count. |
| `MAX_UPLOAD_MB` | Maximum upload size (default 4096). |
| `WHISPER_MODEL`, `WHISPER_THREADS` | whisper.cpp model. `ggml-medium.bin` is more accurate for Indonesian but slower. |

Tool paths (`FFMPEG_BIN`, `YTDLP_BIN`, `PYTHON_BIN`, `REFRAME_SCRIPT`, …) are already correct inside Docker. Change
them only when running without Docker.
