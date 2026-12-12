# Google: "Sign in with Google" & YouTube Shorts

One Google OAuth client powers two features:

| Feature | Redirect URI | Scopes |
|---|---|---|
| Sign in with Google | `${PUBLIC_URL}/api/auth/google/callback` | `openid email profile` |
| YouTube Shorts upload + statistics | `${PUBLIC_URL}/api/integrations/youtube/callback` | `youtube.upload`, `youtube.readonly` |

After the upload, Klipin waits for YouTube to process the Short, then sets the clip's cover frame as its thumbnail
(`thumbnails.set`, 50 quota units). Custom thumbnails need a **verified channel** (https://www.youtube.com/verify);
if YouTube refuses, the post stays published and shows the reason as a warning.

Env: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`. Google accepts `http://localhost`, so development needs **no** tunnel.

## Stage A: development

1. **Create a project.** https://console.cloud.google.com → project picker → **New project** → "Klipin".
2. **Enable the API.** **APIs & Services → Library** → **YouTube Data API v3** → **Enable**.
3. **Configure the OAuth consent screen** (under **Google Auth Platform**):
   - **Branding:** app name, support email, logo (optional at this stage).
   - **Audience:** *External*, status **Testing**. Add the Google accounts you test with under **Test users** (max 100).
   - **Data access → Add or remove scopes:** `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile`,
     `.../auth/youtube.upload`, `.../auth/youtube.readonly`.
4. **Create the OAuth client.** **Clients → Create client** → **Web application**:
   - *Authorized JavaScript origins:* `http://localhost:3300`
   - *Authorized redirect URIs:*
     ```
     http://localhost:3300/api/auth/google/callback
     http://localhost:3300/api/integrations/youtube/callback
     ```
     With the [tunnel](dev-tunnel.md) on, add the same two URIs with the tunnel host as well.
5. **Prepare a channel.** The tester account needs a YouTube channel (youtube.com → *Create a channel*). Without one,
   connecting fails with "Akun Google ini tidak memiliki channel YouTube" (this Google account has no YouTube channel).
6. **Fill in `.env`:**
   ```env
   GOOGLE_CLIENT_ID=...apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=...
   ```
   Then run `docker compose -f docker-compose.dev.yml up -d`.
7. **Test:**
   - The login page shows the **Masuk dengan Google** (Sign in with Google) button.
   - In the workspace settings (Pengaturan → Akun sosial media → YouTube → Hubungkan), connect the channel. The
     "Google hasn't verified this app" screen is normal while the status is *Testing*: click **Continue**.
   - Publish a rendered clip to the YouTube account.
   - Statistics fill in automatically every ~6 hours on the statistics page.

While the status is *Testing*:

- Only test users can sign in and connect.
- Refresh tokens **expire after 7 days**, so the YouTube account must be reconnected weekly.
- YouTube locks videos uploaded by unaudited API projects to **private**, whatever privacy Klipin requests.

| Error | Cause |
|---|---|
| `redirect_uri_mismatch` | The URI in the OAuth client does not match exactly (http vs https, port, trailing slash). With the tunnel on, `PUBLIC_URL` is `DEV_PUBLIC_URL`, so the tunnel-host URIs must be registered too |
| `access_denied` / *app is in testing* | The email is not a test user |
| `quotaExceeded` | The daily quota of 10,000 units is used up. One upload costs ~1,600 units, so ~6 uploads per day across **all** users. |
| "Integrasi youtube belum dikonfigurasi" (not configured) | Env is empty or the containers were not recreated |

## Stage B: launch

1. **Domain & legal pages.** Add the production origin and redirect URIs (`https://yourdomain.com/...`) to the OAuth
   client. The home page, Privacy Policy and Terms of Service must be public on that same domain. See
   [production.md](production.md).
2. **Verify the domain** in Google Search Console, then add it under **Branding → Authorized domains**.
3. **Publish the app.** **Audience → Publish app** moves the status to *In production*.
4. **OAuth verification.** The YouTube scopes are *sensitive*, so Google asks for:
   - an explanation of how each scope is used;
   - a **demo video** (unlisted on YouTube) showing the consent screen with the app name and client ID, then each scope
     in use inside Klipin;
   - this usually takes days to weeks.
5. **YouTube API audit & quota extension.** Apply through the *YouTube API Services – Audit and Quota Extension* form.
   Passing the audit lifts the private-only restriction, and the quota can be raised to match expected daily uploads.
6. Follow the *YouTube API Services Terms* and *Developer Policies*. The privacy policy must link to the Google Privacy
   Policy and explain how to revoke access at https://myaccount.google.com/permissions.

## Deleting the Google Cloud project

**IAM & Admin → Settings → Shut down**, then type the Project ID. The project is queued for deletion for 30 days and
can be restored from **Resource Manager → Pending deletion**. Its OAuth clients stop working immediately, so replace
`GOOGLE_CLIENT_ID/SECRET` with a client from a new project.
