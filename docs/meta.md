# Meta: Facebook Reels & Instagram Reels

Facebook and Instagram share **one Meta app**.

| Item | Facebook Reels | Instagram Reels |
|---|---|---|
| Posts to | a **Facebook Page** (not a personal profile) | an Instagram **Business/Creator** account linked to a Facebook Page |
| Redirect URI | `${PUBLIC_URL}/api/integrations/facebook/callback` | `${PUBLIC_URL}/api/integrations/instagram/callback` |
| Permissions | `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `pages_manage_engagement`, `pages_read_user_content`, `read_insights` | `pages_show_list`, `pages_read_engagement`, `business_management`, `instagram_basic`, `instagram_content_publish`, `instagram_manage_insights` |
| API posting limit | 30 Reels per Page per 24 hours | 100 posts per account per 24 hours (some Meta pages still say 50) |
| Notes | Reels are 3–90 seconds. "Privat" (private) is saved as a **draft**. | Reels are **always public**. |
| Thumbnail | The clip's cover frame is uploaded as the Reel's thumbnail (`POST /{video-id}/thumbnails`), which needs `pages_manage_engagement` and `pages_read_user_content`. | The cover frame is picked with `thumb_offset`. |

Env: `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET`, `FACEBOOK_GRAPH_VERSION` (default `v21.0`).

Klipin stores **Page access tokens**, which do not expire. If the user changes their Facebook password or removes the
app, the account must be reconnected.

## Stage A: development

### 1. Prepare the test accounts

- A **Facebook Page** you manage.
- For Instagram: switch the Instagram account to **Professional** (Business or Creator) and link it to that Page
  (Instagram: *Settings → Account type and tools*; Facebook: *Page settings → Linked accounts*).

### 2. Create the app

1. https://developers.facebook.com → **My Apps → Create app**, enter the app name and contact email.
2. Under **Use cases → Content management**, select **Manage everything on your Page** (Facebook) and
   **Manage messaging & content on Instagram** (Instagram). Both bring in **Facebook Login for Business**.
3. **Business:** a portfolio is optional for Facebook, but **required for the Instagram use case**, even in development.
   Connect an existing Business Portfolio or create one (business.facebook.com).

### 3. Configure Facebook Login for Business

1. **Facebook Login for Business → Settings → Valid OAuth Redirect URIs**, add:
   ```
   https://<dev-domain>/api/integrations/facebook/callback
   https://<dev-domain>/api/integrations/instagram/callback
   ```
   "Enforce HTTPS" is on by default, so use the [tunnel](dev-tunnel.md) host (or add `http://localhost:3300/...` after
   turning that option off). Click **Save Changes**.
2. Klipin requests permissions through the `scope` parameter. Meta recommends `config_id` for Business apps but still
   accepts `scope`. If the login dialog does not show the requested permissions, moving to `config_id` is follow-up work.

### 4. Add permissions to the use cases

- **Use cases → Manage everything on your Page → Customize → Permissions and features:** click **Add** on
  `pages_manage_posts`, `pages_read_engagement`, `pages_manage_engagement`, `pages_read_user_content` and
  `read_insights` (`pages_show_list`, `business_management` and `public_profile` are already there). Every Klipin
  scope must be added here, or the login dialog rejects it as invalid.
- **Use cases → Manage messaging & content on Instagram → Customize → API setup with Facebook login:** after connecting
  a Business Portfolio, add `instagram_basic`, `instagram_content_publish` and `instagram_manage_insights`.

### 5. Register testers

Until the permissions have **Advanced Access**, only users with a role on the app (Admin, Developer, Tester) can sign
in. Add them under **App roles → Roles**. The Facebook account that owns the test Page must be one of them.

### 6. Fill in `.env` and test

```env
FACEBOOK_APP_ID=...
FACEBOOK_APP_SECRET=...
```

Both are under **App settings → Basic**. Then run:

```bash
docker compose -f docker-compose.dev.yml up -d
```

Test the flow:

1. In the workspace settings, connect **Facebook** (Pengaturan → Akun sosial media → Facebook → Hubungkan). Every Page
   you manage becomes one account.
2. Connect **Instagram** the same way. Every professional IG account linked to a Page becomes one account.
3. Publish a clip. The Facebook post appears in the Page's Reels tab; the Instagram post appears on the profile.

| Error | Cause |
|---|---|
| "Tidak ada Facebook Page yang Anda kelola" (no Pages) | The signed-in account manages no Page, or the Page was not ticked in the permission dialog |
| "Tidak ada akun Instagram profesional…" (no professional IG) | The IG account is still personal or not linked to a Page |
| `(#200) permission` / `(#10)` | A permission was not granted, or the user has no app role while Advanced Access is missing |
| `Can't Load URL` in the Facebook dialog | The redirect URI is not in *Valid OAuth Redirect URIs* |
| Instagram `ERROR` while processing | The video spec was rejected. Klipin renders 1080×1920 H.264/AAC as Reels requires. |

## Stage B: launch

1. An HTTPS domain, and under **App settings → Basic** the Privacy Policy URL (`${PUBLIC_URL}/privacy`), Terms of
   Service URL (`${PUBLIC_URL}/terms`) and Data deletion instructions URL (`${PUBLIC_URL}/privacy#hapus-data`). See
   [production.md](production.md#legal-pages).
2. Switch the redirect URIs to the production domain.
3. **Business Verification** of the Business Portfolio, required for Advanced Access.
4. **App Review:** request **Advanced Access** for every permission in the table above. Each needs a usage explanation
   and a screencast of the flow in Klipin (connect → choose Page/IG → publish → statistics).
5. Once approved, any user can connect their Pages and IG accounts.
