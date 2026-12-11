# Klipin Studio documentation

Setup guides for every external service Klipin uses, from a laptop (development) to a production server. The feature
overview and architecture are in the [main README](../README.md).

## Suggested order

| # | Guide | What it covers | Needed? |
|---|---|---|---|
| 1 | [`.env` configuration](env.md) | Every variable, which ones are required, how to apply changes | Yes |
| 2 | [Google: sign-in & YouTube Shorts](youtube.md) | "Sign in with Google" and automatic YouTube uploads | Optional |
| 3 | [Development HTTPS tunnel](dev-tunnel.md) | ngrok bundled with Docker dev, for OAuth callbacks that refuse `http://localhost` (TikTok) | Only for TikTok locally |
| 4 | [TikTok](tiktok.md) | Automatic TikTok posting (Content Posting API) | Optional |
| 5 | [Meta: Facebook & Instagram Reels](meta.md) | Automatic posting to Facebook Pages and Instagram professional accounts | Optional |
| 6 | [Midtrans](midtrans.md) | Plan and credit top-up payments | When billing is on |
| 7 | [Email (SMTP)](email.md) | Account verification, password reset, notifications | Yes in production |
| 8 | [Production & launch checklist](production.md) | Deployment, domain, legal pages, verification/audit per platform | At go-live |
| – | [Pricing & credit model](PRICING.md) | Credit rates and margin calculations | Reference |

## How social integrations work

Klipin is a SaaS: **the operator (you) registers one app** on each platform and puts its client ID/secret in `.env`.
Users **never** create API keys. They click **Connect** in the workspace settings (Pengaturan → Akun sosial media →
Hubungkan), sign in to their own account on the platform's official page, and approve the permissions. OAuth tokens
are stored per workspace in the `social_accounts` table, encrypted with AES-256-GCM, and refreshed automatically.

The redirect URIs registered with each platform always look like this:

```
${PUBLIC_URL}/api/integrations/<youtube|tiktok|facebook|instagram>/callback
${PUBLIC_URL}/api/auth/google/callback          ("Sign in with Google" only)
```

Each platform has two stages:

- **Stage A (development):** the app is in test/sandbox mode. Only the accounts you register as testers can connect,
  and videos are often limited to private.
- **Stage B (launch):** verification or audit by the platform, so every user can connect and videos can be public.
  This needs a domain, Privacy Policy and Terms of Service pages, and a demo video. See [production.md](production.md).

The product UI is in Indonesian; the guides quote its labels as they appear on screen, with an English gloss.
