import path from "node:path";
import dotenv from "dotenv";

// Load apps/api/.env first, then the monorepo root .env (used by docker compose too).
dotenv.config({ path: [path.resolve(".env"), path.resolve("../../.env")], quiet: true } as dotenv.DotenvConfigOptions);

function env(name: string, fallback?: string): string {
  const v = process.env[name];
  if (v === undefined || v === "") {
    if (fallback !== undefined) return fallback;
    throw new Error(`Missing required env var ${name}`);
  }
  return v;
}

const isProd = process.env.NODE_ENV === "production";

export const config = {
  isProd,
  port: Number(env("API_PORT", "4000")),
  host: env("API_HOST", "0.0.0.0"),
  /** Public URL of the web app (Next.js). OAuth callbacks are routed through it via rewrites. */
  publicUrl: env("PUBLIC_URL", "http://localhost:3000").replace(/\/$/, ""),
  databaseUrl: env("DATABASE_URL", "postgres://klipin:klipin@localhost:5432/klipin"),
  redisUrl: env("REDIS_URL", "redis://localhost:6379"),
  jwtSecret: env("JWT_SECRET", isProd ? undefined : "dev-secret-change-me-dev-secret-change-me"),
  /** 32-byte key (hex or any string, it gets hashed) for encrypting OAuth tokens at rest. */
  encryptionKey: env("ENCRYPTION_KEY", isProd ? undefined : "dev-encryption-key"),
  storageDir: path.resolve(env("STORAGE_DIR", "./storage")),
  /** Bundled OFL fonts used by captions/headline/watermark (Montserrat, Poppins, Anton, Bebas Neue, Bangers, Inter). */
  fontsDir: path.resolve(env("FONTS_DIR", "./fonts")),
  maxUploadBytes: Number(env("MAX_UPLOAD_MB", "4096")) * 1024 * 1024,
  /** Block the studio until the user clicks the link in the verification email. Needs working SMTP in production. */
  requireEmailVerification: env("REQUIRE_EMAIL_VERIFICATION", "true") !== "false",

  bin: {
    ffmpeg: env("FFMPEG_BIN", "ffmpeg"),
    ffprobe: env("FFPROBE_BIN", "ffprobe"),
    ytdlp: env("YTDLP_BIN", "yt-dlp"),
    whisper: env("WHISPER_BIN", "whisper-cli"),
    edgeTts: env("EDGE_TTS_BIN", "edge-tts"),
    espeak: env("ESPEAK_BIN", "espeak-ng"),
    python: env("PYTHON_BIN", "python3"),
  },
  /** Speaker-following crop (auto-reframe); needs opencv-python-headless next to the Python above. */
  reframeScript: path.resolve(env("REFRAME_SCRIPT", "./py/reframe.py")),
  whisper: {
    model: env("WHISPER_MODEL", "./models/ggml-small.bin"),
    threads: Number(env("WHISPER_THREADS", "4")),
  },
  ai: {
    anthropicKey: process.env.ANTHROPIC_API_KEY ?? "",
    /** OpenAI-compatible endpoint used when a platform tier model is not a "claude-*" model (e.g. self-hosted Ollama). */
    openaiKey: process.env.OPENAI_API_KEY ?? "",
    openaiBaseUrl: env("OPENAI_BASE_URL", "https://api.openai.com/v1").replace(/\/$/, ""),
    /** Models behind "Klipin AI" (paid for by us, charged in credits). Keep the credit rates in lib/plans.ts in sync. */
    standardModel: env("AI_STANDARD_MODEL", "claude-haiku-5-5"),
    premiumModel: env("AI_PREMIUM_MODEL", "claude-sonnet-5-5"),
  },
  /** AI series: the engines drawing character sheets and generating shot videos (lib/genmedia). */
  genmedia: {
    imageProvider: env("SERIES_IMAGE_PROVIDER", "gemini"),
    videoProvider: env("SERIES_VIDEO_PROVIDER", "gemini"),
    /** Google Gemini API key (paid tier: image and video generation have no free quota). */
    geminiKey: process.env.GEMINI_API_KEY ?? "",
  },
  /** Credits, plan limits and retention. false = self-hosted mode: everything unlimited and free. */
  billingEnabled: env("BILLING_ENABLED", "true") !== "false",
  midtrans: {
    serverKey: process.env.MIDTRANS_SERVER_KEY ?? "",
    isProduction: env("MIDTRANS_IS_PRODUCTION", "false") === "true",
  },
  oauth: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID ?? "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
    },
    tiktok: {
      clientKey: process.env.TIKTOK_CLIENT_KEY ?? "",
      clientSecret: process.env.TIKTOK_CLIENT_SECRET ?? "",
    },
    facebook: {
      appId: process.env.FACEBOOK_APP_ID ?? "",
      appSecret: process.env.FACEBOOK_APP_SECRET ?? "",
      graphVersion: env("FACEBOOK_GRAPH_VERSION", "v21.0"),
    },
  },
  /** Outgoing email (verification, password reset). Without SMTP_HOST, links are printed to the API log. */
  smtp: {
    host: process.env.SMTP_HOST ?? "",
    port: Number(env("SMTP_PORT", "587")),
    /** true = TLS from the start (port 465); false = STARTTLS when offered. */
    secure: env("SMTP_SECURE", "false") === "true",
    user: process.env.SMTP_USER ?? "",
    pass: process.env.SMTP_PASS ?? "",
    from: env("MAIL_FROM", "Klipin Studio <no-reply@localhost>"),
  },
  worker: {
    concurrency: Number(env("WORKER_CONCURRENCY", "2")),
  },
  /** Text-to-speech previews per user per day (each one calls a free TTS service from our server). */
  ttsPreviewsPerDay: Number(env("TTS_PREVIEWS_PER_DAY", "100")),
};

