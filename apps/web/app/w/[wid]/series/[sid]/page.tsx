"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import useSWR from "swr";
import { ImagePlus, Pencil, Plus, RotateCw, Settings2, Sparkles, Trash2, UserRound } from "lucide-react";
import { api, fetcher, type Episode, type Narrator, type Series, type SeriesCharacter, type SeriesRules } from "@/lib/api";
import { credits } from "@/lib/credits";
import { ago } from "@/lib/time";
import { AssetPicker } from "@/components/DesignEditor";
import { Crumbs, Shell } from "@/components/Shell";
import { EPISODE_STATUS, NarratorSettings, SeriesFormModal } from "@/components/series";
import { Badge, Button, Empty, Field, IconButton, Input, Modal, Slider, Spinner, Textarea, toast } from "@/components/ui";

type SeriesDetail = { series: Series; characters: SeriesCharacter[]; episodes: Episode[]; rules: SeriesRules };

export default function SeriesPage() {
  const { wid, sid } = useParams<{ wid: string; sid: string }>();
  const router = useRouter();
  const { data, mutate } = useSWR<SeriesDetail>(`/api/series/${sid}`, fetcher, {
    refreshInterval: (d) => (d && (d.characters.some((c) => c.sheetStatus === "generating") || d.episodes.some((e) => e.status === "writing")) ? 3000 : 0),
  });
  const [editing, setEditing] = useState(false);
  const [character, setCharacter] = useState<SeriesCharacter | "new" | null>(null);
  const [newEpisode, setNewEpisode] = useState(false);

  async function remove() {
    if (!data || !confirm(`Hapus serial "${data.series.title}" beserta semua tokoh, episode dan videonya?`)) return;
    try {
      await api(`/api/series/${sid}`, { method: "DELETE" });
      router.push(`/w/${wid}`);
    } catch (err) {
      toast.error(err);
    }
  }

  if (!data) {
    return (
      <Shell wid={wid} title={<Crumbs wid={wid} items={[{ label: "Serial AI" }]} />}>
        <div className="flex justify-center py-20">
          <Spinner />
        </div>
      </Shell>
    );
  }
  const { series, characters, episodes, rules } = data;

  return (
    <Shell
      wid={wid}
      title={<Crumbs wid={wid} items={[{ label: series.title }]} />}
      actions={
        <>
          <Button variant="ghost" icon={<Settings2 className="size-4" />} onClick={() => setEditing(true)}>
            Pengaturan
          </Button>
          <Button variant="danger" icon={<Trash2 className="size-4" />} onClick={remove}>
            Hapus
          </Button>
        </>
      }
    >
      <div className="mx-auto max-w-5xl space-y-8 p-6">
        <div className="text-sm">
          <p>{series.premise}</p>
          <p className="mt-1 text-xs text-muted">
            {series.aspect} · dialog {series.language === "id" ? "Indonesia" : "English"} · gaya: {series.style}
          </p>
        </div>

        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-medium">Tokoh</h2>
            <Button size="sm" icon={<Plus className="size-3.5" />} disabled={characters.length >= rules.maxCharacters} onClick={() => setCharacter("new")}>
              Tambah tokoh
            </Button>
          </div>
          {characters.length === 0 ? (
            <Empty icon={<UserRound className="size-5" />} title="Belum ada tokoh" desc="Tokoh ikonik muncul di setiap episode dengan wujud yang sama." />
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {characters.map((c) => (
                <CharacterCard key={c.id} character={c} sheetCredits={rules.credits.sheet} onEdit={() => setCharacter(c)} onChanged={mutate} />
              ))}
            </div>
          )}
        </section>

        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-medium">Episode</h2>
            <Button size="sm" variant="ai" icon={<Sparkles className="size-3.5" />} onClick={() => setNewEpisode(true)}>
              Episode baru
            </Button>
          </div>
          {episodes.length === 0 ? (
            <Empty icon={<Sparkles className="size-5" />} title="Belum ada episode" desc="Tulis ide cerita, AI menyusun shot-shotnya." />
          ) : (
            <div className="divide-y divide-line rounded-xl border border-line bg-panel">
              {episodes.map((e) => (
                <Link key={e.id} href={`/w/${wid}/series/${sid}/e/${e.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-panel-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{e.title ?? e.idea}</p>
                    <p className="text-xs text-muted">
                      ±{e.targetSec} detik · {ago(e.createdAt)}
                      {e.assembledAt && " · sudah digabung"}
                    </p>
                  </div>
                  <Badge tone={EPISODE_STATUS[e.status].tone}>{EPISODE_STATUS[e.status].label}</Badge>
                </Link>
              ))}
            </div>
          )}
        </section>
      </div>

      {editing && <SeriesFormModal open onClose={() => setEditing(false)} wid={wid} series={series} onSaved={() => mutate()} />}
      {character && (
        <CharacterModal seriesId={sid} character={character === "new" ? null : character} wid={wid} onClose={() => setCharacter(null)} onSaved={() => mutate()} />
      )}
      {newEpisode && (
        <EpisodeModal
          series={series}
          writeCredits={rules.credits.write}
          onClose={() => setNewEpisode(false)}
          onCreated={(e) => router.push(`/w/${wid}/series/${sid}/e/${e.id}`)}
        />
      )}
    </Shell>
  );
}

function CharacterCard({ character: c, sheetCredits, onEdit, onChanged }: { character: SeriesCharacter; sheetCredits: number; onEdit: () => void; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const generating = c.sheetStatus === "generating";
  const failed = c.sheetStatus === "failed";

  async function generate() {
    setBusy(true);
    try {
      await api(`/api/series-characters/${c.id}/sheet`, { method: "POST" });
      onChanged();
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="overflow-hidden rounded-xl border border-line bg-panel">
      <div className="relative aspect-[3/4] bg-panel-3">
        {c.sheetVersion > 0 && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/api/series-characters/${c.id}/sheet?v=${c.sheetVersion}`} alt={c.name} className="h-full w-full object-cover" />
        )}
        {(generating || c.sheetVersion === 0) && (
          <div className="absolute inset-0 flex items-center justify-center">{generating ? <Spinner /> : <UserRound className="size-8 text-muted" />}</div>
        )}
      </div>
      <div className="space-y-2 p-3">
        <div className="flex items-center justify-between gap-1">
          <p className="truncate text-sm font-medium">{c.name}</p>
          <IconButton onClick={onEdit} title="Ubah tokoh">
            <Pencil className="size-3.5" />
          </IconButton>
        </div>
        {c.sheetError && <p className="text-xs text-bad">{c.sheetError}</p>}
        <Button size="xs" variant="ai" className="w-full" loading={busy || generating} icon={failed ? <RotateCw className="size-3" /> : <Sparkles className="size-3" />} onClick={generate}>
          {failed ? "Coba lagi" : c.sheetVersion > 0 ? "Gambar ulang" : "Buat gambar"} · {credits(sheetCredits)}
        </Button>
      </div>
    </div>
  );
}

function CharacterModal({
  seriesId,
  character,
  wid,
  onClose,
  onSaved,
}: {
  seriesId: string;
  character: SeriesCharacter | null;
  wid: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(character?.name ?? "");
  const [description, setDescription] = useState(character?.description ?? "");
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    try {
      await fn();
      onSaved();
      onClose();
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  }

  const save = () =>
    act(() =>
      character
        ? api(`/api/series-characters/${character.id}`, { method: "PATCH", json: { name, description } })
        : api(`/api/series/${seriesId}/characters`, { method: "POST", json: { name, description } }),
    );

  return (
    <Modal open onClose={onClose} title={character ? `Ubah ${character.name}` : "Tokoh baru"}>
      <div className="space-y-4">
        <Field label="Nama">
          <Input value={name} maxLength={40} placeholder="Baby Kungfu" onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Deskripsi wujud" hint="bahasa Inggris, sedetail mungkin">
          <Textarea
            rows={4}
            value={description}
            maxLength={1000}
            placeholder="A chubby one-year-old baby boy with a black topknot, wearing a bright yellow kungfu suit with a black belt and a red headband, tiny black cloth shoes, confident grin."
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
        {character && (
          <div className="space-y-2">
            <Button size="sm" variant="outline" icon={<ImagePlus className="size-3.5" />} onClick={() => setPicking((v) => !v)}>
              Pakai gambar sendiri dari Aset
            </Button>
            {picking && (
              <AssetPicker
                wid={wid}
                kind="image"
                value={null}
                onChange={(assetId) => assetId && act(() => api(`/api/series-characters/${character.id}/sheet`, { method: "PUT", json: { assetId } }))}
              />
            )}
          </div>
        )}
        <div className="flex items-center justify-between gap-2">
          {character ? (
            <Button
              variant="danger"
              icon={<Trash2 className="size-4" />}
              disabled={busy}
              onClick={() => confirm(`Hapus ${character.name}? Tokoh ini juga dilepas dari semua shot.`) && act(() => api(`/api/series-characters/${character.id}`, { method: "DELETE" }))}
            >
              Hapus
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>
              Batal
            </Button>
            <Button variant="primary" loading={busy} disabled={!name.trim() || description.trim().length < 5} onClick={save}>
              Simpan
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function EpisodeModal({ series, writeCredits, onClose, onCreated }: { series: Series; writeCredits: number; onClose: () => void; onCreated: (e: Episode) => void }) {
  const [idea, setIdea] = useState("");
  const [targetSec, setTargetSec] = useState(40);
  const [narrator, setNarrator] = useState<Narrator | null>(null);
  const [busy, setBusy] = useState(false);

  async function create() {
    setBusy(true);
    try {
      const res = await api<{ episode: Episode }>(`/api/series/${series.id}/episodes`, { method: "POST", json: { idea, targetSec, narrator } });
      onCreated(res.episode);
    } catch (err) {
      toast.error(err);
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title="Episode baru">
      <div className="space-y-4">
        <Field label="Ide cerita">
          <Textarea
            rows={4}
            value={idea}
            maxLength={1500}
            placeholder="Seorang ibu dicopet di pasar. Baby Kungfu muncul dari gerobak sayur, mengejar copet, dan menjatuhkannya dengan jurus kocak."
            onChange={(e) => setIdea(e.target.value)}
          />
        </Field>
        <Slider label="Durasi" value={targetSec} min={15} max={90} step={5} onChange={setTargetSec} format={(v) => `${v} detik`} />
        <NarratorSettings value={narrator} language={series.language} onChange={setNarrator} />
        <p className="text-xs text-muted">AI menulis shot-shotnya ({credits(writeCredits)}, gratis dengan API key sendiri). Video tiap shot dibuat terpisah setelahnya.</p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button variant="ai" loading={busy} disabled={idea.trim().length < 5} icon={<Sparkles className="size-4" />} onClick={create}>
            Tulis episode
          </Button>
        </div>
      </div>
    </Modal>
  );
}
