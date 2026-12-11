"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { duckLength, HOLDING_OPENINGS, openingLength, openingVoiceText, VOICE_DELAY, type ClipDesign } from "@/lib/design";
import { loadVoice, playSfx, playVoice, type StopSound, type VoiceRequest } from "@/lib/openingAudio";
import { toast } from "../ui";
import { useEditor } from "./store";

/** Playback that begins this close to the clip start plays the opening first, as the rendered clip does. */
const START_WINDOW = 0.15;

/**
 * Plays the selected clip's opening in the editor preview the way the render does: hold the first frame for
 * "freeze-frame" / "hook-card", the effect sound at once, the voice-over after VOICE_DELAY, and the clip's own sound
 * turned down under a voice-over that plays over the clip ("hook-overlay").
 *
 * The Stage calls `onPlay` from the video's play event and `restart` when a looped clip jumps back to its start.
 */
export function useOpeningPreview(video: HTMLVideoElement | null, muted: boolean) {
  const mutedRef = useRef(muted);
  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);
  /** Set right before the opening itself resumes the video, so that play event does not start another opening. */
  const ownPlay = useRef(false);
  /** Bumped per opening, so a voice that finishes loading after the opening was stopped is ignored. */
  const run = useRef(0);
  /** Starts at each opening: replays the hook text animation. */
  const [session, setSession] = useState(0);
  const [voice, setVoice] = useState<{ key: string; duration: number } | null>(null);

  const draft = useEditor((s) => s.draft);
  const voiceReq = draft ? voiceRequest(draft.design.opening, draft.hook || draft.title) : null;
  const voiceKey = voiceReq ? JSON.stringify(voiceReq) : null;

  const begin = useCallback((v: HTMLVideoElement) => {
    const c = useEditor.getState().draft;
    if (!c) return;
    const o = c.design.opening;
    if (!o.enabled || o.template === "intro-video" || Math.abs(v.currentTime - c.startSec) > START_WINDOW) return;

    useEditor.getState().opening?.stop();
    const id = ++run.current;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const sounds: StopSound[] = [];
    const holds = HOLDING_OPENINGS.has(o.template);
    const req = voiceRequest(o, c.hook || c.title);
    const later = (sec: number, fn: () => void) => timers.push(setTimeout(fn, sec * 1000));
    const resume = () => {
      ownPlay.current = true;
      void v.play();
    };
    const stop = () => {
      run.current++;
      timers.forEach(clearTimeout);
      sounds.forEach((s) => s());
      v.volume = 1;
      const wasHolding = useEditor.getState().opening?.holding;
      useEditor.setState({ opening: null, ...(wasHolding ? { playing: false } : {}) });
    };
    const setHolding = (holding: boolean) => useEditor.setState({ opening: { holding, stop } });

    // Hold the video while the voice loads, and for the whole opening when the template freezes the clip.
    if (holds || req) {
      setHolding(true);
      v.pause();
    }
    setSession((n) => n + 1);

    void (async () => {
      const loaded = req ? await loadVoice(req).catch((e) => (toast.error(e), null)) : null;
      if (id !== run.current) return;
      if (loaded && req) setVoice({ key: JSON.stringify(req), duration: loaded.duration });
      const sound = !mutedRef.current;
      if (sound) sounds.push(playSfx(o.sound, o.volume, o.soundAssetId));
      if (sound && loaded) later(VOICE_DELAY, () => sounds.push(playVoice(loaded, o.voice.volume)));
      const length = openingLength(o, loaded?.duration ?? null);
      if (holds) {
        later(length, () => {
          useEditor.setState({ opening: null });
          resume();
        });
        return;
      }
      // Over the playing clip: its own sound goes down while the voice speaks.
      if (loaded) {
        v.volume = o.voice.duck;
        later(duckLength(loaded.duration), () => (v.volume = 1));
      }
      later(length, () => useEditor.setState({ opening: null }));
      setHolding(false);
      if (v.paused) resume();
    })();
  }, []);

  const onPlay = useCallback(
    (v: HTMLVideoElement) => {
      if (ownPlay.current) {
        ownPlay.current = false;
        return;
      }
      begin(v);
    },
    [begin],
  );

  // Leaving the editor, or a new video element, ends the opening that belonged to the old one.
  useEffect(() => () => useEditor.getState().opening?.stop(), [video]);

  return {
    onPlay,
    restart: begin,
    session,
    /** Length of the current voice-over, once it has been loaded for these exact settings. */
    voiceDuration: voice && voice.key === voiceKey ? voice.duration : null,
  };
}

/** The voice-over to synthesise for an opening, or null when it has none. */
function voiceRequest(o: ClipDesign["opening"], fallback: string): VoiceRequest | null {
  const text = openingVoiceText(o, fallback);
  return o.enabled && o.voice.enabled && text ? { text, provider: o.voice.provider, lang: o.voice.lang, gender: o.voice.gender, style: "plain" } : null;
}
