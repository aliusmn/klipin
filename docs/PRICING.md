# Klipin pricing & credit model

Source of truth in code: `apps/api/src/lib/plans.ts`. The UI mirrors the credit rates in `apps/web/lib/credits.ts`.
Prices were researched in December 2026; recheck them before changing any rate.

## Unit: 1 credit costs us at most US$0.004 (≈ Rp72 at Rp18,000/USD)

Every rate below was checked against its worst case so no single action loses money.

| Action | Credits | Worst-case cost to us vs credit value |
|---|---|---|
| Import with YouTube captions | 1 / minute of video | ≈ $0.0006 vs $0.004 |
| Import + whisper.cpp (upload, YouTube without captions) | 2 / minute (1 import + 1 whisper) | ≈ $0.0045 vs $0.008 |
| Re-transcribe with whisper | 1 / minute | ≈ $0.001 vs $0.004 |
| AI suggestions: Standard (`claude-haiku-5-5`) | 1 + 1 per 60 min of video | 120 min, 20 clips: $0.011 vs $0.012 |
| AI suggestions: Premium (`claude-sonnet-5-5`) | 8 + 0.5 per min (max 120) + 1 per clip | 10 min, 5 clips: $0.057 vs $0.072 |
| AI upload metadata (title, description, hashtags, YouTube tags), always Standard | 1 per request | ≈ $0.0015 vs $0.004 |
| Caption translation of one clip, always Standard | 1 per request | ≈ $0.0012 vs $0.004 |
| AI series episode write, always Standard (≤ 6k output tokens, one repair round if the reply breaks the schema) | 2 per episode | ≈ $0.003–0.006 vs $0.008 |
| AI suggestions with the workspace's own key (BYOK) | 0 | paid by the customer |
| Render / re-render | 1 / 30 s of output | ≈ $0.00225 vs $0.004 |
| AI series character sheet (Nano Banana, one 1K image) | ceil($0.0336 / $0.004) = 9 | pass-through: the provider's price |
| AI series shot video (Gemini Omni Flash, with sound) | ceil((price/s × seconds + $0.002 per reference image) / $0.004); draft 360p ≈ $0.023/s, final 720p $0.07/s. An 8 s final shot with one character = 141 | pass-through: the provider's price |
| Video from a prompt (Gemini Omni Flash, final 720p, no reference image) | ceil($0.07/s × seconds / $0.004); a 10 s video = 175 | pass-through: the provider's price |
| Assembly of an AI series episode or a compilation (ffmpeg scale + concat + overlay) | 1 / 30 s of output | ≈ a clip render |
| Compilation moment picking (all source transcripts in one call, sharing one transcript budget) | the AI suggestions rate for the sources' total duration and the moment count; 0 with BYOK | as AI suggestions |
| Render with filler removal (word-level whisper of the clip) | + 1 / minute of clip | ≈ $0.004 / min vs $0.004 |
| Auto-reframe (OpenCV face tracking at 5 fps, 480 px) and silence removal | 0 | well under 1% of the render cost |
| Clip TTS voice-over (free engines), publishing, scheduling, post statistics | 0 | |
| Referral bonus | 200 (inviter) + 100 (invitee) top-up, once, after the invitee's first payment (≥ Rp59,000) | ≤ $1.20 per paying referral |

### Assumptions

- **Transcript tokens:** 500 tokens per minute of video. The transcript is condensed to about 60k tokens at most, so Haiku 5.5 stays under its 100k-token long-prompt price.
- **Output tokens:** 300 per clip, plus about 3k thinking tokens. Calls use `effort: low`, and `max_tokens` is set to 400 × clips + 4000.
- **Compute:** $0.045 per vCPU-hour. This is a Hetzner CCX33 at about $163/month, running at 60% utilization.
- **Whisper speed:** small model at 0.33× realtime on 4 threads.
- **Render speed:** 1× realtime on 4 vCPU.
- **Not yet measured.** The compute numbers above are estimates: time real runs, and check `suggestion_runs.cost_usd` before launch.
- **Tax and fees:** PPN is 11% effective and included in prices. The worst-case gateway fee is a card at 2.9% + Rp2,000, plus VAT on that fee.

## Plans (per workspace, prepaid via Midtrans)

| | Free | Creator | Pro | Agency |
|---|---|---|---|---|
| Price / month | Rp0 | Rp99,000 | Rp249,000 | Rp599,000 |
| Price / year (2 months free) | – | Rp990,000 | Rp2,490,000 | Rp5,990,000 |
| Credits / month | 60 (first workspace only) | 600 | 1,800 | 4,500 |
| Members | 1 | 2 | 5 | 15 |
| Social accounts | 1 | 3 | 10 | 30 |
| Watched YouTube channels | 0 | 2 | 10 | 30 |
| Premium AI / BYOK | ✗ / ✗ | ✓ / ✓ | ✓ / ✓ | ✓ / ✓ |
| Watermark | yes | no | no | no |
| Max video | 30 min | 120 min | 180 min | 180 min |
| Keep source / clips | 7 / 14 days | 30 / 60 days | 60 / 90 days | 90 / 180 days |
| Unused credits | expire | expire | roll over 1 month (≤ 1× allowance) | same |
| Queue priority | normal | normal | high | high |

Add-ons:

- **Extra seat:** Rp25,000 per seat per month, or 10× that per year. Seats are bought together with the plan.
- **Top-ups:** 300 credits for Rp59,000, 1,000 for Rp179,000, 3,000 for Rp499,000.
  - Top-ups stay valid for 12 months; the validity is refreshed with every purchase.
  - They are used after the monthly allowance and rollover.

### Margins

The worst case assumes every credit is used at Rp72. The realistic case assumes 60% of credits are used, at Rp40 each.

| Plan | Net (after PPN + card fee) | Worst-case margin | Realistic margin |
|---|---|---|---|
| Creator | Rp83,782 | 48% | 83% |
| Pro | Rp214,089 | 39% | 80% |
| Agency | Rp518,138 | 37% | 79% |
| Top-ups | | 50–56% | |

## Rules implemented

- **Credits belong to the workspace.** They are consumed in this order: rollover, then monthly, then top-up.
- **Charging is reserve → refund.**
  - Credits are taken when a job starts. For imports, that happens once the duration is known.
  - They are refunded automatically if the job fails.
  - Every movement is recorded in `credit_ledger`.
- **Per-member caps:** admins can set an optional cap on how many credits each member may use per period.
- **Klipin AI models are fixed server-side per tier.** The client cannot choose a model on our key.
- **BYOK:**
  - Providers are limited to a fixed allowlist (Anthropic, OpenAI, OpenRouter, Groq, Gemini, DeepSeek). This prevents SSRF.
  - A key is checked with the provider before it is saved, and stored encrypted.
  - If the key fails, the run fails. It never falls back to our key.
- **Upgrades:**
  - An upgrade starts immediately with a fresh allowance. Leftover credits become rollover for one period.
  - The unused time on the old plan is not refunded.
  - Downgrading is blocked until the current plan expires.
  - When a paid plan expires, the workspace falls back to Free at the next credit period.
  - Plans never renew automatically. The owner gets an email reminder before expiry, by default 7 days and 1 day
    before. Admins change the days (1–60, up to 5) or turn reminders off under workspace settings →
    "Pengingat langganan" (subscription reminder). Buying the same plan again extends the expiry and restarts the
    reminders.
- **Referrals** are rewarded on the invitee's first payment, never on sign-up, so throwaway accounts earn nothing. The reward is marked atomically and given once per invited user.
- **TTS previews** are capped per user per day (`TTS_PREVIEWS_PER_DAY`), since they cost no credits.
- **Free credits:** only the owner's first workspace gets the free allowance. This, together with mandatory email verification, limits farming.
- **Payments:**
  - Midtrans Snap; the notification signature is verified, and the status is re-read from the Midtrans API.
  - The amount must match, and applying a payment is idempotent.
  - A refund at Midtrans is only flagged. Revoke credits or plans manually with `src/scripts/billing-admin.ts`.

## Before changing prices or models

1. Update `AI_PRICES` and the rates in `plans.ts`, and mirror the rates in `apps/web/lib/credits.ts`.
2. Recompute the worst case of each rate. It must stay under $0.004 per credit.
3. Watch `select avg(cost_usd / nullif(credits,0)) from suggestion_runs where mode <> 'byok'`. Act if it rises above about $0.0028 (Rp50) per credit.
4. If USD/IDR rises above about Rp19,500, revisit prices.
