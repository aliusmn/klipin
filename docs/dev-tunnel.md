# Development HTTPS tunnel (ngrok in Docker)

> **Local development only.** The `ngrok` service exists only in `docker-compose.dev.yml` and runs only when the
> `tunnel` profile is on. The production stack (`docker-compose.yml`) uses your own domain through Caddy.

TikTok requires redirect URIs that **start with `https`**, so `http://localhost` is refused. A tunnel gives the Klipin
running on your laptop a public HTTPS URL. Google (YouTube) and Midtrans do not need one.

## How it works

```
Browser ─► https://<dev-domain> ─► ngrok (container) ─► caddy:80 ─┬─ /api/* ─► api:4000 (Fastify)
Browser ─► http://localhost:3300 ─────────────────────► caddy:80 ─┘   rest  ─► web:3000 (next dev)
```

- The dev stack runs the **production Caddyfile** (`deploy/Caddyfile`), so `/api` is routed as on the server. Large
  uploads go straight to Fastify on the same origin, from localhost and from the tunnel alike.
- `DEV_PUBLIC_URL` becomes `PUBLIC_URL` for the API, worker and web containers, so OAuth redirects, email links and
  CORS use the tunnel URL. `next.config.ts` adds that host to `allowedDevOrigins` so HMR keeps working.

## Setup (once per developer)

Every developer uses **their own ngrok account**. Free accounts get one fixed dev domain
(e.g. `random-name.ngrok-free.dev`) that stays the same across container restarts.

1. Sign up at https://ngrok.com. There is nothing to install: the agent runs in a container.
2. From the ngrok dashboard, copy:
   - the **Authtoken** (*Getting Started → Your Authtoken*);
   - your **dev domain** (*Domains*).
3. Add them to the root `.env`. Type them into the file yourself; never paste them into a chat or commit them:
   ```env
   COMPOSE_PROFILES=tunnel
   NGROK_AUTHTOKEN=<authtoken>
   DEV_PUBLIC_URL=https://<dev-domain>
   ```
4. Start the stack as usual. Compose reads `COMPOSE_PROFILES` from `.env`, so ngrok starts too:
   ```bash
   docker compose -f docker-compose.dev.yml up -d
   docker compose -f docker-compose.dev.yml watch     # as usual while coding
   ```
5. Check the tunnel:
   - open `https://<dev-domain>`; free ngrok shows a warning page once, so click **Visit Site**;
   - the ngrok request inspector is at http://localhost:4040 (change the port with `DEV_NGROK_PORT`);
   - for the log, run `docker compose -f docker-compose.dev.yml logs ngrok`.
6. Register redirect URIs with your dev domain in each platform's console, e.g. for TikTok
   `https://<dev-domain>/api/integrations/tiktok/callback`. A TikTok app accepts up to 10 redirect URIs, so one shared
   sandbox covers several developers.

## Using the app while the tunnel is on

- Open Klipin at `https://<dev-domain>` and sign in there. Session cookies are tied to the host, and the OAuth callback
  must land on the same host that started the connect flow.
- `http://localhost:3300` still works, but its sign-in is separate. Connecting a social account from localhost fails,
  because the callback returns to the tunnel URL.
- "Sign in with Google" and connecting YouTube also use the tunnel URL. Add the tunnel redirect URIs to the Google
  OAuth client ([youtube.md](youtube.md)), or sign in with email/password.
- The free ngrok bandwidth quota is limited. Upload large videos through localhost when you can.

## Turning the tunnel off

Remove `COMPOSE_PROFILES=tunnel` and `DEV_PUBLIC_URL` from `.env`, then run:

```bash
docker compose -f docker-compose.dev.yml up -d --remove-orphans
```

`PUBLIC_URL` goes back to `http://localhost:3300`. Connected TikTok accounts stay connected, because TikTok publishing
and token refresh do not use the redirect URI. You only need the tunnel again to reconnect an account.

## Troubleshooting

| Symptom | Cause |
|---|---|
| The `ngrok` container keeps restarting, log shows `ERR_NGROK_4018` / `authentication failed` | `NGROK_AUTHTOKEN` is empty or wrong |
| The ngrok log says the domain is not yours | `DEV_PUBLIC_URL` is not this account's dev domain. Include `https://` and no trailing `/`. |
| `https://<dev-domain>` shows `ERR_NGROK_3200` (offline) | The `ngrok` container is not running. Check `COMPOSE_PROFILES=tunnel` in `.env`. |
| The page loads but does not live-reload | The `web` container was not recreated after `DEV_PUBLIC_URL` changed; run `up -d` again |
