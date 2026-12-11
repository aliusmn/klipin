"use client";

import { useState } from "react";
import { Play } from "lucide-react";
import { loadVoice, playVoice, type VoiceRequest } from "@/lib/openingAudio";
import { Button, Segmented, toast } from "./ui";

type Provider = VoiceRequest["provider"];
type Gender = VoiceRequest["gender"];

/**
 * Text-to-speech engine and gender (and the language, when `onLang` is given), shared by a clip's opening voice-over
 * and an AI series episode's narrator.
 */
export function VoiceChoice({
  provider,
  gender,
  lang,
  onProvider,
  onGender,
  onLang,
}: {
  provider: Provider;
  gender: Gender;
  lang?: VoiceRequest["lang"];
  onProvider: (p: Provider) => void;
  onGender: (g: Gender) => void;
  onLang?: (l: VoiceRequest["lang"]) => void;
}) {
  const genders = <Segmented value={gender} onChange={onGender} options={[{ value: "female", label: "Wanita" }, { value: "male", label: "Pria" }]} />;
  return (
    <div className="space-y-3">
      <Segmented
        value={provider}
        onChange={onProvider}
        options={[
          { value: "google", label: "Google" },
          { value: "edge", label: "Edge Neural" },
          { value: "espeak", label: "Offline" },
        ]}
      />
      {onLang && lang ? (
        <div className="grid grid-cols-2 gap-2">
          <Segmented value={lang} onChange={onLang} options={[{ value: "id", label: "ID" }, { value: "en", label: "EN" }]} />
          {genders}
        </div>
      ) : (
        genders
      )}
      {provider === "google" && <p className="text-[10px] text-muted">Suara Google Translate memakai satu suara per bahasa (pilihan gender dan gaya bicara diabaikan).</p>}
    </div>
  );
}

/** Plays `request` through the server's text-to-speech; `request` returns null (after telling why) when there is nothing to read. */
export function VoicePreviewButton({ request, volume = 1, className }: { request: () => VoiceRequest | null; volume?: number; className?: string }) {
  const [loading, setLoading] = useState(false);
  return (
    <Button
      size="sm"
      variant="outline"
      className={className}
      loading={loading}
      icon={<Play className="size-3" />}
      onClick={async () => {
        const req = request();
        if (!req) return;
        setLoading(true);
        try {
          playVoice(await loadVoice(req), volume);
        } catch (e) {
          toast.error(e);
        } finally {
          setLoading(false);
        }
      }}
    >
      Dengarkan contoh
    </Button>
  );
}
