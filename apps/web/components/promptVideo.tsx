"use client";

import { useState } from "react";
import type { PromptVideo, PromptVideoRules } from "@/lib/api";
import { Button, Field, Modal, Segmented, Slider, Textarea, toast } from "./ui";

export const promptVideoStatus = (status: PromptVideo["status"]): { label: string; tone: "ok" | "bad" | "ai" } =>
  status === "ready" ? { label: "Siap diposting", tone: "ok" } : status === "failed" ? { label: "Gagal", tone: "bad" } : { label: "AI membuat video", tone: "ai" };

/** What a prompt video is generated from. */
export type PromptSpec = Pick<PromptVideo, "prompt" | "aspect" | "durationSec">;

/** Shortest prompt the API accepts. */
const MIN_PROMPT = 10;
const MAX_PROMPT = 2000;

/**
 * The prompt, format and length of a video to generate: a new one, or (with `initial`) the same video generated again.
 * `postCredits` is what the AI post text adds; null when it is not written (a video generated again keeps its text).
 */
export function PromptVideoFormModal({
  rules,
  initial,
  title,
  submitLabel,
  postCredits,
  onSubmit,
  onClose,
}: {
  rules: PromptVideoRules;
  initial?: PromptSpec;
  title: string;
  submitLabel: string;
  postCredits: number | null;
  onSubmit: (spec: PromptSpec) => Promise<void>;
  onClose: () => void;
}) {
  const [prompt, setPrompt] = useState(initial?.prompt ?? "");
  const [aspect, setAspect] = useState<PromptVideo["aspect"]>(initial?.aspect ?? "9:16");
  const [durationSec, setDurationSec] = useState(initial?.durationSec ?? Math.min(rules.maxSec, Math.max(rules.minSec, 10)));
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      await onSubmit({ prompt, aspect, durationSec });
    } catch (err) {
      toast.error(err);
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={() => !busy && onClose()} title={title} width="max-w-xl">
      <div className="space-y-4">
        <Field label="Prompt" hint={`${prompt.trim().length}/${MAX_PROMPT}`}>
          <Textarea
            rows={6}
            value={prompt}
            maxLength={MAX_PROMPT}
            placeholder="Kucing oranye memakai helm astronot melompat di permukaan bulan, kamera mengikuti dari samping, cahaya sinematik"
            onChange={(e) => setPrompt(e.target.value)}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Format">
            <Segmented<PromptVideo["aspect"]>
              value={aspect}
              onChange={setAspect}
              options={[
                { value: "9:16", label: "9:16" },
                { value: "16:9", label: "16:9" },
              ]}
            />
          </Field>
          <Slider label="Durasi" value={durationSec} min={rules.minSec} max={rules.maxSec} step={1} onChange={setDurationSec} format={(v) => `${v} detik`} />
        </div>
        <p className="text-xs text-muted">
          Videonya dibuat persis dari prompt ini, lengkap dengan suaranya.{" "}
          {postCredits === null
            ? "Judul, caption dan hashtag yang sudah ada tetap dipakai."
            : `AI sekaligus menulis judul, caption dan hashtag-nya (+${postCredits} kredit, gratis dengan API key sendiri).`}
        </p>
        <div className="flex items-center justify-end gap-2">
          <span className="mr-auto text-xs text-muted">{rules.credits[durationSec]} kredit</span>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="ai" loading={busy} disabled={prompt.trim().length < MIN_PROMPT} onClick={submit}>
            {submitLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
