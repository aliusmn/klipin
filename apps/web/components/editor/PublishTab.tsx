"use client";

import { useState } from "react";
import useSWR, { mutate as revalidate } from "swr";
import Link from "next/link";
import { AlertTriangle, CalendarClock, Clipboard, Download, ExternalLink, Send, Sparkles, Upload } from "lucide-react";
import { PlatformIcon } from "../icons";
import {
  api,
  fetcher,
  PLATFORM_LABEL,
  PLATFORM_NAME,
  PLATFORMS,
  privacyOptions,
  type Clip,
  type Integrations,
  type Platform,
  type Privacy,
  type ProjectDetail,
  type Schedule,
} from "@/lib/api";
import { useAiCharged } from "@/lib/aiMode";
import { PUBLISH_META_CREDITS } from "@/lib/credits";
import { fmtDateTime } from "@/lib/time";
import { StatsLine } from "../StatsLine";
import { SourceCreditToggle } from "../SourceCreditToggle";
import { Badge, Button, cn, Field, Input, Segmented, Select, Textarea, toast } from "../ui";
import type { PanelProps } from "./Inspector";
import { flushSave, useEditor } from "./store";

/** Same counting as the API's fitYouTubeTags: commas count, tags with spaces count as quoted (+2). */
function youtubeTagChars(tags: string[]) {
  return tags.reduce((n, t, i) => n + t.length + (t.includes(" ") ? 2 : 0) + (i ? 1 : 0), 0);
}

function FieldCount({ label, n, max, hint }: { label: string; n: number; max: number; hint?: string }) {
  return (
    <span className="flex w-full items-center justify-between gap-2">
      <span>{label}</span>
      <span className={cn("tc text-[10px] font-normal", n > max ? "text-bad" : "text-muted")}>
        {hint ? `${hint} · ` : ""}
        {n}/{max}
      </span>
    </span>
  );
}

/** The text a post's description starts with: the clip's caption, then its hashtags (defaultDescription in the API). */
const hashtagLine = (hashtags: string[]) => hashtags.map((h) => `#${h}`).join(" ");
const postText = (clip: Pick<Clip, "caption" | "hashtags">) => [clip.caption ?? "", hashtagLine(clip.hashtags)].filter(Boolean).join("\n\n");

const parseHashtags = (text: string) => text.split(/[\s,]+/).map((h) => h.replace(/^#/, "")).filter(Boolean);

/**
 * Posting a rendered clip: its post text (title, caption, hashtags, saved on the clip), YouTube tags, the accounts and
 * when, plus manual upload and the clip's post history.
 */
export function PublishTab({ data, server, draft, reload }: PanelProps) {
  const wid = data.project.workspaceId;
  const updateDraft = useEditor((s) => s.updateDraft);
  const { data: integ } = useSWR<Integrations>(`/api/workspaces/${wid}/integrations`, fetcher);
  const { data: sched } = useSWR<{ schedules: Schedule[] }>(`/api/workspaces/${wid}/schedules`, fetcher);
  const [selected, setSelected] = useState<string[]>([]);
  const [tags, setTags] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const charged = useAiCharged(wid);
  const [privacy, setPrivacy] = useState<Privacy>("public");
  const [mode, setMode] = useState<"now" | "at" | "queue">("now");
  const [at, setAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [manualPlatform, setManualPlatform] = useState<Platform>("tiktok");
  const [manualUrl, setManualUrl] = useState("");
  const pubs = data.publications.filter((p) => p.clipId === server.id);
  /** Accounts this clip already went to or is waiting to go to (the API refuses those without allowRepost). */
  const postedTo = new Map(pubs.filter((p) => p.socialAccountId && p.status !== "failed").map((p) => [p.socialAccountId!, p.status]));
  const [repostOk, setRepostOk] = useState(false);
  const accounts = integ?.accounts ?? [];
  const rendered = server.status === "rendered" && !server.fileExpiredAt;
  const schedulesFor = (sched?.schedules ?? []).filter((s) => selected.includes(s.socialAccountId) && s.enabled && s.times.length);
  const selectedPlatforms = [...new Set(accounts.filter((a) => selected.includes(a.id)).map((a) => a.platform))];
  const toYouTube = selectedPlatforms.includes("youtube");
  /** TikTok and Instagram have no title field: title + description go out as one caption. */
  const captionPlatforms = selectedPlatforms.filter((p) => p === "tiktok" || p === "instagram");
  const privacyChoices = privacyOptions(selectedPlatforms);
  const effectivePrivacy = privacyChoices.some((o) => o.value === privacy) ? privacy : "public";
  const tagList = tags.split(",").map((t) => t.trim()).filter(Boolean);
  const title = draft.title;
  const desc = postText(draft);
  const youtubeTitle = /#shorts/i.test(title) || title.trim().length >= 90 ? title.trim() : `${title.trim()} #Shorts`;
  /** Added to the description when the post goes out (see postDescription in the API). */
  const credit = server.creditSource ? data.sourceCredit : null;
  const fullDesc = [desc, credit].filter(Boolean).join("\n\n");
  const caption = [title, fullDesc].filter(Boolean).join("\n\n");

  const reposts = accounts.filter((a) => selected.includes(a.id) && postedTo.has(a.id));

  async function suggestMeta() {
    setAiBusy(true);
    try {
      const res = await api<{ meta: { title: string; description: string; hashtags: string[]; tags: string[] }; credits: number }>(
        `/api/clips/${server.id}/publish-suggest`,
        { method: "POST", json: { platforms: selectedPlatforms } },
      );
      updateDraft({ title: res.meta.title, caption: res.meta.description, hashtags: res.meta.hashtags });
      setTags(res.meta.tags.join(", "));
      if (res.credits) revalidate(`/api/workspaces/${wid}/billing`);
      toast.ok(res.credits ? `Saran AI terisi · ${res.credits} kredit` : "Saran AI terisi");
    } catch (e) {
      toast.error(e);
    } finally {
      setAiBusy(false);
    }
  }

  async function publish() {
    setBusy(true);
    try {
      // Read the post text from the store: a field left by clicking here (the hashtags commit on blur) is in it already.
      await flushSave();
      const post = useEditor.getState().draft ?? draft;
      const text = { title: post.title, description: postText(post), tags: tagList };
      if (mode === "queue") {
        if (!schedulesFor.length) throw new Error("Akun terpilih belum punya jadwal posting. Atur di menu Jadwal Posting.");
        await api(`/api/clips/${server.id}/queue`, {
          method: "POST",
          json: { scheduleIds: schedulesFor.map((s) => s.id), ...text, allowRepost: repostOk },
        });
        toast.ok("Clip masuk antrean jadwal");
      } else {
        await api(`/api/clips/${server.id}/publish`, {
          method: "POST",
          json: {
            targets: selected.map((accountId) => ({ accountId, ...text, privacy: effectivePrivacy })),
            scheduledAt: mode === "at" && at ? new Date(at).toISOString() : undefined,
            allowRepost: repostOk,
          },
        });
        toast.ok(mode === "at" ? "Posting dijadwalkan" : "Upload dimulai");
      }
      setSelected([]);
      setRepostOk(false);
      reload();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 p-4">
      {!rendered && <p className="rounded-lg bg-warn/10 px-3 py-2 text-xs text-warn">Render clip terlebih dahulu untuk bisa mempublikasikan.</p>}

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-medium uppercase tracking-wider text-muted">Detail postingan</p>
          <Button
            size="xs"
            variant="ai"
            icon={<Sparkles className="size-3" />}
            loading={aiBusy}
            onClick={suggestMeta}
            title="AI menulis judul, deskripsi, hashtag, dan tag YouTube dari isi clip ini"
          >
            Saran AI{charged ? ` · ${PUBLISH_META_CREDITS} kredit` : ""}
          </Button>
        </div>
        <Field label={<FieldCount label="Judul" n={toYouTube ? youtubeTitle.length : title.length} max={100} hint={toYouTube ? "termasuk #Shorts" : undefined} />}>
          <Input className="h-8 text-xs" value={title} onChange={(e) => updateDraft({ title: e.target.value })} />
        </Field>
        <Field
          label={
            <FieldCount
              label="Caption"
              n={captionPlatforms.length ? caption.length : fullDesc.length}
              max={captionPlatforms.length ? 2200 : 4900}
              hint={captionPlatforms.length ? `caption ${captionPlatforms.map((p) => PLATFORM_NAME[p]).join(" & ")} = judul + caption` : undefined}
            />
          }
        >
          <Textarea rows={4} className="text-xs" value={draft.caption ?? ""} onChange={(e) => updateDraft({ caption: e.target.value })} />
        </Field>
        <Field label="Hashtag" hint="pisahkan dengan spasi · Instagram memakai maks 30">
          <Input
            key={draft.hashtags.join(" ")}
            className="h-8 text-xs"
            defaultValue={hashtagLine(draft.hashtags)}
            placeholder="#lucu #bayi"
            onBlur={(e) => updateDraft({ hashtags: parseHashtags(e.target.value) })}
          />
        </Field>
        <SourceCreditToggle clipId={server.id} enabled={server.creditSource} credit={data.sourceCredit} onChanged={reload} />
        {(toYouTube || tags) && (
          <Field
            label={<FieldCount label="Tag YouTube" n={youtubeTagChars(tagList)} max={500} />}
            hint="Kata kunci pencarian, pisahkan dengan koma. Hanya dikirim ke YouTube."
          >
            <Input className="h-8 text-xs" value={tags} placeholder="tips bisnis, podcast indonesia, …" onChange={(e) => setTags(e.target.value)} />
          </Field>
        )}
      </div>

      <div className="space-y-2">
        <p className="text-[11px] font-medium uppercase tracking-wider text-muted">Auto-upload ke akun</p>
        {accounts.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line p-3 text-xs text-muted">
            Belum ada akun terhubung.{" "}
            <Link className="text-accent underline-offset-2 hover:underline" href={`/w/${wid}/settings`}>
              Hubungkan {PLATFORMS.map((p) => PLATFORM_NAME[p]).join(" / ")}
            </Link>
          </div>
        ) : (
          accounts.map((a) => (
            <label key={a.id} className={cn("flex cursor-pointer items-center gap-2.5 rounded-xl border p-2.5", selected.includes(a.id) ? "border-accent bg-accent-soft" : "border-line hover:border-fg/20")}>
              <input
                type="checkbox"
                className="accent-[var(--accent)]"
                checked={selected.includes(a.id)}
                onChange={(e) => {
                  setSelected(e.target.checked ? [...selected, a.id] : selected.filter((x) => x !== a.id));
                  setRepostOk(false);
                }}
              />
              <PlatformIcon p={a.platform} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium">{a.displayName}</span>
                <span className="block text-[10px] text-muted">{PLATFORM_LABEL[a.platform]}</span>
              </span>
              {postedTo.has(a.id) && (
                <Badge tone={postedTo.get(a.id) === "published" ? "ok" : "accent"}>{postedTo.get(a.id) === "published" ? "Sudah diposting" : "Sudah dijadwalkan"}</Badge>
              )}
            </label>
          ))
        )}
      </div>

      {selected.length > 0 && (
        <>
          <Segmented
            value={mode}
            onChange={setMode}
            options={[
              { value: "now", label: "Sekarang" },
              { value: "at", label: "Pilih waktu" },
              { value: "queue", label: "Slot jadwal" },
            ]}
          />
          {mode === "at" && (
            <Field label="Waktu posting">
              <Input type="datetime-local" className="h-8 text-xs" value={at} onChange={(e) => setAt(e.target.value)} />
            </Field>
          )}
          {mode === "queue" ? (
            <div className="rounded-xl bg-panel-2 p-3 text-xs">
              {schedulesFor.length ? (
                schedulesFor.map((s) => (
                  <p key={s.id}>
                    {accounts.find((a) => a.id === s.socialAccountId)?.displayName}: slot kosong berikutnya dari jam {s.times.join(", ")}
                  </p>
                ))
              ) : (
                <p className="text-muted">
                  Akun terpilih belum punya jadwal.{" "}
                  <Link className="text-accent" href={`/w/${wid}/schedule`}>
                    Atur jadwal posting
                  </Link>
                </p>
              )}
              <p className="mt-1 text-muted">Judul, caption, hashtag & tag dari form di atas; privasi mengikuti pengaturan jadwal.</p>
            </div>
          ) : (
            <Field label="Privasi" hint={selectedPlatforms.includes("instagram") ? "Instagram Reels selalu publik." : undefined}>
              <Select value={effectivePrivacy} onChange={setPrivacy} options={privacyChoices} />
            </Field>
          )}
          {reposts.length > 0 && (
            <div className="space-y-2 rounded-xl border border-warn/40 bg-warn/10 p-3 text-xs text-warn">
              <p className="flex gap-2">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                <span>
                  Clip ini sudah pernah diposting atau dijadwalkan ke <b>{reposts.map((a) => a.displayName).join(", ")}</b>. Mengunggah ulang video yang sama bisa
                  dianggap duplikat oleh platform dan menurunkan jangkauan.
                </span>
              </p>
              <label className="flex cursor-pointer items-center gap-2 text-fg">
                <input type="checkbox" className="accent-[var(--accent)]" checked={repostOk} onChange={(e) => setRepostOk(e.target.checked)} />
                Tetap upload ulang ke akun ini
              </label>
            </div>
          )}
          <Button
            variant="primary"
            className="w-full"
            icon={mode === "now" ? <Send className="size-3.5" /> : <CalendarClock className="size-3.5" />}
            loading={busy}
            disabled={!rendered || (mode === "at" && !at) || (reposts.length > 0 && !repostOk)}
            onClick={publish}
          >
            {mode === "now" ? `Upload ke ${selected.length} akun` : mode === "at" ? "Jadwalkan" : "Masukkan ke antrean"}
          </Button>
        </>
      )}

      <div className="space-y-2 border-t border-line pt-4">
        <p className="text-[11px] font-medium uppercase tracking-wider text-muted">Upload manual</p>
        <div className="flex gap-2">
          <a href={rendered ? `/api/clips/${server.id}/video?download=1` : undefined} className="flex-1">
            <Button size="sm" variant="outline" className="w-full" disabled={!rendered} icon={<Download className="size-3.5" />}>
              Download MP4
            </Button>
          </a>
          <Button
            size="sm"
            variant="outline"
            className="flex-1"
            icon={<Clipboard className="size-3.5" />}
            onClick={() => navigator.clipboard.writeText(caption).then(() => toast.ok("Caption disalin"))}
          >
            Salin caption
          </Button>
        </div>
        <div className="flex gap-1.5">
          <Select
            className="w-28 shrink-0"
            value={manualPlatform}
            onChange={setManualPlatform}
            options={PLATFORMS.map((p) => ({ value: p, label: PLATFORM_NAME[p] }))}
          />
          <Input className="h-8 text-xs" placeholder="Link postingan (opsional)" value={manualUrl} onChange={(e) => setManualUrl(e.target.value)} />
        </div>
        <Button
          size="sm"
          variant="secondary"
          className="w-full"
          icon={<Upload className="size-3.5" />}
          onClick={async () => {
            try {
              await api(`/api/clips/${server.id}/manual-post`, { method: "POST", json: { platform: manualPlatform, url: manualUrl } });
              setManualUrl("");
              reload();
              toast.ok("Ditandai sudah diposting");
            } catch (e) {
              toast.error(e);
            }
          }}
        >
          Tandai sudah diposting manual
        </Button>
      </div>

      {pubs.length > 0 && (
        <div className="space-y-1.5 border-t border-line pt-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-muted">Riwayat</p>
          {pubs.map((p) => (
            <PubRow key={p.id} p={p} reload={reload} />
          ))}
        </div>
      )}
    </div>
  );
}

function PubRow({ p, reload }: { p: ProjectDetail["publications"][number]; reload: () => void }) {
  const tone = p.status === "published" ? "ok" : p.status === "failed" ? "bad" : p.status === "scheduled" ? "accent" : "warn";
  const label: Record<string, string> = { scheduled: "Terjadwal", queued: "Antre", uploading: "Upload", processing: "Proses", published: "Terposting", failed: "Gagal" };
  return (
    <div className="rounded-lg border border-line bg-panel-2 px-2.5 py-2 text-xs">
      <div className="flex items-center gap-2">
        <PlatformIcon p={p.platform} />
        <span className="min-w-0 flex-1 truncate">{p.accountName ?? `${PLATFORM_LABEL[p.platform]} (manual)`}</span>
        <Badge tone={tone}>{label[p.status]}</Badge>
        {p.url && (
          <a href={p.url} target="_blank" rel="noreferrer" className="text-muted hover:text-fg">
            <ExternalLink className="size-3" />
          </a>
        )}
      </div>
      {p.scheduledAt && p.status === "scheduled" && <p className="tc mt-1 text-[10px] text-muted">{fmtDateTime(p.scheduledAt)}</p>}
      {p.stats && <StatsLine stats={p.stats} className="mt-1" />}
      {p.error && p.status === "failed" && <p className="mt-1 line-clamp-2 text-[10px] text-bad">{p.error}</p>}
      {p.warning && p.status === "published" && <p className="mt-1 line-clamp-3 text-[10px] text-warn">{p.warning}</p>}
      {(p.status === "failed" || p.status === "scheduled") && (
        <div className="mt-1.5 flex gap-1">
          {p.status === "failed" && (
            <Button size="xs" variant="outline" onClick={async () => { await api(`/api/publications/${p.id}/retry`, { method: "POST" }).catch(toast.error); reload(); }}>
              Coba lagi
            </Button>
          )}
          <Button size="xs" variant="ghost" onClick={async () => { await api(`/api/publications/${p.id}`, { method: "DELETE" }).catch(toast.error); reload(); }}>
            Batalkan
          </Button>
        </div>
      )}
    </div>
  );
}
