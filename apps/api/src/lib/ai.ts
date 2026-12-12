import { z } from "zod";
import { config } from "../config.js";
import type { AiProvider, Segment } from "../db/schema.js";
import { decrypt } from "./crypto.js";
import { OPENING_TEMPLATES } from "./design.js";
import { sumUsage, type AiTier, type AiUsage } from "./plans.js";
import { PLATFORMS, type Platform } from "./platforms.js";
import { formatTime } from "./transcript.js";

/** Openings the AI may suggest: all but "intro-video", which needs the workspace's own intro asset. */
const AI_OPENING_TEMPLATES = OPENING_TEMPLATES.filter((t): t is AiOpeningTemplate => t !== "intro-video");
type AiOpeningTemplate = Exclude<(typeof OPENING_TEMPLATES)[number], "intro-video">;

type ClipSuggestion = {
  title: string;
  startSec: number;
  endSec: number;
  reason: string;
  score: number;
  caption: string;
  hashtags: string[];
  /** Opening suggestion: spoken/overlay hook line, template and sound that fit the mood. */
  hook: string;
  openingTemplate: AiOpeningTemplate;
  openingSound: string;
};

/** Where a call goes. Built server-side only: the client never picks the model on our key. */
export type AiCredentials = { provider: AiProvider; model: string; apiKey: string; baseUrl: string };

/**
 * BYOK providers. OpenAI-compatible endpoints are a fixed allowlist on purpose: a user-supplied base URL
 * would let anyone make our server call internal addresses (SSRF).
 */
export const BYOK_PROVIDERS: Record<AiProvider, { label: string; baseUrl: string; defaultModel: string }> = {
  anthropic: { label: "Anthropic Claude", baseUrl: "https://api.anthropic.com", defaultModel: "claude-sonnet-5-5" },
  openai: { label: "OpenAI", baseUrl: "https://api.openai.com/v1", defaultModel: "gpt-5-mini" },
  openrouter: { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", defaultModel: "anthropic/claude-sonnet-5.5" },
  groq: { label: "Groq", baseUrl: "https://api.groq.com/openai/v1", defaultModel: "llama-3.3-70b-versatile" },
  gemini: { label: "Google Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", defaultModel: "gemini-3.5-flash-lite" },
  deepseek: { label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", defaultModel: "deepseek-chat" },
};

export const isAiProvider = (s: string): s is AiProvider => s in BYOK_PROVIDERS;

/** Klipin AI for a tier: "claude-*" models go to Anthropic, anything else to the configured OpenAI-compatible URL. */
export function platformCredentials(tier: AiTier): AiCredentials {
  const model = tier === "premium" ? config.ai.premiumModel : config.ai.standardModel;
  if (model.startsWith("claude-")) {
    return { provider: "anthropic", model, apiKey: config.ai.anthropicKey, baseUrl: BYOK_PROVIDERS.anthropic.baseUrl };
  }
  return { provider: "openai", model, apiKey: config.ai.openaiKey, baseUrl: config.ai.openaiBaseUrl };
}

export function platformAiConfigured(tier: AiTier) {
  const c = platformCredentials(tier);
  // Local OpenAI-compatible servers (e.g. Ollama) don't need a key.
  return Boolean(c.apiKey) || (c.provider === "openai" && !c.baseUrl.includes("api.openai.com"));
}

export function byokCredentials(ws: { aiProvider: AiProvider; aiModel: string | null; aiApiKey: string | null }): AiCredentials {
  if (!ws.aiApiKey) throw new Error("API key workspace belum diisi (Pengaturan → AI asisten)");
  const preset = BYOK_PROVIDERS[ws.aiProvider] ?? BYOK_PROVIDERS.anthropic;
  return { provider: ws.aiProvider, model: ws.aiModel || preset.defaultModel, apiKey: decrypt(ws.aiApiKey), baseUrl: preset.baseUrl };
}

/** Cheap authenticated call (model list) to check a key before saving it. */
export async function testAiKey(c: AiCredentials): Promise<void> {
  const res =
    c.provider === "anthropic"
      ? await fetch(`${c.baseUrl}/v1/models?limit=1`, { headers: { "x-api-key": c.apiKey, "anthropic-version": "2023-06-01" } })
      : await fetch(`${c.baseUrl}/models`, { headers: { authorization: `Bearer ${c.apiKey}` } });
  if (res.ok) return;
  if (res.status === 401 || res.status === 403) throw new Error("API key ditolak oleh provider");
  throw new Error(`Provider membalas HTTP ${res.status} saat mengecek API key`);
}

/** Effort is accepted by Claude 5.x, Opus 4.5–4.8 and Sonnet 4.6; older models reject it. */
const supportsEffort = (m: string) => /^claude-(fable|mythos|opus|sonnet|haiku)-5/.test(m) || /^claude-opus-4-[5-8]/.test(m) || m === "claude-sonnet-4-6";
/** Models that accept server-side refusal fallbacks. */
const supportsFallback = (m: string) => /^claude-(fable-5-[12]|opus-5|opus-5-5|sonnet-5-5)$/.test(m);

type Block = { text: string; cache?: boolean };
type CallResult = { text: string; usage: AiUsage; model: string };

/**
 * Output tokens every call reserves on top of its JSON: thinking is billed as output and counts against
 * max_tokens, so a budget sized for the JSON alone gets the reply cut off.
 */
const THINKING_ROOM = 4000;
const TRUNCATED = "Respons AI terpotong (batas token), coba lagi";

async function callAnthropic(c: AiCredentials, system: string, blocks: Block[], maxTokens: number): Promise<CallResult> {
  if (!c.apiKey) throw new Error("ANTHROPIC_API_KEY belum diatur");
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-api-key": c.apiKey,
    "anthropic-version": "2023-06-01",
  };
  const body: Record<string, unknown> = {
    model: c.model,
    max_tokens: maxTokens,
    system,
    messages: [
      {
        role: "user",
        content: blocks.map((b) => ({ type: "text", text: b.text, ...(b.cache ? { cache_control: { type: "ephemeral" } } : {}) })),
      },
    ],
  };
  // Picking moments from a transcript needs little deliberation; low effort keeps thinking tokens (billed as output) small.
  if (supportsEffort(c.model)) body.output_config = { effort: "low" };
  if (supportsFallback(c.model)) {
    headers["anthropic-beta"] = "server-side-fallback-2026-07-01";
    body.fallbacks = "default";
  }
  const res = await fetch(`${c.baseUrl}/v1/messages`, { method: "POST", headers, body: JSON.stringify(body) });
  const data = (await res.json()) as {
    model?: string;
    stop_reason?: string;
    content?: Array<{ type: string; text?: string }>;
    usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
    error?: { message?: string };
  };
  if (!res.ok) {
    if (res.status === 401) throw new Error("API key Anthropic ditolak (401)");
    throw new Error(`Anthropic API ${res.status}: ${data.error?.message ?? "unknown error"}`);
  }
  const usage: AiUsage = {
    inputTokens: data.usage?.input_tokens ?? 0,
    outputTokens: data.usage?.output_tokens ?? 0,
    cacheReadTokens: data.usage?.cache_read_input_tokens ?? 0,
    cacheWriteTokens: data.usage?.cache_creation_input_tokens ?? 0,
  };
  if (data.stop_reason === "refusal") throw Object.assign(new Error("AI menolak memproses transkrip ini"), { usage });
  if (data.stop_reason === "max_tokens") throw Object.assign(new Error(TRUNCATED), { usage });
  const text = (data.content ?? []).filter((x) => x.type === "text").map((x) => x.text).join("");
  return { text, usage, model: data.model ?? c.model };
}

async function callOpenAI(c: AiCredentials, system: string, blocks: Block[]): Promise<CallResult> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (c.apiKey) headers.authorization = `Bearer ${c.apiKey}`;
  // No temperature: GPT-5 family and other reasoning models reject non-default values.
  const res = await fetch(`${c.baseUrl}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: c.model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: blocks.map((b) => b.text).join("\n\n") },
      ],
    }),
  });
  const data = (await res.json()) as {
    model?: string;
    choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } };
    error?: { message?: string };
  };
  if (!res.ok) {
    if (res.status === 401) throw new Error("API key ditolak (401)");
    throw new Error(`OpenAI-compatible API ${res.status}: ${data.error?.message ?? "unknown error"}`);
  }
  const cached = data.usage?.prompt_tokens_details?.cached_tokens ?? 0;
  const usage: AiUsage = {
    inputTokens: (data.usage?.prompt_tokens ?? 0) - cached,
    outputTokens: data.usage?.completion_tokens ?? 0,
    cacheReadTokens: cached,
    cacheWriteTokens: 0,
  };
  if (data.choices?.[0]?.finish_reason === "length") throw Object.assign(new Error(TRUNCATED), { usage });
  return { text: data.choices?.[0]?.message?.content ?? "", usage, model: data.model ?? c.model };
}

/** Characters of transcript one analysis sends at most (≈ 60k tokens). */
const TRANSCRIPT_BUDGET = 150_000;

/** Condense very long transcripts so they fit comfortably in the model context. */
function transcriptForPrompt(segments: Segment[], maxChars = TRANSCRIPT_BUDGET) {
  const line = (s: Segment) => `[${s.start.toFixed(1)}-${s.end.toFixed(1)}] ${s.text}`;
  let lines = segments.map(line);
  let windowSec = 15;
  while (lines.join("\n").length > maxChars && windowSec <= 240) {
    const merged: Segment[] = [];
    for (const s of segments) {
      const last = merged[merged.length - 1];
      if (last && s.end - last.start <= windowSec) {
        last.text += ` ${s.text}`;
        last.end = s.end;
      } else merged.push({ ...s });
    }
    lines = merged.map(line);
    windowSec *= 2;
  }
  return lines.join("\n").slice(0, maxChars);
}

/**
 * One model call whose reply must be a JSON object. A reply that cannot be parsed still carries the usage,
 * so the caller can log what the failed call cost.
 */
async function callJson<T>(c: AiCredentials, system: string, blocks: Block[], maxTokens: number): Promise<{ data: T; usage: AiUsage; model: string }> {
  const res = c.provider === "anthropic" ? await callAnthropic(c, system, blocks, maxTokens) : await callOpenAI(c, system, blocks);
  try {
    return { data: extractJson(res.text) as T, usage: res.usage, model: res.model };
  } catch (err) {
    throw Object.assign(err as Error, { usage: res.usage });
  }
}

function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end < 0) throw new Error("Respons AI tidak berisi JSON");
  const raw = candidate.slice(start, end + 1);
  try {
    return JSON.parse(raw);
  } catch {
    // Models sometimes put raw newlines/tabs inside JSON strings; escape control characters within strings and retry.
    let out = "";
    let inString = false;
    let escaped = false;
    for (const ch of raw) {
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        else if (ch < " ") {
          out += ch === "\n" ? "\\n" : ch === "\t" ? "\\t" : ch === "\r" ? "\\r" : "";
          continue;
        }
      } else if (ch === '"') inString = true;
      out += ch;
    }
    return JSON.parse(out);
  }
}

const SYSTEM_PROMPT = `You are a senior short-form video editor (TikTok, YouTube Shorts, Facebook Reels).
You receive a timestamped transcript of a long video, then the creator's preference and the clip constraints.
Pick the strongest self-contained moments that match the preference and would perform well as vertical shorts:
a strong hook in the first 3 seconds, a clear payoff, no dangling context, clean start/end on sentence boundaries.

Rules:
- Return ONLY JSON: {"clips":[{"title":string,"start_sec":number,"end_sec":number,"score":integer 1-100,"reason":string,"hook":string,"opening_template":${AI_OPENING_TEMPLATES.map((t) => `"${t}"`).join("|")},"opening_sound":"whoosh"|"ding"|"boom"|"riser"|"pop"|"none","caption":string,"hashtags":string[]}]}
- Use the transcript timestamps (seconds). Respect the minimum and maximum clip length given in the request.
- Clips must not overlap. Order by score, best first.
- "reason": 1-3 sentences explaining WHY this moment matches the preference and why it will hook viewers. Mention what happens.
- "hook": a punchy opening line (max 70 chars) shown on screen and read by a voice-over in the first 2 seconds to stop the scroll.
- "opening_template": "hook-overlay" (text over the first seconds of the clip, best for most clips), "freeze-frame" (the first frame holds still for ~2s under the hook before the clip plays, good when the first line needs a teaser or a question) or "hook-card" (a separate 2s title card before the clip, good for dramatic/story clips).
- "opening_sound": pick to match the mood — tense/dramatic → "boom" or "riser"; funny → "pop" or "ding"; informative/energetic → "whoosh"; calm → "none".
- "title": short catchy title (max 80 chars). "caption": social caption (max 200 chars). "hashtags": 3-6 tags without "#".
- Write title, reason and caption in the same language as the creator's preference (Indonesian if the preference is Indonesian).`;

export async function suggestClips(opts: {
  creds: AiCredentials;
  prompt: string;
  segments: Segment[];
  durationSec: number;
  title: string;
  count: number;
  minSec: number;
  maxSec: number;
}): Promise<{ suggestions: ClipSuggestion[]; usage: AiUsage; model: string }> {
  // The transcript block comes first and is marked cacheable, so asking again with another preference
  // on the same video only pays the cache-read rate for it. Everything that varies goes after it.
  const blocks: Block[] = [
    {
      text: `Video title: ${opts.title}
Video duration: ${opts.durationSec.toFixed(1)}s (${formatTime(opts.durationSec)})

Transcript ([start-end] text, seconds):
${transcriptForPrompt(opts.segments)}`,
      cache: true,
    },
    {
      text: `Number of clips wanted: up to ${opts.count}
Each clip must last between ${opts.minSec} and ${opts.maxSec} seconds.
Creator preference: ${opts.prompt}`,
    },
  ];
  // ~300 output tokens per clip; a cut-off JSON would waste the whole run.
  const maxTokens = THINKING_ROOM + 400 * opts.count;
  const res = await callJson<{ clips?: Array<Record<string, unknown>> }>(opts.creds, SYSTEM_PROMPT, blocks, maxTokens);
  const list = Array.isArray(res.data.clips) ? res.data.clips : [];
  return {
    suggestions: normaliseSuggestions(list, opts.segments, opts.durationSec, opts.minSec, opts.maxSec).slice(0, opts.count),
    usage: res.usage,
    model: res.model,
  };
}

type Span = { startSec: number; endSec: number };

/**
 * A model-picked span made usable: clamped to the video, snapped to sentence boundaries, held to the length limits.
 * `tailSec` is kept after the snapped end (within the limits), for an untranscribed reaction.
 * Null when the model's numbers are not usable or the span overlaps one of `taken` by more than half.
 */
function fitSpan(
  raw: Record<string, unknown>,
  v: { segments: Segment[]; durationSec: number },
  limits: { minSec: number; maxSec: number; tailSec?: number },
  taken: Span[],
): Span | null {
  const snap = (t: number, edge: "start" | "end") => {
    let best = t;
    let bestDist = 1.5; // only snap if within 1.5s
    for (const s of v.segments) {
      const at = edge === "start" ? s.start : s.end;
      const d = Math.abs(at - t);
      if (d < bestDist) {
        bestDist = d;
        best = at;
      }
    }
    return best;
  };
  let start = Number(raw.start_sec ?? raw.start);
  let end = Number(raw.end_sec ?? raw.end);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  start = Math.max(0, snap(start, "start"));
  const tail = limits.tailSec ?? 0;
  end = Math.min(v.durationSec || end + tail, snap(end, "end") + tail);
  if (end - start < limits.minSec) end = Math.min(v.durationSec || start + limits.minSec, start + limits.minSec);
  if (end - start > limits.maxSec) end = start + limits.maxSec;
  if (end - start < Math.min(3, limits.minSec)) return null;
  if (taken.some((o) => Math.min(o.endSec, end) - Math.max(o.startSec, start) > 0.5 * (end - start))) return null;
  return { startSec: Math.round(start * 100) / 100, endSec: Math.round(end * 100) / 100 };
}

/** Validate model output: clamp to video, snap to sentence boundaries, enforce length, drop overlaps. */
function normaliseSuggestions(
  list: Array<Record<string, unknown>>,
  segments: Segment[],
  durationSec: number,
  minSec: number,
  maxSec: number,
): ClipSuggestion[] {
  const out: ClipSuggestion[] = [];
  for (const c of list) {
    const span = fitSpan(c, { segments, durationSec }, { minSec, maxSec }, out);
    if (!span) continue;
    out.push({
      title: String(c.title ?? "Clip").slice(0, 120),
      ...span,
      reason: String(c.reason ?? ""),
      score: Math.max(1, Math.min(100, Math.round(Number(c.score ?? 50)))),
      caption: String(c.caption ?? "").slice(0, 2000),
      hashtags: Array.isArray(c.hashtags)
        ? (c.hashtags as unknown[]).map((h) => String(h).replace(/^#/, "").replace(/\s+/g, "")).filter(Boolean).slice(0, 10)
        : [],
      hook: String(c.hook ?? c.title ?? "").slice(0, 200),
      openingTemplate: AI_OPENING_TEMPLATES.find((t) => t === c.opening_template) ?? "hook-overlay",
      openingSound: String(c.opening_sound ?? "whoosh"),
    });
  }
  return out.sort((a, b) => b.score - a.score);
}

// ───────────────────────── Compilation moments ─────────────────────────

const MOMENTS_PROMPT = `You are a senior short-form video editor making a compilation short: "the N best moments" on one theme.
You receive the timestamped transcripts of one or more videos (V1, V2, …), then the theme, how many moments are wanted and how long each may last.
Pick the moments across ALL the videos that best match the theme.

Each moment is played on its own to a viewer who has not seen the video, so it must carry its whole arc:
1. Setup: start where the situation that leads to the peak begins: the question, remark, action or build-up the peak
   answers or breaks. A viewer must understand WHY the peak is funny (or scary, tense, touching, …) from the moment
   alone. Never start on the punchline, the scream or the reveal itself.
2. Peak: the punchline, scare, twist or climax that makes it match the theme.
3. Reaction: end after the reaction has played out: the laughter, the reply to the punchline, the scream and the
   silence after it. Reactions such as laughter are often missing from the transcript; end at the last line that
   belongs to the reaction, not at the peak line (the app keeps a short tail after it).
If a moment's whole arc does not fit the length limit, skip it and pick another; never cut the setup to make it fit.

Rules:
- Return ONLY JSON: {"moments":[{"video":integer,"start_sec":number,"end_sec":number,"label":string,"score":integer 1-100}]}
- "video" is the number after V. Use that video's transcript timestamps (seconds) and respect the moment length limits.
- Moments of the same video must not overlap. Never invent a moment the transcript does not show.
- Order the moments for the compilation: a strong opener first, the very best moment last.
- "label": a short on-screen label for the moment (max 40 characters, no number, no emoji) in the language of the theme.
- Return fewer moments rather than weak ones that do not match the theme.`;

/** Kept after a moment's last transcript line, where laughter and other reactions usually go untranscribed. */
const REACTION_TAIL_SEC = 1.5;

/** A moment picked for a compilation, in `videos[video]`. */
export type Moment = Span & { video: number; label: string; score: number };

/** Pick up to `count` moments on `theme` across several videos, in the order they should play. */
export async function pickMoments(opts: {
  creds: AiCredentials;
  theme: string;
  videos: { title: string; durationSec: number; segments: Segment[] }[];
  count: number;
  minSec: number;
  maxSec: number;
}): Promise<{ moments: Moment[]; usage: AiUsage; model: string }> {
  // The transcripts share one budget, so many videos together cost what one long video does.
  const perVideo = Math.floor(TRANSCRIPT_BUDGET / opts.videos.length);
  const blocks: Block[] = [
    {
      text: opts.videos
        .map(
          (v, i) => `V${i + 1}: ${v.title}
Duration: ${v.durationSec.toFixed(1)}s (${formatTime(v.durationSec)})
Transcript ([start-end] text, seconds):
${transcriptForPrompt(v.segments, perVideo)}`,
        )
        .join("\n\n"),
      cache: true,
    },
    {
      text: `Theme: ${opts.theme}
Number of moments wanted: up to ${opts.count}
Each moment must last between ${opts.minSec} and ${opts.maxSec} seconds.`,
    },
  ];
  const maxTokens = THINKING_ROOM + 200 * opts.count;
  const res = await callJson<{ moments?: Array<Record<string, unknown>> }>(opts.creds, MOMENTS_PROMPT, blocks, maxTokens);
  const taken: Span[][] = opts.videos.map(() => []);
  const moments: Moment[] = [];
  for (const m of Array.isArray(res.data.moments) ? res.data.moments : []) {
    const video = Math.round(Number(m.video)) - 1;
    const v = opts.videos[video];
    if (!v || moments.length >= opts.count) continue;
    const span = fitSpan(m, v, { ...opts, tailSec: REACTION_TAIL_SEC }, taken[video]);
    const label = String(m.label ?? "").trim().slice(0, 60);
    if (!span || !label) continue;
    taken[video].push(span);
    moments.push({ ...span, video, label, score: Math.max(1, Math.min(100, Math.round(Number(m.score ?? 50)))) });
  }
  return { moments, usage: res.usage, model: res.model };
}

// ───────────────────────── Upload metadata (title, description, hashtags, YouTube tags) ─────────────────────────

type PublishMeta = { title: string; description: string; hashtags: string[]; tags: string[] };

const META_PROMPT = `You write upload metadata for short vertical videos (YouTube Shorts, TikTok, Facebook Reels, Instagram Reels).
Write in the same language as the transcript (casual Indonesian if it is Indonesian). Never invent facts, names, numbers or promises that are not in the clip.

How each platform uses it (the app sends these through the official upload APIs):
- YouTube Shorts: "title" is the video title (max 100 chars; the app appends #Shorts). "description" + hashtags go in the description; the first 3 hashtags show above the title. "tags" go in snippet.tags: search keywords, not hashtags.
- TikTok: there is no separate title or tags field. The app posts title + description + hashtags as one caption, and TikTok indexes the #hashtags inside it.
- Facebook Reels: description with hashtags; the title is mostly hidden on Reels.
- Instagram Reels: one caption (title + description + hashtags, max 2200 chars, at most 30 hashtags); the first line shows before "more".

Rules:
- title: a curiosity hook of at most 70 characters, no hashtags, no clickbait that the clip does not deliver, at most one emoji.
- description: 1–3 short lines about what the viewer gets, then one call to action (follow / comment question). No hashtags in it. Max 400 characters.
- hashtags: 3–6, without "#", no spaces; mix 1–2 broad ones with specific topic ones. Avoid spammy tags like fyp/viral unless the creator asks.
- tags: 8–15 YouTube search keywords (1–4 words each, lowercase), most specific first.
- Never use the characters < or >.

Reply with ONLY a JSON object: {"title": "...", "description": "...", "hashtags": ["..."], "tags": ["..."]}`;

const clean = (s: unknown, max: number) =>
  String(s ?? "")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, max);

function cleanHashtag(s: string) {
  return s.replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, "").slice(0, 60);
}

/** Suggest upload metadata for one clip from its own transcript excerpt. */
export async function suggestPublishMeta(opts: {
  creds: AiCredentials;
  platforms: Platform[];
  videoTitle: string;
  clip: { title: string; hook: string | null; reason: string | null; hashtags: string[]; durationSec: number };
  transcript: string;
  /** For a video the AI generated: the prompt it was made from, which stands in for the transcript. */
  prompt?: string;
  hint?: string;
}): Promise<{ meta: PublishMeta; usage: AiUsage; model: string }> {
  const blocks: Block[] = [
    {
      text: `Source video: ${opts.videoTitle}
Clip working title: ${opts.clip.title}
Clip length: ${Math.round(opts.clip.durationSec)}s${opts.clip.hook ? `\nOpening hook shown on screen: ${opts.clip.hook}` : ""}${opts.clip.reason ? `\nWhy this moment was picked: ${opts.clip.reason}` : ""}${opts.clip.hashtags.length ? `\nHashtags suggested earlier: ${opts.clip.hashtags.join(", ")}` : ""}
Posting to: ${(opts.platforms.length ? opts.platforms : PLATFORMS).join(", ")}
${opts.hint ? `Creator instruction: ${opts.hint}\n` : ""}${
        opts.prompt
          ? `This video was generated by AI from the prompt below; describe what it shows and write in casual Indonesian.
Generation prompt:
${opts.prompt}`
          : `Clip transcript:
${opts.transcript || "(no transcript available)"}`
      }`,
    },
  ];
  const res = await callJson<Record<string, unknown>>(opts.creds, META_PROMPT, blocks, 2500);
  const raw = res.data;
  const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
  const hashtags = [...new Set(list(raw.hashtags).map(cleanHashtag).filter(Boolean))].slice(0, 8);
  const tags = [...new Set(list(raw.tags).map((t) => clean(t, 60).replace(/,/g, " ").replace(/^#/, "").replace(/\s+/g, " ").trim().toLowerCase()).filter(Boolean))].slice(0, 20);
  const meta: PublishMeta = {
    title: clean(raw.title, 100),
    description: clean(raw.description, 1500),
    hashtags,
    tags,
  };
  if (!meta.title) throw Object.assign(new Error("AI tidak mengembalikan judul"), { usage: res.usage });
  return { meta, usage: res.usage, model: res.model };
}

// ───────────────────────── Caption translation ─────────────────────────

export const CAPTION_LANGUAGES = { id: "Indonesian", en: "English" } as const;
export type CaptionLanguage = keyof typeof CAPTION_LANGUAGES;

const TRANSLATE_PROMPT = `You translate the spoken lines of a short video into on-screen captions.
Translate each numbered line on its own so it keeps its timing: natural, spoken style, same tone, roughly the same length.
Keep names, brands and numbers. Never merge, split, skip or add lines.
Reply with ONLY a JSON object: {"lines": ["...", "..."]} with exactly one entry per input line, in order.`;

/** Translate caption segments line by line; timings stay the same, only the text changes. */
export async function translateSegments(opts: {
  creds: AiCredentials;
  segments: Segment[];
  to: CaptionLanguage;
}): Promise<{ segments: Segment[]; usage: AiUsage; model: string }> {
  const blocks: Block[] = [
    {
      text: `Translate into ${CAPTION_LANGUAGES[opts.to]}.\n\n${opts.segments.map((s, i) => `${i + 1}. ${s.text}`).join("\n")}`,
    },
  ];
  // Captions of one clip are short; output is about as long as the input.
  const maxTokens = THINKING_ROOM + opts.segments.reduce((n, s) => n + s.text.length, 0);
  const res = await callJson<{ lines?: unknown }>(opts.creds, TRANSLATE_PROMPT, blocks, maxTokens);
  const lines = Array.isArray(res.data.lines) ? res.data.lines.map((l) => String(l ?? "").trim()) : [];
  if (lines.length !== opts.segments.length || lines.some((l) => !l)) {
    throw Object.assign(new Error("Terjemahan AI tidak lengkap, coba lagi"), { usage: res.usage });
  }
  return { segments: opts.segments.map((s, i) => ({ ...s, text: lines[i] })), usage: res.usage, model: res.model };
}

// ───────────────────────── AI series episode ─────────────────────────

/**
 * Words the narrator can say over a shot: a storyteller reads about 2.2 words a second, and starts a moment after
 * the cut. Longer lines are sped up a little, then cut, when the episode is joined.
 */
export const narrationMaxWords = (durationSec: number) => Math.max(3, Math.floor((durationSec - 0.5) * 2.2));

const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length;

/** A narration line that fits its shot ("" = the narrator stays silent over it). */
const narrationLine = (durationSec: number) =>
  z
    .string()
    .trim()
    .max(500)
    .refine((t) => countWords(t) <= narrationMaxWords(durationSec), { message: `at most ${narrationMaxWords(durationSec)} words for a ${durationSec}s shot` });

const NARRATION_RULES = `Narration: a warm storyteller reads the episode aloud like a children's bedtime story, over the joined video.
- Write it in {language}: simple, vivid words a child understands, in the past tense of a told story (e.g. "Suatu pagi
  di pasar yang ramai…" / "One sunny morning at the busy market…"), with a gentle, playful rhythm.
- Write it to be read aloud warmly: short phrases, "…" for a suspense pause, "!" for excitement, sound words
  ("Wusss!", "Bruk!") and now and then a question to the child ("Wah, apa yang terjadi, ya?"). Never shout in capitals.
- Every shot gets ONE narration line that fits its length: at most 2.2 words per second of the shot minus half a
  second (a 6s shot: at most 12 words). Leave a line empty ("") only for a pure action beat or the punchline.
- The narration tells what the picture cannot (feelings, why, what comes next); never describe camera moves.
- Shot 1's line opens the tale; the last shot's line closes it with a soft, satisfying ending or a small lesson.`;

const EPISODE_PROMPT = `You write episodes of a short-form AI video series for Facebook Reels, TikTok and YouTube Shorts.
Every episode is a sequence of shots; a video model generates each shot separately, with sound, from your shot text and
from the reference images of the series characters in it. The shots are then joined into one video.

Episode rules:
- A complete mini story: shot 1 hooks the viewer within its first 2 seconds, then a clear problem, an escalation, and a
  satisfying payoff (funny, surprising or heroic) in the last shot. Original story; never copy a film, show or brand.
- Use the series characters by their exact names. Each shot shows at most {maxCharacters} series characters; other
  people or creatures are side characters: give each a fixed short look (e.g. "a skinny thief in a black hoodie") and
  repeat it word for word in every shot they appear in, so they look the same across shots.
- Continuity: keep the same place, time of day, clothes and props across shots unless the story moves on.
- Each shot is ONE continuous moment from {minSec} to {maxSec} seconds: say where it is, who does what, the camera
  (angle, movement, slow motion…) and the sound. {dialogue}
- Action and fights are cartoon slapstick: comic impact, no blood, no injuries, nobody seriously hurt.
- No on-screen text, captions, logos or watermarks in the shots. Do not describe the visual style; it is added for you.
- Write the shot text in English (except the quoted dialogue).
{narration}
Reply with ONLY a JSON object: {"title": string, "shots": [{"characters": [series character names], "durationSec": integer, "prompt": string{narrationField}}]}`;

const DIALOGUE = {
  spoken: "Dialogue is short, in {language}, written in quotes with who says it.",
  narrated:
    "A narrator tells the story over the shots, so characters only make short sounds and exclamations (a gasp, a laugh, one or two words in {language}, in quotes); no conversations, and no narrator voice in the shot itself.",
};

const NARRATION_PROMPT = `You write the narration of an episode of a short-form AI video series. The episode's shots are already
made; you get each shot's description (in English) and its length.

${NARRATION_RULES}

Reply with ONLY a JSON object: {"lines": [one string per shot, in shot order]}`;

type Series = { title: string; premise: string; language: "id" | "en"; aspect: string };
type Cast = { name: string; description: string }[];

const languageName = (l: "id" | "en") => (l === "id" ? "Indonesian" : "English");

/** What the AI knows about the series in every episode task. */
const seriesBrief = (series: Series, characters: Cast) => `Series: ${series.title}
Premise: ${series.premise}
Format: ${series.aspect} short video
Series characters:
${characters.map((c) => `- ${c.name}: ${c.description}`).join("\n") || "(none)"}`;

/** A JSON reply checked against `schema`; one that breaks it gets one repair round listing the problems. */
async function callValidated<S extends z.ZodType>(
  creds: AiCredentials,
  system: string,
  blocks: Block[],
  maxTokens: number,
  schema: S,
  failure: string,
): Promise<{ data: z.infer<S>; usage: AiUsage; model: string }> {
  const first = await callJson<unknown>(creds, system, blocks, maxTokens);
  const parsed = schema.safeParse(first.data);
  if (parsed.success) return { data: parsed.data, usage: first.usage, model: first.model };

  const problems = parsed.error.issues.slice(0, 20).map((i) => `- ${i.path.join(".")}: ${i.message}`).join("\n");
  const repair = await callJson<unknown>(
    creds,
    system,
    [...blocks, { text: `Your previous reply broke these rules:\n${problems}\n\nPrevious reply:\n${JSON.stringify(first.data)}\n\nReply with the corrected full JSON only.` }],
    maxTokens,
  );
  const usage = sumUsage(first.usage, repair.usage);
  const fixed = schema.safeParse(repair.data);
  if (!fixed.success) throw Object.assign(new Error(failure), { usage });
  return { data: fixed.data, usage, model: repair.model };
}

/** A written episode: series characters by name, mapped to ids by the caller; narration is "" when not narrated. */
type EpisodeDraft = { title: string; shots: { characters: string[]; durationSec: number; prompt: string; narration: string }[] };

/** Write the shots of an episode, and their narration when `narrated`. */
export async function writeEpisode(opts: {
  creds: AiCredentials;
  series: Series;
  characters: Cast;
  idea: string;
  targetSec: number;
  narrated: boolean;
  shot: { minSec: number; maxSec: number; maxCharacters: number };
}): Promise<{ episode: EpisodeDraft; usage: AiUsage; model: string }> {
  const { shot, narrated } = opts;
  const names = opts.characters.map((c) => c.name);
  const shotSchema = z
    .object({
      characters: z
        .array(z.string().refine((n) => names.includes(n), { message: `must be one of: ${names.join(", ") || "(no series characters)"}` }))
        .max(shot.maxCharacters),
      durationSec: z.number().int().min(shot.minSec).max(shot.maxSec),
      prompt: z.string().trim().min(20).max(2000),
      narration: z.string().optional(),
    })
    .superRefine((v, ctx) => {
      if (!narrated) return;
      const line = narrationLine(v.durationSec).safeParse(v.narration ?? "");
      if (!line.success) ctx.addIssue({ code: "custom", path: ["narration"], message: line.error.issues[0].message });
    })
    .transform((v) => ({ ...v, narration: narrated ? (v.narration ?? "").trim() : "" }));
  const schema = z.object({ title: z.string().trim().min(1).max(100), shots: z.array(shotSchema).min(2).max(15) });
  const system = EPISODE_PROMPT.replace("{dialogue}", DIALOGUE[narrated ? "narrated" : "spoken"])
    .replace("{narration}", narrated ? `\n${NARRATION_RULES}\n` : "")
    .replace("{narrationField}", narrated ? ', "narration": string' : "")
    .replaceAll("{maxCharacters}", String(shot.maxCharacters))
    .replaceAll("{minSec}", String(shot.minSec))
    .replaceAll("{maxSec}", String(shot.maxSec))
    .replaceAll("{language}", languageName(opts.series.language));
  const blocks: Block[] = [
    {
      text: `${seriesBrief(opts.series, opts.characters)}

Episode idea: ${opts.idea}
Length: about ${opts.targetSec} seconds in total (the shot durations add up to roughly that).`,
    },
  ];
  const res = await callValidated(opts.creds, system, blocks, THINKING_ROOM + 2000, schema, "Episode dari AI tidak valid, coba lagi");
  return { episode: res.data, usage: res.usage, model: res.model };
}

/** Write the narration of an episode whose shots exist: one line per shot, in order. */
export async function writeNarration(opts: {
  creds: AiCredentials;
  series: Series;
  characters: Cast;
  title: string;
  idea: string;
  shots: { prompt: string; durationSec: number }[];
}): Promise<{ lines: string[]; usage: AiUsage; model: string }> {
  const schema = z.object({
    lines: z
      .array(z.string())
      .length(opts.shots.length)
      .superRefine((lines, ctx) =>
        lines.forEach((line, i) => {
          const ok = narrationLine(opts.shots[i].durationSec).safeParse(line);
          if (!ok.success) ctx.addIssue({ code: "custom", path: [i], message: ok.error.issues[0].message });
        }),
      )
      .transform((lines) => lines.map((l) => l.trim())),
  });
  const blocks: Block[] = [
    {
      text: `${seriesBrief(opts.series, opts.characters)}

Episode: ${opts.title}
Idea: ${opts.idea}
Shots:
${opts.shots.map((s, i) => `${i + 1}. (${s.durationSec}s, at most ${narrationMaxWords(s.durationSec)} words) ${s.prompt}`).join("\n")}`,
    },
  ];
  const system = NARRATION_PROMPT.replaceAll("{language}", languageName(opts.series.language));
  const maxTokens = THINKING_ROOM + opts.shots.length * 120;
  const res = await callValidated(opts.creds, system, blocks, maxTokens, schema, "Narasi dari AI tidak valid, coba lagi");
  return { lines: res.data.lines, usage: res.usage, model: res.model };
}
