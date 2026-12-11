"use client";

import { useParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import useSWR from "swr";
import { CheckCircle2, ExternalLink, XCircle } from "lucide-react";
import { api, fetcher, PLATFORM_NAME, type ChannelReview } from "@/lib/api";
import { dur, fmtDateTime } from "@/lib/time";
import { PlatformIcon } from "@/components/icons";
import { Button, Logo, Spinner, toast } from "@/components/ui";

/**
 * Review page behind the link in the "clip baru untuk direview" email. No login: the secret token in the URL is the
 * access, and it dies once a decision is made (or after 7 days), so the page then shows only the closing state.
 */
export default function ReviewPage() {
  const { token } = useParams<{ token: string }>();
  const { data, error } = useSWR<ChannelReview>(`/api/review/${encodeURIComponent(token)}`, fetcher, { revalidateOnFocus: false, shouldRetryOnError: false });
  const [decided, setDecided] = useState<boolean | null>(null);
  const [sending, setSending] = useState<boolean | null>(null);

  const decide = async (publish: boolean) => {
    setSending(publish);
    try {
      await api(`/api/review/${encodeURIComponent(token)}`, { method: "POST", json: { publish } });
      setDecided(publish);
    } catch (e) {
      toast.error(e);
    } finally {
      setSending(null);
    }
  };

  return (
    <div className="min-h-screen bg-bg">
      <header className="flex h-14 items-center border-b border-line bg-panel px-6">
        <Logo />
      </header>
      {decided !== null ? (
        <Closed
          icon={decided ? <CheckCircle2 className="size-10 text-ok" /> : <XCircle className="size-10 text-muted" />}
          title={decided ? "Clip dikirim untuk dipublish" : "Clip tidak dipublish"}
          desc={
            decided
              ? data?.timing === "queue"
                ? "Clip masuk slot jadwal posting tiap akun. Lihat statusnya di menu Jadwal Posting."
                : "Clip sedang diupload ke akun tujuan."
              : "Clip tetap tersimpan di project, kamu masih bisa mempostingnya dari editor."
          }
        />
      ) : error ? (
        <Closed icon={<XCircle className="size-10 text-muted" />} title="Link tidak berlaku" desc={(error as Error).message} />
      ) : !data ? (
        <div className="flex justify-center py-24">
          <Spinner />
        </div>
      ) : (
        <main className="mx-auto max-w-5xl space-y-6 p-6 pb-32">
          <div>
            <p className="text-xs text-muted">Video baru dari {data.channel}</p>
            <h1 className="mt-1 text-xl font-semibold">{data.video.title}</h1>
            <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
              <a href={data.video.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-fg">
                Video asli <ExternalLink className="size-3" />
              </a>
              <span>Link berlaku sampai {fmtDateTime(data.expiresAt)}</span>
            </p>
          </div>
          <div className="rounded-2xl border border-line bg-panel p-4 text-sm">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">Akan dipublish ke</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {data.targets.map((t) => (
                <span key={`${t.platform}-${t.displayName}`} className="inline-flex items-center gap-1.5 rounded-full bg-panel-2 px-3 py-1 text-xs">
                  <PlatformIcon p={t.platform} /> {t.displayName} <span className="text-muted">{PLATFORM_NAME[t.platform]}</span>
                </span>
              ))}
            </div>
            <p className="mt-2 text-xs text-muted">
              {data.timing === "queue" ? "Lewat slot jadwal posting tiap akun (akun tanpa jadwal: langsung)." : "Langsung setelah kamu menekan Publish."}
            </p>
          </div>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {data.clips.map((c, i) => (
              <article key={c.id} className="overflow-hidden rounded-2xl border border-line bg-panel">
                <video
                  src={`/api/review/${encodeURIComponent(token)}/clips/${c.id}/video`}
                  poster={`/api/review/${encodeURIComponent(token)}/clips/${c.id}/thumb`}
                  controls
                  playsInline
                  preload="metadata"
                  className="aspect-[9/16] w-full bg-black object-contain"
                />
                <div className="space-y-2 p-4 text-sm">
                  <p className="text-[11px] text-muted">
                    Clip {i + 1} · {dur(c.durationSec)}
                  </p>
                  <h2 className="font-semibold leading-snug">{c.title}</h2>
                  {c.hook && (
                    <p className="text-xs">
                      <span className="text-muted">Hook: </span>
                      {c.hook}
                    </p>
                  )}
                  <div className="rounded-lg bg-panel-2 p-3 text-xs leading-relaxed">
                    <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted">Caption posting</p>
                    <p className="whitespace-pre-line">{c.description || "(kosong)"}</p>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </main>
      )}
      {data && decided === null && !error && (
        <div className="fixed inset-x-0 bottom-0 border-t border-line bg-panel/95 backdrop-blur">
          <div className="mx-auto flex max-w-5xl items-center gap-3 px-6 py-4">
            <p className="flex-1 text-sm text-muted">Publish {data.clips.length} clip ini?</p>
            <Button variant="outline" className="min-w-28" loading={sending === false} disabled={sending !== null} onClick={() => decide(false)}>
              Tidak
            </Button>
            <Button variant="primary" className="min-w-28" loading={sending === true} disabled={sending !== null} onClick={() => decide(true)}>
              Publish
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function Closed({ icon, title, desc }: { icon: ReactNode; title: string; desc: string }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-24 text-center">
      {icon}
      <h1 className="text-lg font-semibold">{title}</h1>
      <p className="text-sm text-muted">{desc}</p>
    </div>
  );
}
