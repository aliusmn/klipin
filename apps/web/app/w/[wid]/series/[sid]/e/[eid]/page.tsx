"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import useSWR from "swr";
import { ArrowDown, ArrowUp, Clapperboard, Combine, Film, Plus, RotateCw, Sparkles, Trash2 } from "lucide-react";
import { api, fetcher, type Episode, type EpisodeShot, type Narrator, type Series, type SeriesCharacter, type SeriesRules, type VideoQuality } from "@/lib/api";
import { credits } from "@/lib/credits";
import { Crumbs, Shell } from "@/components/Shell";
import { DEFAULT_NARRATOR, EPISODE_STATUS, NarratorSettings } from "@/components/series";
import { Badge, Button, cn, Empty, Field, IconButton, Input, Slider, Spinner, Textarea, toast } from "@/components/ui";

type EpisodeDetail = {
  episode: Episode;
  series: Series;
  characters: SeriesCharacter[];
  shots: EpisodeShot[];
  assembleCredits: number;
  rules: SeriesRules;
};

const QUALITY_LABEL: Record<VideoQuality, string> = { draft: "Draft 360p", final: "Final 720p" };

export default function EpisodePage() {
  const { wid, sid, eid } = useParams<{ wid: string; sid: string; eid: string }>();
  const router = useRouter();
  const key = `/api/episodes/${eid}`;
  const { data, mutate } = useSWR<EpisodeDetail>(key, fetcher, {
    refreshInterval: (d) => (d && (d.episode.status === "writing" || d.episode.status === "assembling" || d.shots.some((s) => s.status === "generating")) ? 3000 : 0),
  });
  const [busy, setBusy] = useState<string | null>(null);

  async function act(id: string, fn: () => Promise<unknown>) {
    setBusy(id);
    try {
      await fn();
      await mutate();
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(null);
    }
  }

  if (!data) {
    return (
      <Shell wid={wid} title={<Crumbs wid={wid} items={[{ label: "Episode" }]} />}>
        <div className="flex justify-center py-20">
          <Spinner />
        </div>
      </Shell>
    );
  }

  const { episode, series, characters, shots, rules } = data;
  const editable = episode.status === "draft";
  const totalSec = shots.reduce((n, s) => n + s.durationSec, 0);
  const canAssemble = editable && shots.length > 0 && shots.every((s) => s.quality && s.status !== "generating");
  const status = EPISODE_STATUS[episode.status];

  return (
    <Shell
      wid={wid}
      title={<Crumbs wid={wid} items={[{ label: series.title, href: `/w/${wid}/series/${sid}` }, { label: episode.title ?? "Episode baru" }]} />}
      actions={
        <Button
          variant="danger"
          icon={<Trash2 className="size-4" />}
          loading={busy === "delete"}
          onClick={() =>
            confirm("Hapus episode ini beserta video shot dan video gabungannya?") &&
            act("delete", async () => {
              await api(key, { method: "DELETE" });
              router.push(`/w/${wid}/series/${sid}`);
            })
          }
        >
          Hapus
        </Button>
      }
    >
      <div className="mx-auto max-w-5xl space-y-6 p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <TitleInput episode={episode} onSaved={() => mutate()} />
            <p className="text-sm text-muted">{episode.idea}</p>
          </div>
          <Badge tone={status.tone}>{status.label}</Badge>
        </div>

        {episode.error && <p className="rounded-lg bg-bad/10 px-3 py-2 text-sm text-bad">{episode.error}</p>}

        {episode.status === "writing" ? (
          <div className="flex flex-col items-center gap-3 py-16 text-sm text-muted">
            <Spinner />
            AI sedang menulis shot-shot episode ini…
          </div>
        ) : episode.status === "failed" ? (
          <Empty
            icon={<Sparkles className="size-5" />}
            title="AI gagal menulis episode"
            action={
              <Button variant="ai" icon={<RotateCw className="size-4" />} loading={busy === "write"} onClick={() => act("write", () => api(`${key}/write`, { method: "POST" }))}>
                Tulis ulang · {credits(rules.credits.write)}
              </Button>
            }
          />
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-panel px-4 py-3">
              <p className="text-sm">
                {shots.length} shot · {totalSec} detik
                <span className="text-muted"> · buat video tiap shot (draft dulu untuk cek, lalu final), kemudian gabung.</span>
              </p>
              <div className="flex gap-2">
                {episode.clipId && episode.projectId && (
                  <Link href={`/w/${wid}/p/${episode.projectId}`}>
                    <Button icon={<Film className="size-4" />}>Buka clip</Button>
                  </Link>
                )}
                <Button
                  variant="primary"
                  icon={<Combine className="size-4" />}
                  disabled={!canAssemble}
                  loading={busy === "assemble" || episode.status === "assembling"}
                  onClick={() => act("assemble", () => api(`${key}/assemble`, { method: "POST" }))}
                >
                  {episode.assembledAt ? "Gabung ulang" : "Gabung jadi video"} · {credits(data.assembleCredits)}
                </Button>
              </div>
            </div>

            {editable && (
              <div className="space-y-2">
                <NarratorSettings
                  value={episode.narrator}
                  language={series.language}
                  onChange={(narrator: Narrator | null) => act("narrator", () => api(key, { method: "PATCH", json: { narrator } }))}
                />
                {shots.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                    <p className="text-xs text-muted">
                      {episode.narrator
                        ? `Narasi tiap shot bisa diubah di bawah. Dibacakan saat video digabung${episode.assembledAt ? ", jadi gabung ulang setelah mengubahnya" : ""}.`
                        : "AI menulis narasi dongeng untuk tiap shot dari shot yang sudah ada; video shot tidak perlu dibuat ulang."}
                    </p>
                    <Button
                      size="sm"
                      variant="ai"
                      icon={<Sparkles className="size-3.5" />}
                      loading={busy === "narration"}
                      onClick={() =>
                        (!shots.some((s) => s.narration) || confirm("Ganti narasi semua shot dengan tulisan AI yang baru?")) &&
                        act("narration", async () => {
                          if (!episode.narrator) await api(key, { method: "PATCH", json: { narrator: DEFAULT_NARRATOR } });
                          await api(`${key}/narration`, { method: "POST" });
                        })
                      }
                    >
                      {shots.some((s) => s.narration) ? "Tulis ulang narasi" : "Tulis narasi dengan AI"} · {credits(rules.credits.narration)}
                    </Button>
                  </div>
                )}
              </div>
            )}

            <div className="space-y-3">
              {shots.map((shot, i) => (
                <ShotCard
                  key={`${shot.id}:${shot.updatedAt}`}
                  shot={shot}
                  index={i}
                  last={i === shots.length - 1}
                  series={series}
                  narrated={Boolean(episode.narrator)}
                  characters={characters}
                  rules={rules}
                  editable={editable}
                  onChanged={() => mutate()}
                />
              ))}
              {editable && (
                <Button
                  variant="outline"
                  className="w-full"
                  icon={<Plus className="size-4" />}
                  loading={busy === "add"}
                  onClick={() =>
                    act("add", () =>
                      api(`${key}/shots`, {
                        method: "POST",
                        json: { prompt: "Describe what happens in this shot, the camera and the sound.", characterIds: [], durationSec: rules.shot.minSec + 3, narration: "" },
                      }),
                    )
                  }
                >
                  Tambah shot
                </Button>
              )}
            </div>
          </>
        )}
      </div>
    </Shell>
  );
}

function TitleInput({ episode, onSaved }: { episode: Episode; onSaved: () => void }) {
  const [title, setTitle] = useState(episode.title ?? "");
  const save = async () => {
    if (!title.trim() || title === episode.title) return;
    try {
      await api(`/api/episodes/${episode.id}`, { method: "PATCH", json: { title } });
      onSaved();
    } catch (err) {
      toast.error(err);
    }
  };
  return <Input value={title} maxLength={100} placeholder="Judul episode" className="text-base font-medium" onChange={(e) => setTitle(e.target.value)} onBlur={save} disabled={!episode.title} />;
}

function ShotCard({
  shot,
  index,
  last,
  series,
  narrated,
  characters,
  rules,
  editable,
  onChanged,
}: {
  shot: EpisodeShot;
  index: number;
  last: boolean;
  series: Series;
  /** The episode has a narrator: the shot's narration line is shown and edited. */
  narrated: boolean;
  characters: SeriesCharacter[];
  rules: SeriesRules;
  editable: boolean;
  onChanged: () => void;
}) {
  const [prompt, setPrompt] = useState(shot.prompt);
  const [cast, setCast] = useState(shot.characterIds);
  const [durationSec, setDurationSec] = useState(shot.durationSec);
  const [narration, setNarration] = useState(shot.narration);
  const [busy, setBusy] = useState<string | null>(null);
  const generating = shot.status === "generating";
  const dirty = prompt !== shot.prompt || narration !== shot.narration || durationSec !== shot.durationSec || cast.join() !== shot.characterIds.join();
  const locked = !editable || generating;

  async function act(id: string, fn: () => Promise<unknown>) {
    setBusy(id);
    try {
      await fn();
      onChanged();
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(null);
    }
  }

  const toggle = (id: string) =>
    setCast((c) => (c.includes(id) ? c.filter((x) => x !== id) : c.length < rules.shot.maxCharacters ? [...c, id] : c));

  return (
    <div className="grid gap-4 rounded-xl border border-line bg-panel p-4 md:grid-cols-[1fr_220px]">
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-medium">Shot {index + 1}</p>
          {editable && (
            <div className="flex">
              <IconButton title="Naikkan" disabled={index === 0 || !!busy} onClick={() => act("move", () => api(`/api/episode-shots/${shot.id}/move`, { method: "POST", json: { direction: "up" } }))}>
                <ArrowUp className="size-3.5" />
              </IconButton>
              <IconButton title="Turunkan" disabled={last || !!busy} onClick={() => act("move", () => api(`/api/episode-shots/${shot.id}/move`, { method: "POST", json: { direction: "down" } }))}>
                <ArrowDown className="size-3.5" />
              </IconButton>
              <IconButton
                title="Hapus shot"
                disabled={locked || !!busy}
                onClick={() => confirm(`Hapus shot ${index + 1}?`) && act("delete", () => api(`/api/episode-shots/${shot.id}`, { method: "DELETE" }))}
              >
                <Trash2 className="size-3.5" />
              </IconButton>
            </div>
          )}
        </div>
        <Textarea rows={5} value={prompt} maxLength={2000} disabled={locked} onChange={(e) => setPrompt(e.target.value)} />
        {narrated && (
          <Field label="Narasi" hint={`dibacakan pendongeng · ±${shot.narrationMaxWords} kata muat`}>
            <Textarea rows={2} value={narration} maxLength={500} disabled={locked} placeholder="Kosongkan bila pendongeng diam di shot ini" onChange={(e) => setNarration(e.target.value)} />
          </Field>
        )}
        <div className="flex flex-wrap gap-1.5">
          {characters.map((c) => (
            <button
              key={c.id}
              type="button"
              disabled={locked}
              onClick={() => toggle(c.id)}
              className={cn(
                "rounded-full border px-2.5 py-0.5 text-xs transition disabled:opacity-50",
                cast.includes(c.id) ? "border-accent bg-accent/10 text-fg" : "border-line text-muted hover:text-fg",
              )}
            >
              {c.name}
            </button>
          ))}
          <span className="self-center text-[11px] text-muted">maks {rules.shot.maxCharacters} tokoh per shot</span>
        </div>
        <div className={cn(locked && "pointer-events-none opacity-50")}>
          <Slider label="Durasi" value={durationSec} min={rules.shot.minSec} max={rules.shot.maxSec} step={1} onChange={setDurationSec} format={(v) => `${v} detik`} />
        </div>
        {dirty && (
          <div className="flex justify-end gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setPrompt(shot.prompt);
                setNarration(shot.narration);
                setCast(shot.characterIds);
                setDurationSec(shot.durationSec);
              }}
            >
              Batal
            </Button>
            <Button
              size="sm"
              variant="primary"
              loading={busy === "save"}
              onClick={() => act("save", () => api(`/api/episode-shots/${shot.id}`, { method: "PATCH", json: { prompt, characterIds: cast, durationSec, narration } }))}
            >
              Simpan shot
            </Button>
          </div>
        )}
        {shot.error && <p className="text-xs text-bad">{shot.error}</p>}
      </div>

      <div className="space-y-2">
        <div className={cn("relative overflow-hidden rounded-lg bg-panel-3", series.aspect === "9:16" ? "aspect-[9/16]" : "aspect-video")}>
          {shot.quality && <video src={`/api/episode-shots/${shot.id}/video?v=${shot.videoVersion}`} controls playsInline className="h-full w-full object-contain" />}
          {(generating || !shot.quality) && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-xs text-muted">
              {generating ? (
                <>
                  <Spinner />
                  Membuat video…
                </>
              ) : (
                <Clapperboard className="size-6" />
              )}
            </div>
          )}
        </div>
        {shot.quality && (
          <div className="flex flex-wrap gap-1">
            <Badge>{QUALITY_LABEL[shot.quality]}</Badge>
            {shot.outdated && <Badge tone="warn">Usang</Badge>}
          </div>
        )}
        {editable &&
          (["draft", "final"] as const).map((q) => (
            <Button
              key={q}
              size="sm"
              variant={q === "final" ? "ai" : "outline"}
              className="w-full"
              disabled={generating || dirty || !!busy}
              loading={busy === q}
              icon={<Sparkles className="size-3.5" />}
              onClick={() => act(q, () => api(`/api/episode-shots/${shot.id}/video`, { method: "POST", json: { quality: q } }))}
            >
              {QUALITY_LABEL[q]} · {credits(shot.credits[q])}
            </Button>
          ))}
      </div>
    </div>
  );
}
