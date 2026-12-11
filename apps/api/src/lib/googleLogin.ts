import { config } from "../config.js";

/** "Sign in with Google" (OpenID Connect). Reuses the GOOGLE_CLIENT_ID/SECRET of the YouTube integration. */

export const googleLoginConfigured = () => Boolean(config.oauth.google.clientId && config.oauth.google.clientSecret);
const googleLoginRedirectUri = () => `${config.publicUrl}/api/auth/google/callback`;

export function googleLoginUrl(state: string) {
  const p = new URLSearchParams({
    client_id: config.oauth.google.clientId,
    redirect_uri: googleLoginRedirectUri(),
    response_type: "code",
    scope: "openid email profile",
    prompt: "select_account",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

type GoogleProfile = { sub: string; email: string; emailVerified: boolean; name: string };

export async function googleProfileFromCode(code: string): Promise<GoogleProfile> {
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: config.oauth.google.clientId,
      client_secret: config.oauth.google.clientSecret,
      redirect_uri: googleLoginRedirectUri(),
      grant_type: "authorization_code",
    }),
  });
  const tokens = (await tokenRes.json()) as { access_token?: string; error_description?: string; error?: string };
  if (!tokenRes.ok || !tokens.access_token) {
    throw new Error(`Google menolak login: ${tokens.error_description ?? tokens.error ?? tokenRes.status}`);
  }
  const infoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { authorization: `Bearer ${tokens.access_token}` },
  });
  const info = (await infoRes.json()) as { sub?: string; email?: string; email_verified?: boolean; name?: string };
  if (!infoRes.ok || !info.sub || !info.email) throw new Error("Gagal membaca profil Google");
  return {
    sub: info.sub,
    email: info.email.trim().toLowerCase(),
    emailVerified: info.email_verified === true,
    name: (info.name ?? info.email.split("@")[0]).slice(0, 80),
  };
}
