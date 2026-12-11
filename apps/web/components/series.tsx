"use client";

import { useState } from "react";
import { api, type Episode, type Narrator, type Series, type SeriesAspect, type SeriesLanguage } from "@/lib/api";
import { Button, Field, Input, Modal, Segmented, Textarea, Toggle, toast } from "@/components/ui";
import { VoiceChoice, VoicePreviewButton } from "@/components/voice";

export const EPISODE_STATUS: Record<Episode["status"], { label: string; tone: "neutral" | "ok" | "warn" | "bad" | "ai" }> = {
  writing: { label: "AI menulis", tone: "ai" },
  draft: { label: "Draft", tone: "neutral" },
  assembling: { label: "Menggabung", tone: "warn" },
  failed: { label: "Gagal", tone: "bad" },
};

/** A neural voice reads most like a storyteller (Edge's storyteller voice is Emma). */
export const DEFAULT_NARRATOR: Narrator = { provider: "edge", gender: "female" };

const NARRATOR_SAMPLE: Record<SeriesLanguage, string> = {
  id: "Suatu pagi di pasar yang ramai… tiba-tiba terdengar teriakan! Wah, apa yang terjadi, ya?",
  en: "One sunny morning at the busy market… someone shouted! Oh my, what could it be?",
};

/** Turn an episode's storyteller narration on or off and pick its voice; `language` is the series'. */
export function NarratorSettings({ value, language, onChange }: { value: Narrator | null; language: SeriesLanguage; onChange: (n: Narrator | null) => void }) {
  return (
    <div className="space-y-3 rounded-xl border border-line bg-panel-2 p-3">
      <Toggle
        checked={Boolean(value)}
        onChange={(on) => onChange(on ? DEFAULT_NARRATOR : null)}
        label="Narasi pendongeng"
        desc="Cerita dibacakan seperti dongeng anak di atas video (suara text-to-speech, gratis)"
      />
      {value && (
        <>
          <VoiceChoice provider={value.provider} gender={value.gender} onProvider={(provider) => onChange({ ...value, provider })} onGender={(gender) => onChange({ ...value, gender })} />
          <VoicePreviewButton className="w-full" request={() => ({ text: NARRATOR_SAMPLE[language], lang: language, style: "story", ...value })} />
        </>
      )}
    </div>
  );
}

type SeriesInput = Pick<Series, "title" | "premise" | "style" | "aspect" | "language">;

const EMPTY: SeriesInput = {
  title: "",
  premise: "",
  style: "Stylized 3D animated film look, soft cinematic lighting, vibrant colors, expressive faces",
  aspect: "9:16",
  language: "id",
};

/** Create a series (no `series`) or edit one; calls `onSaved` with the saved row. */
export function SeriesFormModal({
  open,
  onClose,
  wid,
  series,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  wid: string;
  series?: Series;
  onSaved: (s: Series) => void;
}) {
  const [form, setForm] = useState<SeriesInput>(series ?? EMPTY);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof SeriesInput>(k: K, v: SeriesInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  async function save() {
    setBusy(true);
    try {
      const res = series
        ? await api<{ series: Series }>(`/api/series/${series.id}`, { method: "PATCH", json: form })
        : await api<{ series: Series }>(`/api/workspaces/${wid}/series`, { method: "POST", json: form });
      onSaved(res.series);
      onClose();
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={series ? "Pengaturan serial" : "Serial baru"}>
      <div className="space-y-4">
        <Field label="Judul serial">
          <Input value={form.title} maxLength={100} placeholder="Baby Kungfu" onChange={(e) => set("title", e.target.value)} />
        </Field>
        <Field label="Premis" hint="dunia & formula cerita">
          <Textarea
            rows={3}
            value={form.premise}
            maxLength={1000}
            placeholder="Bayi jago kungfu berkostum ikonik yang diam-diam menolong orang di kota dan menghajar penjahat kecil dengan gaya kocak."
            onChange={(e) => set("premise", e.target.value)}
          />
        </Field>
        <Field label="Gaya visual" hint="bahasa Inggris, dipakai di setiap shot">
          <Textarea rows={2} value={form.style} maxLength={500} onChange={(e) => set("style", e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Format">
            <Segmented<SeriesAspect>
              value={form.aspect}
              onChange={(v) => set("aspect", v)}
              options={[
                { value: "9:16", label: "9:16 Vertikal" },
                { value: "16:9", label: "16:9 Lebar" },
              ]}
            />
          </Field>
          <Field label="Bahasa dialog">
            <Segmented<SeriesLanguage>
              value={form.language}
              onChange={(v) => set("language", v)}
              options={[
                { value: "id", label: "Indonesia" },
                { value: "en", label: "English" },
              ]}
            />
          </Field>
        </div>
        {series && <p className="text-xs text-muted">Mengubah gaya atau format menandai video shot yang sudah ada sebagai usang (masih bisa dipakai).</p>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button variant="primary" loading={busy} disabled={!form.title.trim() || form.premise.trim().length < 5 || form.style.trim().length < 3} onClick={save}>
            Simpan
          </Button>
        </div>
      </div>
    </Modal>
  );
}
