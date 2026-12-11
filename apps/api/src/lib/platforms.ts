import { HttpError } from "../http/guard.js";

/** Social platforms Klipin can connect to and publish on. The web app mirrors this list in lib/api.ts. */
export const PLATFORMS = ["youtube", "tiktok", "facebook", "instagram"] as const;
export type Platform = (typeof PLATFORMS)[number];
export const PLATFORM_NAMES: Record<Platform, string> = { youtube: "YouTube", tiktok: "TikTok", facebook: "Facebook", instagram: "Instagram" };
export const isPlatform = (p: string): p is Platform => (PLATFORMS as readonly string[]).includes(p);

export const PRIVACIES = ["public", "unlisted", "private"] as const;
export type Privacy = (typeof PRIVACIES)[number];

/** Instagram Reels are always public; the other platforms offer all three (TikTok maps them onto its own levels). */
export function assertPrivacySupported(platform: Platform, privacy: Privacy) {
  if (platform === "instagram" && privacy !== "public") {
    throw new HttpError(400, "Instagram Reels selalu publik. Pilih privasi Publik untuk akun Instagram.");
  }
}
