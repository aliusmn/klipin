# Production & launch checklist

## Deployment

Recommended server: at least 4 vCPU and 8 GB RAM. Rendering and transcription are CPU-bound.

```bash
cp .env.example .env
# PUBLIC_URL=https://yourdomain.com, DOMAIN=yourdomain.com,
# JWT_SECRET, ENCRYPTION_KEY, POSTGRES_PASSWORD (openssl rand -hex 32), and every key in docs/env.md
docker compose up -d --build
```

- Point the domain's `A`/`AAAA` records at the server before starting. Caddy fetches the HTTPS certificate for
  `DOMAIN` automatically.
- Caddy sends `/api/*` straight to Fastify (uploads up to 5 GB, video streaming) and everything else to Next.js.
- Migrations run automatically when the API starts. The whisper model is downloaded once into the `appdata` volume.
- `PUBLIC_URL` is also used when **building** the web app (SEO, `robots.txt`, `sitemap.xml`). After changing it, run
  `docker compose up -d --build web`.
- **Back up** the `pgdata` volume (database) regularly. Keep `ENCRYPTION_KEY` somewhere safe too: without it, the OAuth
  tokens in a backup cannot be decrypted.

## Legal pages

Google, TikTok and Meta require these pages on the production domain, linked visibly from the home page (in the
footer, not inside a menu). Klipin serves them and links them from the landing page footer. Set `SUPPORT_EMAIL` so
they show a contact address.

| Page | URL to register | Content |
|---|---|---|
| Privacy Policy | `${PUBLIC_URL}/privacy` | What is collected, why, the Facebook/Instagram permissions and their use, YouTube API Services with links to the Google Privacy Policy and the YouTube Terms, third parties, storage, minors, contact. |
| Terms of Service | `${PUBLIC_URL}/terms` | Accounts, credits and payments, content rights, prohibited use, platform terms, availability, liability, termination, governing law. |
| Data deletion (Meta) | `${PUBLIC_URL}/privacy#hapus-data` | Disconnecting accounts, removing the app in Facebook/Instagram, deleting content, requesting full account deletion. |

The text lives in `apps/web/app/privacy/page.tsx` and `apps/web/app/terms/page.tsx`. Update `LEGAL_UPDATED` in
`apps/web/lib/legal.ts` with every change.

## Checklist per service

| Service | What must be done | Guide |
|---|---|---|
| Email | Production SMTP, SPF/DKIM/DMARC, `REQUIRE_EMAIL_VERIFICATION=true` | [email.md](email.md) |
| Google / YouTube | Production redirect URIs, verified domain, app *In production*, OAuth verification (demo video), YouTube API audit & quota | [youtube.md](youtube.md#stage-b-launch) |
| TikTok | Production app with production redirect, posting UX per the Content Sharing Guidelines, app review + Direct Post audit | [tiktok.md](tiktok.md#stage-b-launch-direct-post-audit) |
| Meta | Production redirects, Business Verification, App Review for Advanced Access | [meta.md](meta.md#stage-b-launch) |
| Midtrans | Active production account, production Server Key, production Notification URL | [midtrans.md](midtrans.md#stage-b-production) |
| AI | Production `ANTHROPIC_API_KEY` with a monthly spend limit in the Anthropic Console. Watch costs on `/admin`. | [env.md](env.md#ai) |

## Code work still open before the audits

- A TikTok posting form that follows the Content Sharing Guidelines: creator info, privacy with no default, interaction
  toggles, commercial content disclosure, consent text, maximum duration check. Details in [tiktok.md](tiktok.md).
- The Free plan watermark vs TikTok's ban on promotional watermarks.
