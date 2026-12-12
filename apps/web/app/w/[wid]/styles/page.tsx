"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import useSWR from "swr";
import { Check, Plus, Star, Trash2 } from "lucide-react";
import { api, fetcher, type DesignPreset, type WorkspaceDetail } from "@/lib/api";
import { outlinedText, type ClipDesign } from "@/lib/design";
import { OpeningText, openingWrapWidth } from "@/components/OpeningText";
import { usePresets } from "@/lib/presets";
import { Shell } from "@/components/Shell";
import { AssetLibrary, DesignEditor } from "@/components/DesignEditor";
import { Badge, Button, cn, Input, Spinner, toast } from "@/components/ui";

/** Style presets of the workspace: pick one, edit it, make it the default for new clips. Plus the workspace's assets. */
export default function StylesPage() {
  const { wid } = useParams<{ wid: string }>();
  const { data: ws, mutate: mutateWs } = useSWR<WorkspaceDetail>(`/api/workspaces/${wid}`, fetcher);
  const { presets, mutate } = usePresets(wid);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** Unsaved edits of the selected preset. */
  const [draft, setDraft] = useState<{ name: string; design: ClipDesign } | null>(null);
  const [saving, setSaving] = useState(false);
  const selected = presets?.find((p) => p.id === selectedId) ?? null;
  const defaultId = ws?.workspace.defaultPresetId ?? null;

  // Open the default preset (else the first) once the list is in, and again when the selected one is gone.
  useEffect(() => {
    if (presets && !selected) setSelectedId((defaultId && presets.some((p) => p.id === defaultId) ? defaultId : presets[0]?.id) ?? null);
  }, [presets, selected, defaultId]);

  const open = (p: DesignPreset) => {
    if (p.id === selectedId) return;
    if (draft && !confirm("Buang perubahan yang belum disimpan?")) return;
    setDraft(null);
    setSelectedId(p.id);
  };
  const create = async () => {
    if (draft && !confirm("Buang perubahan yang belum disimpan?")) return;
    try {
      const { preset } = await api<{ preset: DesignPreset }>(`/api/workspaces/${wid}/presets`, {
        method: "POST",
        json: { name: `Preset ${(presets?.length ?? 0) + 1}`, design: selected?.design },
      });
      await mutate();
      setDraft(null);
      setSelectedId(preset.id);
    } catch (e) {
      toast.error(e);
    }
  };
  const save = async () => {
    if (!selected || !draft) return;
    setSaving(true);
    try {
      await api(`/api/presets/${selected.id}`, { method: "PATCH", json: draft });
      await mutate();
      setDraft(null);
      toast.ok(`Preset "${draft.name}" disimpan`);
    } catch (e) {
      toast.error(e);
    } finally {
      setSaving(false);
    }
  };
  const makeDefault = async (p: DesignPreset) => {
    try {
      await api(`/api/workspaces/${wid}`, { method: "PATCH", json: { defaultPresetId: p.id } });
      await mutateWs();
      toast.ok(`"${p.name}" dipakai untuk semua clip baru`);
    } catch (e) {
      toast.error(e);
    }
  };
  const remove = async (p: DesignPreset) => {
    if (!confirm(`Hapus preset "${p.name}"? Clip yang sudah memakainya tidak berubah.`)) return;
    try {
      await api(`/api/presets/${p.id}`, { method: "DELETE" });
      setDraft(null);
      await Promise.all([mutate(), mutateWs()]);
    } catch (e) {
      toast.error(e);
    }
  };

  const name = draft?.name ?? selected?.name ?? "";
  const design = draft?.design ?? selected?.design ?? null;
  return (
    <Shell
      wid={wid}
      title="Preset Gaya"
      actions={
        <Button variant="primary" disabled={!draft || !name.trim()} loading={saving} onClick={save}>
          Simpan perubahan
        </Button>
      }
    >
      {!presets ? (
        <div className="flex justify-center py-20">
          <Spinner />
        </div>
      ) : (
        <div className="grid gap-6 p-6 xl:grid-cols-[380px_1fr]">
          <div className="space-y-6">
            <div className="overflow-hidden rounded-2xl border border-line bg-panel">
              <div className="flex items-center gap-3 border-b border-line px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">Preset</p>
                  <p className="text-xs text-muted">Gaya clip siap pakai: layout, caption, watermark & opening. Terapkan dari editor di tab mana pun.</p>
                </div>
                <Button size="sm" variant="outline" icon={<Plus className="size-3" />} onClick={create}>
                  Baru
                </Button>
              </div>
              {presets.length === 0 ? (
                <p className="px-4 py-6 text-center text-xs text-muted">Belum ada preset. Buat baru di sini, atau simpan gaya clip dari editor.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {presets.map((p) => (
                    <li key={p.id}>
                      <button
                        onClick={() => open(p)}
                        className={cn("flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm", p.id === selectedId ? "bg-accent-soft" : "hover:bg-panel-2")}
                      >
                        <span className="min-w-0 flex-1 truncate font-medium">{p.id === selectedId ? name || p.name : p.name}</span>
                        {p.id === defaultId && <Badge tone="ok">Default clip baru</Badge>}
                        {p.id === selectedId && draft && <span className="text-[10px] text-warn">belum disimpan</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {selected && design && (
              <div className="overflow-hidden rounded-2xl border border-line bg-panel">
                <div className="space-y-3 border-b border-line px-4 py-3">
                  <Input className="h-8 text-sm font-semibold" value={name} maxLength={60} onChange={(e) => setDraft({ name: e.target.value, design })} placeholder="Nama preset" />
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      icon={selected.id === defaultId ? <Check className="size-3" /> : <Star className="size-3" />}
                      disabled={selected.id === defaultId}
                      onClick={() => makeDefault(selected)}
                    >
                      {selected.id === defaultId ? "Default clip baru" : "Jadikan default clip baru"}
                    </Button>
                    <Button size="sm" variant="danger" className="ml-auto" icon={<Trash2 className="size-3" />} onClick={() => remove(selected)}>
                      Hapus
                    </Button>
                  </div>
                  <p className="text-[11px] text-muted">
                    Teks hook tidak disimpan di preset — tiap clip memakai hook-nya sendiri. Preset default juga menentukan template & efek suara opening untuk saran AI.
                  </p>
                </div>
                <DesignEditor wid={wid} design={design} onChange={(d) => setDraft({ name, design: d })} preset hookPlaceholder="Ini contoh hook pembuka" titlePlaceholder="(judul clip)" />
              </div>
            )}
          </div>
          <div className="space-y-6">
            {design && (
              <div className="flex flex-col items-center gap-3 rounded-2xl border border-line bg-stage p-6">
                <StylePreview d={design} />
                <p className="text-xs text-muted">Pratinjau 1080×1920 (contoh). Di editor kamu bisa menarik elemen langsung di video.</p>
              </div>
            )}
            <div className="rounded-2xl border border-line bg-panel p-5">
              <AssetLibrary wid={wid} />
            </div>
          </div>
        </div>
      )}
    </Shell>
  );
}

function StylePreview({ d }: { d: ClipDesign }) {
  const W = 1080;
  const H = 1920;
  const s = 300 / W;
  const k = 1;
  const vw = W * d.video.scale;
  const vh = (vw * (9 * d.video.crop.h)) / (16 * d.video.crop.w);
  return (
    <div className="relative overflow-hidden rounded-xl shadow-2xl" style={{ width: W * s, height: H * s }}>
      <div className="absolute left-0 top-0 origin-top-left" style={{ width: W, height: H, transform: `scale(${s})`, background: d.background.type === "color" ? d.background.color : "#222" }}>
        {d.background.type === "blur" && <div className="absolute inset-0" style={{ background: "linear-gradient(135deg,#f97316,#7c3aed,#0ea5e9)", filter: `blur(${d.background.blur}px)`, transform: "scale(1.1)" }} />}
        {d.background.type === "image" && d.background.assetId && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/api/assets/${d.background.assetId}/file`} alt="" className="absolute inset-0 h-full w-full object-cover" style={{ filter: `blur(${d.background.blur * 0.5}px)` }} />
        )}
        <div className="absolute inset-0 bg-black" style={{ opacity: d.background.dim }} />
        <div
          className="absolute flex items-center justify-center text-[60px] font-bold text-white/80"
          style={{ left: d.video.x * W - vw / 2, top: d.video.y * H - vh / 2, width: vw, height: vh, background: "linear-gradient(135deg,#fb923c,#e11d48 50%,#7c3aed)" }}
        >
          VIDEO
        </div>
        {d.headline.enabled && (
          <div className="absolute left-1/2 text-center" style={{ top: d.headline.y * H, transform: "translate(-50%,-50%)", width: W - 140 }}>
            <span style={{ fontFamily: d.headline.font, fontWeight: 800, fontSize: d.headline.size, lineHeight: 1.2, padding: d.headline.box ? "10px 18px" : undefined, background: d.headline.box ? d.headline.boxColor : undefined, color: d.headline.color, boxDecorationBreak: "clone", WebkitBoxDecorationBreak: "clone" }}>
              {d.headline.text || "Judul clip kamu di sini"}
            </span>
          </div>
        )}
        {d.captions.enabled && (
          <div className="absolute left-1/2 text-center" style={{ top: d.captions.y * H, transform: "translate(-50%,-50%)", width: W - 140 }}>
            <span style={{ fontFamily: d.captions.font, fontWeight: 800, fontSize: d.captions.size, padding: d.captions.box ? "6px 14px" : undefined, background: d.captions.box ? d.captions.boxColor : undefined, ...(d.captions.box ? { color: d.captions.color } : outlinedText(d.captions.color, d.captions.outline, d.captions.outlineColor, k)) }}>
              {(d.captions.uppercase ? "INI CONTOH " : "ini contoh ")}
              <span style={{ color: d.captions.highlight ? d.captions.highlightColor : undefined }}>{d.captions.uppercase ? "CAPTION" : "caption"}</span>
            </span>
          </div>
        )}
        {d.watermark.enabled && (
          <div className="absolute" style={{ left: d.watermark.x * W, top: d.watermark.y * H, transform: "translate(-50%,-50%)", opacity: d.watermark.opacity }}>
            {d.watermark.type === "image" && d.watermark.assetId ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={`/api/assets/${d.watermark.assetId}/file`} alt="" style={{ width: d.watermark.scale * W }} />
            ) : (
              <span className="whitespace-nowrap" style={{ fontFamily: d.watermark.font, fontWeight: 700, fontSize: d.watermark.size, ...outlinedText(d.watermark.color, 1, "#000", 1) }}>
                {d.watermark.text}
              </span>
            )}
          </div>
        )}
        {d.opening.enabled && d.opening.template !== "intro-video" && (
          <div className="absolute left-1/2 text-center" style={{ top: d.opening.y * H, transform: "translate(-50%,-50%)", width: openingWrapWidth(d.opening, W) }}>
            <OpeningText o={d.opening} k={1}>
              Contoh hook pembuka
            </OpeningText>
          </div>
        )}
      </div>
    </div>
  );
}
