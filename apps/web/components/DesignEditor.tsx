"use client";

import { useRef, useState, type ReactNode } from "react";
import useSWR from "swr";
import { ChevronDown, ImageIcon, Loader2, Music, Plus, Trash2, Video } from "lucide-react";
import { api, fetcher, uploadOrigin, uploadWithProgress, type Asset } from "@/lib/api";
import {
  CAPTION_PRESETS,
  FONTS,
  LAYOUT_TEMPLATES,
  OPENING_ANIMATIONS,
  OPENING_FRAME_LABELS,
  OPENING_TEMPLATES,
  SOUNDS,
  fillCrop,
  openingVoiceText,
  patchDesign,
  type ClipDesign,
  type FontName,
  type TextLook,
} from "@/lib/design";
import { OPENING_FRAMES, ROUNDED_FRAMES } from "@shared/frames";
import { playSfx } from "@/lib/openingAudio";
import { OpeningText } from "./OpeningText";
import { useBilling } from "./Shell";
import { Button, cn, ColorInput, Field, Input, Segmented, Select, Slider, Textarea, Toggle, toast } from "./ui";
import { VoiceChoice, VoicePreviewButton } from "./voice";

export function Section({ title, icon, children, defaultOpen = true, right }: { title: string; icon?: ReactNode; children: ReactNode; defaultOpen?: boolean; right?: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border-b border-line">
      <div className="flex items-center gap-2 px-4 py-3">
        <button onClick={() => setOpen(!open)} className="flex flex-1 items-center gap-2 text-left text-xs font-semibold">
          {icon}
          {title}
          <ChevronDown className={cn("ml-auto size-3.5 text-muted transition", !open && "-rotate-90")} />
        </button>
        {right}
      </div>
      {open && <div className="space-y-3.5 px-4 pb-4">{children}</div>}
    </div>
  );
}

const fontOptions = FONTS.map((f) => ({ value: f, label: f }));
const pct = (v: number) => `${Math.round(v * 100)}%`;
/** Hook size and canvas scale of the frame samples in the frame picker. */
const FRAME_SAMPLE_SIZE = 80;
const FRAME_SAMPLE_SCALE = 0.22;

function useAssets(wid: string) {
  return useSWR<{ assets: Asset[] }>(`/api/workspaces/${wid}/assets`, fetcher);
}

export function AssetPicker({ wid, kind, value, onChange }: { wid: string; kind: Asset["kind"]; value: string | null; onChange: (id: string | null) => void }) {
  const { data, mutate } = useAssets(wid);
  const [uploading, setUploading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const list = (data?.assets ?? []).filter((a) => a.kind === kind);
  const accept = kind === "image" ? "image/png,image/jpeg,image/webp" : kind === "audio" ? "audio/*" : "video/*";
  return (
    <div className="grid grid-cols-4 gap-1.5">
      {list.map((a) => (
        <button
          key={a.id}
          onClick={() => onChange(a.id)}
          title={a.name}
          className={cn("relative aspect-square overflow-hidden rounded-lg border bg-panel-3", value === a.id ? "border-accent ring-2 ring-accent/30" : "border-line hover:border-fg/30")}
        >
          {kind === "image" ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`/api/assets/${a.id}/file`} alt="" className="h-full w-full object-contain" />
          ) : (
            <span className="flex h-full flex-col items-center justify-center gap-1 p-1 text-[9px] text-muted">
              {kind === "audio" ? <Music className="size-4" /> : <Video className="size-4" />}
              <span className="line-clamp-2 break-all">{a.name}</span>
            </span>
          )}
        </button>
      ))}
      <button
        onClick={() => input.current?.click()}
        className="flex aspect-square items-center justify-center rounded-lg border border-dashed border-line text-muted hover:border-fg/30 hover:text-fg"
        title="Upload"
      >
        {uploading ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
      </button>
      <input
        ref={input}
        type="file"
        accept={accept}
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          setUploading(true);
          try {
            const form = new FormData();
            form.append("file", f);
            const res = await uploadWithProgress<{ asset: Asset }>(`${uploadOrigin}/api/workspaces/${wid}/assets`, form, () => {});
            await mutate();
            onChange(res.asset.id);
          } catch (err) {
            toast.error(err);
          } finally {
            setUploading(false);
            e.target.value = "";
          }
        }}
      />
    </div>
  );
}

/** Font, size, colours, vertical position and box of a headline-like text. */
export function TextLookFields({ look, onChange }: { look: TextLook; onChange: (look: TextLook) => void }) {
  const set = (patch: Partial<TextLook>) => onChange({ ...look, ...patch });
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Font">
          <Select value={look.font} onChange={(font: FontName) => set({ font })} options={fontOptions} />
        </Field>
        <Slider label="Ukuran" value={look.size} min={24} max={140} step={1} onChange={(size) => set({ size })} format={(n) => `${n}px`} />
        <ColorInput label="Warna teks" value={look.color} onChange={(color) => set({ color })} />
        <ColorInput label={look.box ? "Warna kotak" : "Outline"} value={look.boxColor} onChange={(boxColor) => set({ boxColor })} />
      </div>
      <Slider label="Posisi vertikal" value={look.y} min={0.03} max={0.97} onChange={(y) => set({ y })} format={pct} />
      <Toggle checked={look.box} onChange={(box) => set({ box })} label={<span className="text-xs">Latar kotak</span>} />
    </>
  );
}

export function DesignEditor({
  wid,
  design,
  onChange,
  srcAspect = 16 / 9,
  canvasAspect = 9 / 16,
  hookPlaceholder,
  titlePlaceholder,
  only,
  preset = false,
}: {
  wid: string;
  design: ClipDesign;
  onChange: (d: ClipDesign) => void;
  srcAspect?: number;
  canvasAspect?: number;
  hookPlaceholder?: string;
  titlePlaceholder?: string;
  only?: Array<"layout" | "text" | "brand" | "opening">;
  /** Editing a style preset: the per-clip hook text and voice-over text are not part of it, so they are hidden. */
  preset?: boolean;
}) {
  const set = (patch: Partial<ClipDesign>) => onChange(patchDesign(design, patch));
  const { background: bg, video: v, captions: c, headline: h, watermark: w, opening: o, edit: cut } = design;
  const reframing = v.reframe === "face";
  const { data: billing } = useBilling(wid);
  const show = (s: "layout" | "text" | "brand" | "opening") => !only || only.includes(s);

  return (
    <div>
      {show("layout") && (
        <>
          <Section title="Tata letak video">
            <div className="grid grid-cols-2 gap-1.5">
              {LAYOUT_TEMPLATES.map((t) => (
                <button
                  key={t.id}
                  onClick={() => set(t.patch(design, srcAspect, canvasAspect))}
                  className="rounded-lg border border-line bg-panel-2 px-2 py-2 text-left text-[11px] font-medium hover:border-fg/30"
                >
                  {t.label}
                </button>
              ))}
            </div>
            <Toggle
              checked={reframing}
              onChange={(on) =>
                set({
                  video: on
                    ? { scale: 1, x: 0.5, y: 0.5, crop: fillCrop(srcAspect, canvasAspect), reframe: "face" }
                    : { ...v, reframe: "off" },
                })
              }
              label={<span className="text-xs">Auto-reframe: ikuti pembicara</span>}
              desc="Video memenuhi layar dan crop berpindah ke wajah yang sedang bicara. Preview ikut bergerak setelah analisis wajah selesai (beberapa detik)."
            />
            <Slider label="Ukuran video" value={v.scale} min={0.2} max={3} onChange={(scale) => set({ video: { ...v, scale } })} format={pct} />
            <div className="grid grid-cols-2 gap-3">
              <Slider label="Posisi X" value={v.x} min={-0.2} max={1.2} onChange={(x) => set({ video: { ...v, x } })} format={pct} />
              <Slider label="Posisi Y" value={v.y} min={-0.2} max={1.2} onChange={(y) => set({ video: { ...v, y } })} format={pct} />
            </div>
            <p className="pt-1 text-[11px] font-medium uppercase tracking-wider text-muted">Crop sumber</p>
            <div className="grid grid-cols-2 gap-3">
              <Slider label="Lebar" value={v.crop.w} min={0.1} max={1} onChange={(cw) => set({ video: { ...v, crop: { ...v.crop, w: cw, x: Math.min(v.crop.x, 1 - cw) } } })} format={pct} />
              <Slider label="Tinggi" value={v.crop.h} min={0.1} max={1} onChange={(ch) => set({ video: { ...v, crop: { ...v.crop, h: ch, y: Math.min(v.crop.y, 1 - ch) } } })} format={pct} />
              {!reframing && (
                <Slider label="Geser X" value={v.crop.x} min={0} max={Math.max(0, 1 - v.crop.w)} onChange={(cx) => set({ video: { ...v, crop: { ...v.crop, x: cx } } })} format={pct} />
              )}
              <Slider label="Geser Y" value={v.crop.y} min={0} max={Math.max(0, 1 - v.crop.h)} onChange={(cy) => set({ video: { ...v, crop: { ...v.crop, y: cy } } })} format={pct} />
            </div>
          </Section>
          <Section title="Potong otomatis">
            <Toggle
              checked={cut.removeSilence}
              onChange={(removeSilence) => set({ edit: { ...cut, removeSilence } })}
              label={<span className="text-xs">Hapus jeda diam</span>}
              desc="Jeda lebih dari ±0,7 detik dipotong, tetap menyisakan napas singkat agar tidak terdengar terpotong."
            />
            <Toggle
              checked={cut.removeFillers}
              onChange={(removeFillers) => set({ edit: { ...cut, removeFillers } })}
              label={<span className="text-xs">Hapus kata pengisi</span>}
              desc={`Suara ragu seperti "eh", "emm", "uh", "hmm" dipotong; kata bermakna ("jadi", "ya") tidak disentuh.${billing?.enabled ? " Render +1 kredit per menit clip (transkrip ulang per kata)." : ""}`}
            />
            <p className="text-[11px] text-muted">Dipotong saat render; durasi clip jadi lebih pendek dari rentang yang dipilih.</p>
          </Section>
          <Section title="Background">
            <Segmented
              value={bg.type}
              onChange={(type) => set({ background: { ...bg, type } })}
              options={[
                { value: "blur", label: "Blur video" },
                { value: "color", label: "Warna" },
                { value: "image", label: "Gambar" },
              ]}
            />
            {bg.type === "color" && <ColorInput label="Warna" value={bg.color} onChange={(color) => set({ background: { ...bg, color } })} />}
            {bg.type === "image" && <AssetPicker wid={wid} kind="image" value={bg.assetId} onChange={(assetId) => set({ background: { ...bg, assetId } })} />}
            {bg.type !== "color" && <Slider label="Blur" value={bg.blur} min={0} max={60} step={1} onChange={(blur) => set({ background: { ...bg, blur } })} format={(n) => String(n)} />}
            <Slider label="Gelapkan" value={bg.dim} min={0} max={0.9} onChange={(dim) => set({ background: { ...bg, dim } })} format={pct} />
          </Section>
        </>
      )}

      {show("text") && (
        <>
          <Section title="Caption otomatis" right={<Toggle checked={c.enabled} onChange={(enabled) => set({ captions: { ...c, enabled } })} />}>
            {c.enabled ? (
              <>
                <div className="grid grid-cols-2 gap-1.5">
                  {CAPTION_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => set({ captions: { ...c, ...p.patch, preset: p.id } })}
                      className={cn("flex h-12 items-center justify-center rounded-lg border bg-neutral-800 px-2 text-center", c.preset === p.id ? "border-accent ring-2 ring-accent/30" : "border-line")}
                    >
                      <span
                        style={{
                          fontFamily: p.patch.font,
                          fontWeight: 800,
                          fontSize: 13,
                          color: p.patch.color,
                          background: p.patch.box ? p.patch.boxColor : undefined,
                          padding: p.patch.box ? "1px 5px" : undefined,
                          WebkitTextStroke: p.patch.outline ? `${Math.min(3, p.patch.outline / 2)}px ${p.patch.outlineColor}` : undefined,
                          paintOrder: "stroke fill",
                          textTransform: p.patch.uppercase ? "uppercase" : "none",
                        }}
                      >
                        {p.label.split(" ")[0]} <span style={{ color: p.patch.highlight ? p.patch.highlightColor : p.patch.color }}>{p.patch.uppercase ? "WOW" : "wow"}</span>
                      </span>
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Font">
                    <Select value={c.font} onChange={(font: FontName) => set({ captions: { ...c, font } })} options={fontOptions} />
                  </Field>
                  <Field label="Kata / baris">
                    <Input className="h-8 text-xs" type="number" min={1} max={12} value={c.wordsPerChunk} onChange={(e) => set({ captions: { ...c, wordsPerChunk: Number(e.target.value) || 3 } })} />
                  </Field>
                </div>
                <Slider label="Ukuran" value={c.size} min={24} max={140} step={1} onChange={(size) => set({ captions: { ...c, size } })} format={(n) => `${n}px`} />
                <Slider label="Posisi vertikal" value={c.y} min={0.05} max={0.95} onChange={(y) => set({ captions: { ...c, y } })} format={pct} />
                <div className="grid grid-cols-2 gap-3">
                  <ColorInput label="Warna teks" value={c.color} onChange={(color) => set({ captions: { ...c, color } })} />
                  <ColorInput label="Highlight kata" value={c.highlightColor} onChange={(highlightColor) => set({ captions: { ...c, highlightColor } })} />
                  {c.box ? (
                    <ColorInput label="Warna kotak" value={c.boxColor} onChange={(boxColor) => set({ captions: { ...c, boxColor } })} />
                  ) : (
                    <ColorInput label="Outline" value={c.outlineColor} onChange={(outlineColor) => set({ captions: { ...c, outlineColor } })} />
                  )}
                  {!c.box && <Slider label="Tebal outline" value={c.outline} min={0} max={14} step={1} onChange={(outline) => set({ captions: { ...c, outline } })} format={(n) => `${n}`} />}
                </div>
                <div className="space-y-2.5 pt-1">
                  <Toggle checked={c.highlight} onChange={(highlight) => set({ captions: { ...c, highlight } })} label={<span className="text-xs">Highlight kata aktif</span>} />
                  <Toggle checked={c.box} onChange={(box) => set({ captions: { ...c, box } })} label={<span className="text-xs">Latar kotak</span>} />
                  <Toggle checked={c.uppercase} onChange={(uppercase) => set({ captions: { ...c, uppercase } })} label={<span className="text-xs">HURUF BESAR</span>} />
                </div>
              </>
            ) : (
              <p className="text-xs text-muted">Video dirender tanpa caption.</p>
            )}
          </Section>
          <Section title="Judul di layar" defaultOpen={h.enabled} right={<Toggle checked={h.enabled} onChange={(enabled) => set({ headline: { ...h, enabled } })} />}>
            {h.enabled && (
              <>
                <Field label="Teks" hint="kosong = judul clip">
                  <Input className="h-8 text-xs" value={h.text} placeholder={titlePlaceholder} onChange={(e) => set({ headline: { ...h, text: e.target.value } })} />
                </Field>
                <TextLookFields look={h} onChange={(look) => set({ headline: { ...h, ...look } })} />
              </>
            )}
          </Section>
        </>
      )}

      {show("brand") && (
        <Section title="Watermark" right={<Toggle checked={w.enabled} onChange={(enabled) => set({ watermark: { ...w, enabled } })} />}>
          {w.enabled ? (
            <>
              <Segmented value={w.type} onChange={(type) => set({ watermark: { ...w, type } })} options={[{ value: "text", label: "Teks" }, { value: "image", label: "Gambar / logo" }]} />
              {w.type === "text" ? (
                <>
                  <Field label="Teks">
                    <Input className="h-8 text-xs" value={w.text} onChange={(e) => set({ watermark: { ...w, text: e.target.value } })} />
                  </Field>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Font">
                      <Select value={w.font} onChange={(font: FontName) => set({ watermark: { ...w, font } })} options={fontOptions} />
                    </Field>
                    <ColorInput label="Warna" value={w.color} onChange={(color) => set({ watermark: { ...w, color } })} />
                  </div>
                  <Slider label="Ukuran" value={w.size} min={12} max={120} step={1} onChange={(size) => set({ watermark: { ...w, size } })} format={(n) => `${n}px`} />
                </>
              ) : (
                <>
                  <AssetPicker wid={wid} kind="image" value={w.assetId} onChange={(assetId) => set({ watermark: { ...w, assetId } })} />
                  <Slider label="Ukuran" value={w.scale} min={0.03} max={0.8} onChange={(scale) => set({ watermark: { ...w, scale } })} format={pct} />
                </>
              )}
              <Slider label="Opacity" value={w.opacity} min={0} max={1} onChange={(opacity) => set({ watermark: { ...w, opacity } })} format={pct} />
              <div className="grid grid-cols-3 gap-1">
                {[
                  [0.12, 0.06, "↖"], [0.5, 0.06, "↑"], [0.88, 0.06, "↗"],
                  [0.12, 0.5, "←"], [0.5, 0.5, "•"], [0.88, 0.5, "→"],
                  [0.12, 0.94, "↙"], [0.5, 0.94, "↓"], [0.88, 0.94, "↘"],
                ].map(([x, y, l]) => (
                  <button
                    key={String(l)}
                    onClick={() => set({ watermark: { ...w, x: x as number, y: y as number } })}
                    className={cn("h-7 rounded-md border text-xs", Math.abs(w.x - (x as number)) < 0.02 && Math.abs(w.y - (y as number)) < 0.02 ? "border-accent text-accent" : "border-line text-muted hover:text-fg")}
                  >
                    {l}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Slider label="X" value={w.x} min={0} max={1} onChange={(x) => set({ watermark: { ...w, x } })} format={pct} />
                <Slider label="Y" value={w.y} min={0} max={1} onChange={(y) => set({ watermark: { ...w, y } })} format={pct} />
              </div>
            </>
          ) : (
            <p className="text-xs text-muted">Tambahkan logo atau @username agar clip tidak dicuri.</p>
          )}
        </Section>
      )}

      {show("opening") && (
        <Section title="Opening / pembuka" right={<Toggle checked={o.enabled} onChange={(enabled) => set({ opening: { ...o, enabled } })} />}>
          {o.enabled ? (
            <>
              <div className="space-y-1.5">
                {OPENING_TEMPLATES.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => set({ opening: { ...o, template: t.id } })}
                    className={cn("w-full rounded-lg border px-3 py-2 text-left", o.template === t.id ? "border-accent bg-accent-soft" : "border-line hover:border-fg/30")}
                  >
                    <span className="block text-xs font-semibold">{t.label}</span>
                    <span className="block text-[11px] text-muted">{t.desc}</span>
                  </button>
                ))}
              </div>
              {o.template === "intro-video" ? (
                <AssetPicker wid={wid} kind="video" value={o.videoAssetId} onChange={(videoAssetId) => set({ opening: { ...o, videoAssetId } })} />
              ) : (
                <>
                  {!preset && (
                    <Field label="Teks hook" hint={hookPlaceholder ? "kosong = saran AI" : undefined}>
                      <Textarea rows={2} className="text-xs" value={o.text} placeholder={hookPlaceholder ?? "mis. Kamu nggak akan percaya ini…"} onChange={(e) => set({ opening: { ...o, text: e.target.value } })} />
                    </Field>
                  )}
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Font">
                      <Select value={o.font} onChange={(font: FontName) => set({ opening: { ...o, font } })} options={fontOptions} />
                    </Field>
                    <Slider label="Durasi" value={o.duration} min={0.5} max={6} step={0.1} onChange={(duration) => set({ opening: { ...o, duration } })} format={(n) => `${n.toFixed(1)}s`} />
                    <ColorInput label="Warna teks" value={o.color} onChange={(color) => set({ opening: { ...o, color } })} />
                    <ColorInput label={o.box ? "Warna kotak" : "Outline"} value={o.bgColor} onChange={(bgColor) => set({ opening: { ...o, bgColor } })} />
                  </div>
                  <Slider label="Ukuran" value={o.size} min={30} max={200} step={1} onChange={(size) => set({ opening: { ...o, size } })} format={(n) => `${n}px`} />
                  <Slider label="Posisi vertikal" value={o.y} min={0.05} max={0.95} onChange={(y) => set({ opening: { ...o, y } })} format={pct} />
                  <div className="flex flex-wrap gap-x-4 gap-y-2">
                    <Toggle checked={o.box} onChange={(box) => set({ opening: { ...o, box } })} label={<span className="text-xs">Latar kotak</span>} />
                    <Toggle checked={o.uppercase} onChange={(uppercase) => set({ opening: { ...o, uppercase } })} label={<span className="text-xs">HURUF BESAR</span>} />
                  </div>
                  {o.box && (
                    <Field label="Bingkai">
                      <div className="grid grid-cols-4 gap-1.5">
                        {OPENING_FRAMES.map((frame) => (
                          <button
                            key={frame}
                            onClick={() => set({ opening: { ...o, frame } })}
                            className={cn("flex flex-col items-center gap-2 rounded-lg border px-1 pb-1.5 pt-3.5 text-[10px]", o.frame === frame ? "border-accent bg-accent-soft text-accent" : "border-line text-muted hover:text-fg")}
                          >
                            <OpeningText o={{ ...o, frame, template: "hook-overlay", size: FRAME_SAMPLE_SIZE }} k={FRAME_SAMPLE_SCALE}>
                              Aa
                            </OpeningText>
                            {OPENING_FRAME_LABELS[frame]}
                          </button>
                        ))}
                      </div>
                    </Field>
                  )}
                  {o.box && (
                    <div className="grid grid-cols-2 gap-3">
                      <Slider label="Kepekatan kotak" value={o.boxOpacity} min={0.1} max={1} onChange={(boxOpacity) => set({ opening: { ...o, boxOpacity } })} format={pct} />
                      {ROUNDED_FRAMES.has(o.frame) && (
                        <Slider label="Sudut kotak" value={o.boxRadius} min={0} max={80} step={1} onChange={(boxRadius) => set({ opening: { ...o, boxRadius } })} format={(n) => `${n}px`} />
                      )}
                    </div>
                  )}
                  <Field label="Animasi masuk">
                    <Segmented value={o.animation} onChange={(animation) => set({ opening: { ...o, animation } })} options={OPENING_ANIMATIONS.map((a) => ({ value: a.id, label: a.label }))} />
                  </Field>

                  <p className="pt-1 text-[11px] font-medium uppercase tracking-wider text-muted">Efek suara</p>
                  <div className="grid grid-cols-3 gap-1.5">
                    {SOUNDS.map((s) => (
                      <button
                        key={s.id}
                        onClick={() => {
                          set({ opening: { ...o, sound: s.id } });
                          if (s.id !== "asset") playSfx(s.id, o.volume);
                        }}
                        title={s.mood}
                        className={cn("rounded-lg border px-1.5 py-1.5 text-[11px]", o.sound === s.id ? "border-accent bg-accent-soft text-accent" : "border-line text-muted hover:text-fg")}
                      >
                        {s.label}
                        <span className="block text-[9px] opacity-70">{s.mood}</span>
                      </button>
                    ))}
                  </div>
                  {o.sound === "asset" && <AssetPicker wid={wid} kind="audio" value={o.soundAssetId} onChange={(soundAssetId) => set({ opening: { ...o, soundAssetId } })} />}
                  {o.sound !== "none" && <Slider label="Volume efek" value={o.volume} min={0} max={2} onChange={(volume) => set({ opening: { ...o, volume } })} format={pct} />}
                </>
              )}

              <div className="rounded-xl border border-line bg-panel-2 p-3">
                <Toggle
                  checked={o.voice.enabled}
                  onChange={(enabled) => set({ opening: { ...o, voice: { ...o.voice, enabled } } })}
                  label={<span className="text-xs">Voice-over pembuka</span>}
                  desc="Hook dibacakan suara (text-to-speech)"
                />
                {o.voice.enabled && (
                  <div className="mt-3 space-y-3">
                    {!preset && (
                      <Field label="Teks yang dibacakan" hint="kosong = teks hook">
                        <Textarea rows={2} className="text-xs" value={o.voice.text} onChange={(e) => set({ opening: { ...o, voice: { ...o.voice, text: e.target.value } } })} />
                      </Field>
                    )}
                    <VoiceChoice
                      provider={o.voice.provider}
                      gender={o.voice.gender}
                      lang={o.voice.lang}
                      onProvider={(provider) => set({ opening: { ...o, voice: { ...o.voice, provider } } })}
                      onGender={(gender) => set({ opening: { ...o, voice: { ...o.voice, gender } } })}
                      onLang={(lang) => set({ opening: { ...o, voice: { ...o.voice, lang } } })}
                    />
                    <div className="grid grid-cols-2 gap-3">
                      <Slider label="Volume suara" value={o.voice.volume} min={0} max={2} onChange={(volume) => set({ opening: { ...o, voice: { ...o.voice, volume } } })} format={pct} />
                      <Slider label="Audio asli saat bicara" value={o.voice.duck} min={0} max={1} onChange={(duck) => set({ opening: { ...o, voice: { ...o.voice, duck } } })} format={pct} />
                    </div>
                    <VoicePreviewButton
                      className="w-full"
                      volume={o.voice.volume}
                      request={() => {
                        const text = openingVoiceText(o, hookPlaceholder || titlePlaceholder || "");
                        if (!text) {
                          toast.error("Isi teks hook terlebih dahulu");
                          return null;
                        }
                        return { text, provider: o.voice.provider, lang: o.voice.lang, gender: o.voice.gender, style: "plain" };
                      }}
                    />
                  </div>
                )}
              </div>
            </>
          ) : (
            <p className="text-xs text-muted">Tambahkan hook teks, efek suara, dan voice-over di 1–3 detik pertama untuk menahan penonton.</p>
          )}
        </Section>
      )}
    </div>
  );
}

export function AssetLibrary({ wid }: { wid: string }) {
  const { data, mutate } = useAssets(wid);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold">Aset brand</p>
        <Button size="sm" variant="outline" loading={busy} icon={<Plus className="size-3.5" />} onClick={() => input.current?.click()}>
          Upload
        </Button>
        <input
          ref={input}
          type="file"
          hidden
          accept="image/*,audio/*,video/*"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            setBusy(true);
            const form = new FormData();
            form.append("file", f);
            await uploadWithProgress(`${uploadOrigin}/api/workspaces/${wid}/assets`, form, () => {}).catch(toast.error);
            setBusy(false);
            e.target.value = "";
            mutate();
          }}
        />
      </div>
      <p className="text-xs text-muted">Logo/watermark (PNG transparan), gambar background, suara pembuka, dan video intro.</p>
      <div className="grid grid-cols-3 gap-2">
        {data?.assets.map((a) => (
          <div key={a.id} className="group relative overflow-hidden rounded-xl border border-line bg-panel-2">
            <div className="flex aspect-square items-center justify-center bg-panel-3">
              {a.kind === "image" ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={`/api/assets/${a.id}/file`} alt="" className="h-full w-full object-contain" />
              ) : a.kind === "audio" ? (
                <Music className="size-6 text-muted" />
              ) : (
                <Video className="size-6 text-muted" />
              )}
            </div>
            <p className="truncate px-2 py-1.5 text-[11px]">{a.name}</p>
            <button
              onClick={async () => {
                if (!confirm(`Hapus ${a.name}?`)) return;
                await api(`/api/assets/${a.id}`, { method: "DELETE" }).catch(toast.error);
                mutate();
              }}
              className="absolute right-1.5 top-1.5 hidden size-7 items-center justify-center rounded-lg bg-black/60 text-white group-hover:flex"
            >
              <Trash2 className="size-3.5" />
            </button>
          </div>
        ))}
        {!data?.assets.length && (
          <div className="col-span-3 flex flex-col items-center gap-2 rounded-xl border border-dashed border-line py-8 text-xs text-muted">
            <ImageIcon className="size-5" /> Belum ada aset
          </div>
        )}
      </div>
    </div>
  );
}
