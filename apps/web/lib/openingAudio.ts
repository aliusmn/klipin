"use client";

import type { ClipDesign } from "./design";

/** Stops a sound that is playing (no-op once it has finished). */
export type StopSound = () => void;

/**
 * Play an opening sound effect in the browser. Built-in effects are rough Web Audio versions of the ones the server
 * renders with ffmpeg; "asset" plays the workspace's own sound file. `volume` is the opening's effect volume (0..2).
 */
export function playSfx(id: ClipDesign["opening"]["sound"], volume: number, assetId: string | null = null): StopSound {
  if (id === "none") return () => {};
  if (id === "asset") {
    if (!assetId) return () => {};
    const audio = new Audio(`/api/assets/${assetId}/file`);
    audio.volume = Math.min(1, volume);
    void audio.play().catch(() => {});
    return () => audio.pause();
  }
  const ctx = new AudioContext();
  const now = ctx.currentTime;
  const gain = ctx.createGain();
  gain.gain.value = volume;
  gain.connect(ctx.destination);
  const osc = (f0: number, f1: number, d: number, type: OscillatorType = "sine", vol = 0.5) => {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, now);
    o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), now + d);
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + d);
    o.connect(g).connect(gain);
    o.start(now);
    o.stop(now + d);
  };
  if (id === "ding") osc(1318, 1318, 1.4, "sine", 0.4);
  if (id === "boom") osc(80, 30, 1.6, "sine", 0.9);
  if (id === "pop") osc(1000, 300, 0.25, "sine", 0.7);
  if (id === "riser") {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.setValueAtTime(150, now);
    o.frequency.exponentialRampToValueAtTime(1200, now + 1.5);
    g.gain.setValueAtTime(0.01, now);
    g.gain.linearRampToValueAtTime(0.3, now + 1.4);
    g.gain.linearRampToValueAtTime(0, now + 1.6);
    o.connect(g).connect(gain);
    o.start(now);
    o.stop(now + 1.6);
  }
  if (id === "whoosh") {
    const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.sin((Math.PI * i) / data.length) * 0.5;
    const src = ctx.createBufferSource();
    const f = ctx.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.setValueAtTime(400, now);
    f.frequency.exponentialRampToValueAtTime(3000, now + 0.9);
    src.buffer = buf;
    src.connect(f).connect(gain);
    src.start(now);
  }
  const close = () => void ctx.close().catch(() => {});
  const timer = setTimeout(close, 2500);
  return () => {
    clearTimeout(timer);
    close();
  };
}

/** "story": slower and brighter, like reading to a child (an AI series narrator); "plain" for a clip's voice-over. */
export type VoiceRequest = { text: string; provider: ClipDesign["opening"]["voice"]["provider"]; lang: "id" | "en"; gender: "female" | "male"; style: "plain" | "story" };
export type Voice = { url: string; duration: number };

/** Voices already made this session: replaying the preview does not spend the daily voice-preview quota again. */
const voices = new Map<string, Promise<Voice>>();

/** Text-to-speech of the opening voice-over through the server (the same voices as the render). */
export function loadVoice(req: VoiceRequest): Promise<Voice> {
  const key = JSON.stringify([req.text, req.provider, req.lang, req.gender, req.style]);
  let voice = voices.get(key);
  if (!voice) {
    voice = (async () => {
      const res = await fetch("/api/tts/preview", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(req),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Gagal membuat suara");
      const url = URL.createObjectURL(await res.blob());
      const duration = await new Promise<number>((resolve, reject) => {
        const a = new Audio(url);
        a.onloadedmetadata = () => resolve(a.duration);
        a.onerror = () => reject(new Error("Suara tidak bisa diputar"));
      });
      return { url, duration };
    })();
    // A failed request (e.g. the daily quota) may succeed later: do not keep it.
    voice.catch(() => voices.delete(key));
    voices.set(key, voice);
  }
  return voice;
}

/** Play a loaded voice at the voice-over volume (0..2; the browser caps an audio element at 1). */
export function playVoice(voice: Voice, volume: number): StopSound {
  const audio = new Audio(voice.url);
  audio.volume = Math.min(1, volume);
  void audio.play().catch(() => {});
  return () => audio.pause();
}
