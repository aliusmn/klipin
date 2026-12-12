# Klipin Studio

A web app that cuts long videos (uploads or YouTube links) into **Shorts / TikTok / Reels**, with:

- **Timestamped transcripts** (Indonesian & English), free and offline. YouTube captions are used when available;
  otherwise whisper.cpp runs on your own server, with no paid API.
- **AI clip suggestions**: start/end times, a score and the reasoning. Suggestions follow each user's preference
  prompt ("the most intense part", "the funny bits", …). Providers: Claude or any OpenAI-compatible API (OpenAI,
  OpenRouter, Groq, Ollama).
- **Approve suggestions or set times by hand** on the timeline (drag handles, I/O marks, shift-click in the transcript).
- **Auto-cut**: render every suggestion right away.
- **Visual editor**: background (blur, colour, image), video size and position, crop, text or logo watermark
  (position and opacity), on-screen title, and automatic captions with 7 style presets. Font, colour, outline, box and
  per-word highlight are adjustable.
- **Auto-reframe**: a 9:16 crop that follows whoever is speaking (OpenCV, offline). Speaker changes use hard cuts;
  small movements use smooth pans. The editor preview plays the same plan, cached per range next to the source,
  so the render reuses the analysis.
- **Automatic trimming**: removes silences (ffmpeg `silencedetect`) and filler words such as "eh", "emm", "hmm"
  (word-level whisper). Captions and reframing shift to the trimmed timeline.
- **Caption translation** Indonesian ↔ English per clip with AI, keeping the original timing.
- **Openings**: hook overlay, freeze frame (the first frame holds under the hook, then the clip plays), title card or
  intro video. The hook text has its own font, size, colours, vertical position, box (opacity, rounded corners) or outline,
  uppercase and entrance animation (pop, fade, slide up, none). Plus sound effects (whoosh, boom, riser, pop, ding, or
  your own) and **TTS voice-over** (Google Translate, Edge Neural or offline eSpeak voices). AI suggests the hook text,
  template and voice per clip.
- **1080×1920 output**, H.264 High, 30 fps, AAC 44.1 kHz stereo (the TikTok, Shorts and Reels spec). 1:1 and 16:9 too.
- **Automatic publishing** to YouTube Shorts, TikTok, Instagram Reels and Facebook Reels through the official APIs
  (OAuth per workspace).
- **Post statistics**: views, likes, comments and shares per post, pulled from each platform's API every ~6 hours.
- **Email notifications**: clip rendered, automatic post failed, credits running low, channel clips sent. Users can
  turn them off; the channel review email always goes out because the clips wait for it.
- **Posting schedule**: upload times per account, auto-queueing of new clips, and a content calendar.
- **Channel watch** ("Pantau Channel"): Klipin reads the RSS feed of followed YouTube channels every hour (no API
  quota). Each new video is imported, clipped by the AI with the channel's own settings (style preset, prompt, clip
  count and length, target accounts) and rendered. Then it is either posted right away or into the posting-schedule
  slots, or held for review: the user gets an email with a secret link to a no-login preview page (clips, captions,
  hashtags, targets) with two buttons, publish or not. The link dies after the decision or after 7 days. Shorts and
  unfinished live streams are skipped; title keywords, a maximum video length and a daily limit are optional filters.
- **Gallery** ("Galeri") holds every uploaded or downloaded video of the workspace, with a preview; videos can be
  added there directly, or while creating a project. **Projects** are the work done with them, in four kinds picked
  under "Buat baru" and filtered in one list: clips from a video (a new upload or YouTube link, or a Gallery video), a
  compilation, an AI series, or a video from a prompt. A Gallery video becomes a clip project once clip work starts on it ("Klip dari video",
  an AI suggestion run or a hand-made clip); deleting the project removes its clips but keeps the video, and deleting
  the video from the Gallery removes everything made from it. A joined video (series episode or compilation) belongs
  to its episode or compilation, reached through it rather than listed, and deleted with it.
- **AI series** ("Serial AI"): a series has a premise, a visual style, a format and a cast of iconic characters, each
  with a reference sheet (drawn by the image engine or taken from the workspace's assets). From a one-line idea the AI
  writes an episode as shots (text, characters, duration), all editable. Each shot is generated as a video with sound
  by the video engine from its text and the sheets of the characters in it, so the characters look the same in every
  episode; a cheap draft quality is available before the final one. An episode can have a storyteller narrator
  ("Narasi pendongeng"): the AI writes one children's-story line per shot (with the episode, or later for existing
  shots), each editable, and a free text-to-speech voice reads them over the joined video with the shots' own sound
  ducked; narration never needs a new shot video. The shots are joined into a project with one rendered clip, so the
  episode is edited, scheduled and posted like any other clip.
- **Compilations** ("Kompilasi"): a "top N moments" short from one or more videos: Gallery videos, or new
  YouTube links and uploads added in the create form (imported into the Gallery; the compilation waits, "Menunggu video",
  and the analysis starts by itself once they are all transcribed, or fails if one fails to import). The AI reads all their
  transcripts and picks the moments that fit a theme (e.g. the funniest), in play order with a short label each; each
  moment carries its whole arc (setup, peak, and the reaction after it) so it makes sense on its own. Every moment
  becomes a clip on its source video that belongs to the compilation: it is edited in the studio opened from the
  compilation, never shown in the video's clip project or auto-posted on its own, and deleted with the compilation.
  "Tambah momen dari clip" copies a clip project's clip, which stays in its project. The rendered moments are joined
  into one video with the compilation's title and numbered labels on top.
- **Source credit** ("Sertakan sumber", on by default per clip): the post caption ends with the source video's title
  and YouTube link, or every source video of a compilation. Added when the post goes out (and to the copied caption),
  so it is never lost by editing the description. Uploads and AI series have nothing to credit.
- **Videos from a prompt** ("Video dari prompt"): the video engine makes one video (with sound, 3–15 s, 9:16 or 16:9)
  from the user's prompt, sent word for word. Its project is created with it and opened right away; while the video is
  made, the AI writes its post title, caption and hashtags from the prompt (publish-meta credits, free with BYOK). The
  project then holds one rendered clip, posted as it is or with a watermark or hook added (either needs a render). The
  prompt, length and format can be changed from the project page to generate the video again (charged again; the post
  text is kept). A failed generation is refunded and retried from the project or its card; deleting the card deletes
  its project.
- **Project pages by kind**: an imported video opens the clip editor (AI suggestions, transcript, clips, timeline;
  Clip, Layout, Text, Watermark, Opening and Publish tabs). A video made in Klipin (episode, compilation, prompt video)
  opens a post page instead: what it was made from on the left, the video, and Posting, Watermark and Hook tabs. Post
  text (title, caption, hashtags) is saved on the clip from the Publish tab and never makes a render outdated.
- **Manual upload**: download the MP4, copy the caption, then mark it as posted.
- Multi-user, multi-workspace (owner, admin, editor), named style presets per workspace (layout, captions, watermark and opening, applied to any clip in one click; one can be the default for new clips), dark and light themes.

The product UI is in Indonesian. Everything in the repository (docs, comments, config) is in English.

## Architecture (npm workspaces monorepo)

```
apps/api    Fastify API + BullMQ worker (TypeScript), Drizzle ORM + PostgreSQL
            ffmpeg · yt-dlp · whisper.cpp · edge-tts/espeak-ng · OpenCV (reframe)
apps/web    Next.js 16 (App Router) + Tailwind v4: desktop-style video editor
deploy/     api/web Dockerfiles, Caddyfile (reverse proxy + automatic HTTPS)
docs/       setup guides for every external service
scripts/    setup-whisper.sh
```

Flow: upload/YouTube → worker `ingest` (normalise video, waveform, thumbnail) → `transcribe` → user asks for
suggestions → `suggest` (LLM) → user approves → `render` (ffmpeg filtergraph + ASS subtitles) → `publish` (now,
scheduled, or into a schedule slot). AI series: `character-sheet` (image engine) and `episode-write` (LLM shots) →
user edits → `shot-video` per shot (video engine, with the characters' sheets as references) → `episode-assemble`
(narration text-to-speech, ffmpeg concat → project + rendered clip). Compilations: `compilation-analyze` (LLM picks moments across the
transcripts → a clip per moment) → `render` per moment → `compilation-assemble` (ffmpeg concat + title/label overlay →
project + rendered clip). Videos from a prompt: `prompt-video` (video engine, and the post text by the LLM alongside → the project's rendered
clip).

Heavy queues (ffmpeg/whisper) and light queues (LLM/upload) are separate. The worker's scheduler moves due posts into
the queue every 30 seconds. The database is the source of truth, so schedules survive a Redis restart.

## Running with Docker (production)

```bash
cp .env.example .env        # fill in JWT_SECRET, ENCRYPTION_KEY, AI key, etc.
# set PUBLIC_URL=https://yourdomain.com and DOMAIN=yourdomain.com for automatic HTTPS
docker compose up -d --build
```

On first start the API container downloads the whisper model `ggml-small.bin` (~460 MB) into the `/data` volume. For
better Indonesian accuracy set `WHISPER_MODEL=/data/models/ggml-medium.bin` (slower). Migrations run automatically.

Recommended minimum server: 4 vCPU, 8 GB RAM. Rendering and transcription are CPU-bound, so set `WORKER_CONCURRENCY`
to match the core count. Full checklist: [docs/production.md](docs/production.md).

## Development with Docker (hot reload, recommended on Windows)

Every tool (ffmpeg, yt-dlp, whisper.cpp, edge-tts, espeak-ng, OpenCV, Postgres, Redis) lives in the containers, so
nothing needs to be installed on the host.

```bash
docker compose -f docker-compose.dev.yml up -d --build   # first build takes ~5–10 min (compiles whisper.cpp)
docker compose -f docker-compose.dev.yml watch           # keep running while you code
```

| Service | Host URL | Change port with |
|---|---|---|
| Web (Caddy → next dev, `/api` → Fastify) | http://localhost:3300 | `DEV_WEB_PORT` |
| API directly (debugging) | http://localhost:4400 | `DEV_API_PORT` |
| Postgres | `localhost:5544` (user/pass/db: `klipin`) | `DEV_DB_PORT` |
| Mailpit (dev inbox) | http://localhost:8026 | `DEV_MAIL_PORT` |
| ngrok inspector (only with the `tunnel` profile) | http://localhost:4040 | `DEV_NGROK_PORT` |

- `watch` copies changed files from the host into the containers. API and worker restart in ~2 seconds; the web app
  uses Next HMR. Changing `package.json` or `package-lock.json` rebuilds the image automatically.
- The image contains a snapshot of the source. After pulling changes, or editing while `watch` was not running, start
  with `up -d --build` so recreated containers run the current code.
- Every email (verification, password reset, notifications) is caught by Mailpit. Nothing leaves your machine.
- Migrations run whenever the API container starts. The worker downloads the whisper model once into the `devdata` volume.
- The root `.env` is used when present, but database, Redis, storage and SMTP settings come from the dev compose file.
- Dev runs the production Caddyfile in front of web and API, so `/api` routing and large uploads behave exactly as in
  production.
- `PUBLIC_URL` defaults to `http://localhost:3300`. An ngrok HTTPS tunnel is bundled as the `tunnel` profile for
  providers that refuse `http://localhost` callbacks, such as TikTok. See [docs/dev-tunnel.md](docs/dev-tunnel.md).
- The dev stack uses the project name `klipin-dev`, so its volumes are separate from the production stack.
- To stop: `docker compose -f docker-compose.dev.yml down`. Add `-v` to delete the dev data.

## Local development without Docker

Requires Node 22+, PostgreSQL, Redis, ffmpeg (with libass), yt-dlp, and optionally `edge-tts` (`pip install edge-tts`),
`espeak-ng` and Python with `opencv-python-headless` (auto-reframe).

```bash
npm install
cp .env.example .env               # local DATABASE_URL & REDIS_URL
scripts/setup-whisper.sh small     # build whisper.cpp + download the model
npm run db:push                    # create tables (or: npm run db:migrate -w apps/api)
npm run dev                        # API :4000, worker, web :3000
```

Open http://localhost:3000 and sign up. The first workspace is created automatically.

## Accounts & sign-in

- **Email + password**: passwords are hashed with scrypt. Sessions are JWTs in an httpOnly cookie for 30 days.
- **Email verification & forgotten password**: single-use links sent over SMTP (`SMTP_*`, `MAIL_FROM` in `.env`).
  Verification links last 24 hours, reset links 1 hour. With `SMTP_HOST` empty, links are printed to the API log.
- **Required verification** (`REQUIRE_EMAIL_VERIFICATION=true`, the default): after signing up, users land on the
  "check your email" page (`/verify-pending`), where they can resend the email, fix a mistyped address, or sign out.
  Every other API answers `403 EMAIL_NOT_VERIFIED` until the link is clicked, and the page continues automatically
  afterwards. Google accounts and users who reset their password by email count as verified. Changing the email locks
  the studio again until the new address is verified. Set `false` to show only a reminder banner. **In production,
  make sure SMTP works before enabling it.**
- **Sign in with Google**: uses the same `GOOGLE_CLIENT_ID/SECRET` as the YouTube integration. Add the redirect URI
  `${PUBLIC_URL}/api/auth/google/callback` to that OAuth client. Accounts with the same email are linked automatically.
- **Sessions**: every JWT carries a `token_version`. Changing or resetting the password, and "sign out of all devices"
  (Account page), bump it, so every older session stops working immediately.
- **Route protection**: `apps/web/proxy.ts` redirects visitors without a session from `/w/*` to `/login`. The API still
  checks every request.

## Plans, credits & payments

Klipin is billed per **workspace**. Each workspace has a plan (Free, Creator, Pro, Agency) with a monthly **credit**
allowance. Prices, rates and margin calculations are in [`docs/PRICING.md`](docs/PRICING.md).

- **Credit usage:**
  - Import: 1 credit per minute of video, +1 per minute when whisper is needed.
  - AI suggestions: Standard (Haiku) or Premium (Sonnet).
  - Render: 1 credit per 30 seconds; +1 credit per minute of clip when filler-word removal is on.
  - Title/description suggestions and caption translation: 1 credit each.
  - Credits are taken when a job starts and refunded automatically if it fails. The history is on the billing page.
- **Bring your own key (Creator and up):** AI suggestions use the workspace's key without spending credits (Settings →
  AI assistant). The key is validated with the provider before it is stored, and stored encrypted.
- **Plan limits:**
  - Number of members, social accounts and watched YouTube channels (none on Free).
  - Maximum video length.
  - Watermark on the Free plan.
  - File retention: the worker deletes old source videos and clips automatically.
  - Priority queue for Pro and Agency.
- **Midtrans** payments: see [docs/midtrans.md](docs/midtrans.md).
- **Referrals:** a referral link on the billing page. When the invited friend makes their first payment, they get 100
  top-up credits and the inviter gets 200.
- **Admin dashboard** at `/admin`: revenue, platform AI cost per day, credits per action, most active workspaces.
  - `/admin/customers`: registered users (verification, sign-in methods, highest plan owned), searchable.
  - `/admin/workspaces`: every workspace with its plan in effect, expiry, credit balance and usage this period;
    filter by plan, sort by expiry or usage. Each one opens a read-only detail page with members, connected accounts,
    credit ledger and payments.
  - Admins are separate from studio users: their own table, sign-in page (`/admin/login`) and session cookie. Every
    admin has the same access.
  - Create the first admin (prints a generated password; run it again for an existing email to reset a lost password):
    ```bash
    docker compose -f docker-compose.dev.yml exec api npx tsx src/scripts/create-admin.ts you@example.com "Your Name"
    # production: docker compose exec api node dist/scripts/create-admin.js you@example.com "Your Name"
    ```
  - Add or remove further admins at `/admin/users`. Change your own password at `/admin/account` (click your name in
    the admin header).
- **Self-hosting without billing:** set `BILLING_ENABLED=false`. Every feature is free to use, with no credits and no
  file cleanup.
- **Admin tools** (manual refunds, compensation, free plans for partners). In production Docker, run
  `node dist/scripts/billing-admin.js …` in the API container:
  ```bash
  cd apps/api
  npx tsx src/scripts/billing-admin.ts show   <workspaceId>
  npx tsx src/scripts/billing-admin.ts adjust <workspaceId> 500 "compensation for failed render"
  npx tsx src/scripts/billing-admin.ts comp   <workspaceId> pro 1 "partner"
  ```

## Connecting social accounts

The operator registers one app per platform and puts its client ID/secret in `.env`. Users only click **Connect** in
the workspace settings. Tokens are stored encrypted (AES-256-GCM) and refreshed automatically.

Step-by-step guides are in [`docs/`](docs/README.md): [YouTube & Google sign-in](docs/youtube.md),
[TikTok](docs/tiktok.md), [Facebook & Instagram](docs/meta.md), [dev HTTPS tunnel](docs/dev-tunnel.md),
[Midtrans](docs/midtrans.md), [email](docs/email.md), and the [production checklist](docs/production.md).

### Why not a headless browser?

Browser-based uploaders (Playwright/Puppeteer) break all three platforms' terms. They also stall on captchas and 2FA
and break whenever the site changes, and they risk getting accounts banned. The official APIs above give the same
result (automatic and scheduled uploads) and are far more stable. For accounts that cannot use the API yet, use the
**manual upload** flow.

## Notes

- The **"Google" voice-over** uses the unofficial `translate_tts` endpoint (max ~200 characters per request, split
  automatically). **Edge Neural** uses `edge-tts` (also unofficial). Either may stop working at any time. **eSpeak** is
  fully offline.
- yt-dlp updates itself when the container starts, because YouTube changes often. Make sure you have the right to
  reuse the videos you clip.
- AI series media and videos from a prompt are generated by the Gemini API; check Google's terms for generated content
  before posting it commercially, and keep characters original (no existing characters, brands or real people).
- Caption fonts (Montserrat, Poppins, Anton, Bebas Neue, Bangers, Inter) are SIL OFL licensed and bundled in
  `apps/api/fonts` and `apps/web/public/fonts`, so the preview matches the render.
