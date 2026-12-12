# TikTok

Klipin posts to TikTok through the **Content Posting API in Direct Post mode** (`FILE_UPLOAD`, sent in chunks).
Statistics come from `video/query`.

| Item | Value in Klipin |
|---|---|
| Env | `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` |
| Redirect URI | `${PUBLIC_URL}/api/integrations/tiktok/callback`, must be **https** |
| Scopes | `user.info.basic`, `video.publish`, `video.upload`, `video.list` |
| Thumbnail | The clip's cover frame, picked with `post_info.video_cover_timestamp_ms` (the API takes no image) |
| Code | `apps/api/src/lib/social.ts` (`authorizeUrl`, `exchangeCode`, `publishTikTok`, `fetchPostStats`) |

## Limits before the audit

Until the app passes the Direct Post audit (sandbox included):

- Every video is posted as **SELF_ONLY** (visible to the owner only). Klipin reads `privacy_level_options` from
  `creator_info` and falls back to `SELF_ONLY` automatically, so choosing "Publik" in the form is safe.
- **The posting TikTok account must be private** at posting time. In the TikTok app: Profile → ☰ →
  *Settings and privacy* → *Privacy* → *Private account*. A public account is rejected at `init`.
- At most **5 different users** can post within 24 hours.
- Sandbox has no access to posting public videos.
- Statistics: private videos usually have no `publicaly_available_post_id`, so Klipin keeps only the `publish_id` and
  the statistics page shows "menunggu data" (waiting for data). Statistics fill in for public posts after the audit.

## Stage A: development (sandbox)

### 1. Set up the HTTPS tunnel

TikTok refuses `http://localhost` redirects. An ngrok tunnel is bundled in `docker-compose.dev.yml` (profile `tunnel`).
Follow [dev-tunnel.md](dev-tunnel.md) until Klipin opens at `https://<dev-domain>`, and note the domain for step 4.
Every developer has their own dev domain, and each one is registered as a redirect URI.

### 2. Register as a developer

1. Open https://developers.tiktok.com and **Log in** with your TikTok account.
2. Complete the developer profile and accept the *TikTok Developer Terms of Service*.

### 3. Create the app

1. Profile picture → **Manage apps** → **Connect an app**. Choose **Individual**, or an organisation if you have one.
2. Fill in **App details**:
   - **App name:** the product name, e.g. "Klipin". Do not use another platform's name such as "TikTok".
   - **App icon:** a clear 1024×1024 logo that matches the app name.
   - **Category** and **Description:** explain that it is a video clipping studio that posts to the user's own TikTok
     account. Apps may not be for private or personal use.
   - **Terms of Service URL** and **Privacy Policy URL:** required. For sandbox, `https://<dev-domain>/terms` and
     `/privacy` are enough. See [production.md](production.md#legal-pages).
   - **Platforms:** tick **Web**. Use the tunnel URL as the *Web/Desktop URL* for now, and the production domain for review.

### 4. Add products

On the app page, open **Add products**:

1. **Login Kit**
   - **Web** → **Redirect URI**:
     ```
     https://<dev-domain>/api/integrations/tiktok/callback
     ```
   - TikTok's rules: absolute, starts with `https`, no query (`?…`) or fragment (`#…`), at most 10 URIs.
2. **Content Posting API**
   - Turn on **Direct Post**.
   - **No need** to verify a domain/URL prefix. That is only for `PULL_FROM_URL`; Klipin uses `FILE_UPLOAD`.

### 5. Add scopes

Under **Scopes**, make sure `user.info.basic`, `video.publish`, `video.upload` and `video.list` are present.
`video.list` powers the statistics (views, likes, comments, shares).

### 6. Create a sandbox and add testers

1. On the app page switch **Production → Sandbox**, then **Create Sandbox**. Name it, e.g. "Klipin dev". You can clone
   the production settings.
2. Make sure the sandbox has the products, redirect URIs and scopes from steps 4–5, then click **Apply changes**.
3. **Sandbox settings → Target users → Add account**: sign in with the TikTok account you will test with (up to 10
   accounts). Only these accounts can connect while the app is in sandbox.

### 7. Fill in `.env`

Copy the **Client key** and **Client secret** from the **sandbox** page (not production; the values differ) straight
into `.env`, next to the tunnel variables from step 1:

```env
TIKTOK_CLIENT_KEY=...
TIKTOK_CLIENT_SECRET=...
```

One sandbox can be shared by the whole team. Share the key and secret through the team's password manager, never in a
chat or a commit.

Apply with:

```bash
docker compose -f docker-compose.dev.yml up -d
```

### 8. Test

1. Have one rendered clip ready.
2. Make sure the tester TikTok account is **private**.
3. Open `https://<dev-domain>`, sign in, then go to the workspace settings (Pengaturan → Akun sosial media → TikTok →
   Hubungkan).
4. Sign in to TikTok with the tester account and approve. You return to the settings page and the account is listed.
5. Open the project → select the clip → **Publish** tab → tick the TikTok account → **Upload ke 1 akun**.
6. In **Riwayat** (history) the status goes *Upload* → *Proses* → *Terposting* (posted). The video appears on the
   TikTok profile as **Only me**.

On failure, TikTok's error message shows on the clip's publication row. Details are in the worker log:

```bash
docker compose -f docker-compose.dev.yml logs -f worker
```

| Error | Cause |
|---|---|
| `redirect_uri` mismatch / *Something went wrong* on the TikTok login page | The Login Kit URI does not exactly match `${PUBLIC_URL}/api/integrations/tiktok/callback`, or `DEV_PUBLIC_URL` was not applied |
| "Integrasi tiktok belum dikonfigurasi" (not configured) | `TIKTOK_CLIENT_KEY`/`SECRET` is empty or the containers were not recreated |
| `unaudited_client_can_only_post_to_private_accounts` | The TikTok account is still public |
| `scope_not_authorized` | A scope is missing or the sandbox changes were not applied |
| `spam_risk_too_many_posts` | The account's daily posting limit was reached |
| The callback ends on Klipin's login page | You started the connect flow from `localhost:3300` instead of the tunnel URL |

## Stage B: launch (Direct Post audit)

To let every user connect and to post publicly:

1. Set up the production domain with HTTPS, plus **Terms of Service** and **Privacy Policy** pages linked directly from
   the home page (not inside a menu). See [production.md](production.md).
2. In the **production** app: change the Website URL and redirect URI to the production domain
   (`https://yourdomain.com/api/integrations/tiktok/callback`). Put the production `TIKTOK_CLIENT_KEY`/`SECRET` in the
   server's `.env`.
3. **Bring the posting UX in line with TikTok's Content Sharing Guidelines.** Klipin's publish form does **not** meet
   all of these yet, so this work must happen before the audit:
   - Show the creator's nickname from `creator_info` every time the form opens. If the creator cannot post right now,
     stop and ask the user to try again later.
   - Reject clips longer than `max_video_post_duration_sec`.
   - Privacy chosen by hand from a dropdown of `privacy_level_options`, **with no default**.
   - **Allow Comment / Duet / Stitch** toggles that the user must turn on (off by default), greyed out when the creator
     disabled them in TikTok.
   - A **Commercial content** toggle (off by default) with *Your brand* / *Branded content* and the matching labels.
     Branded content cannot be private.
   - A consent line before the post button, e.g. "By posting, you agree to TikTok's Music Usage Confirmation". The text
     changes when branded content is selected.
   - A video preview, user-editable title/hashtags, and a note that processing can take a few minutes.
   - No promotional Klipin watermark or logo on posted videos. The Free plan adds a watermark, so TikTok posting on the
     Free plan must be disabled or the watermark removed.
4. Record a **demo video** (up to 5 videos, 50 MB each) of the full flow on the production domain: sign in → connect
   TikTok → make a clip → posting form → the video appears on TikTok.
5. **Submit for review** the production app, then apply for the **Direct Post** audit (Content Posting API). In the form,
   estimate the daily active creators; TikTok sets the 24-hour active-creator cap from it.

After the audit the limit is about **15 posts per day per creator account**, shared by every app that uses Direct
Post, and it can differ per creator.
