"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import useSWR from "swr";
import { BarChart3, ExternalLink } from "lucide-react";
import { fetcher, PLATFORM_LABEL, PLATFORMS, type Analytics } from "@/lib/api";
import { fmtDateTime } from "@/lib/time";
import { Shell } from "@/components/Shell";
import { PlatformIcon } from "@/components/icons";
import { formatCount, StatsLine } from "@/components/StatsLine";
import { Empty, Segmented, Spinner } from "@/components/ui";

const PERIODS = ["7", "30", "90"] as const;

export default function AnalyticsPage() {
  const { wid } = useParams<{ wid: string }>();
  const [days, setDays] = useState<(typeof PERIODS)[number]>("30");
  const { data } = useSWR<Analytics>(`/api/workspaces/${wid}/analytics?days=${days}`, fetcher);

  return (
    <Shell
      wid={wid}
      title="Statistik postingan"
      actions={<Segmented value={days} onChange={setDays} options={PERIODS.map((d) => ({ value: d, label: `${d} hari` }))} />}
    >
      <div className="mx-auto max-w-5xl space-y-5 p-6">
        {!data ? (
          <div className="flex justify-center py-20">
            <Spinner />
          </div>
        ) : data.total.posts === 0 ? (
          <Empty
            icon={<BarChart3 className="size-5" />}
            title="Belum ada postingan otomatis"
            desc="Statistik diambil dari clip yang diupload lewat akun terhubung (bukan posting manual), diperbarui tiap beberapa jam."
          />
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-5">
              <Tile label="Postingan" value={data.total.posts} />
              <Tile label="Tayangan" value={data.total.views} />
              <Tile label="Suka" value={data.total.likes} />
              <Tile label="Komentar" value={data.total.comments} />
              <Tile label="Dibagikan" value={data.total.shares} />
            </div>

            <section className="rounded-2xl border border-line bg-panel">
              <h2 className="border-b border-line px-5 py-3 text-sm font-semibold">Per platform</h2>
              <div className="divide-y divide-line">
                {PLATFORMS.filter((p) => data.byPlatform[p].posts > 0).map((p) => {
                  const t = data.byPlatform[p];
                  return (
                    <div key={p} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
                      <PlatformIcon p={p} className="size-4" />
                      <span className="min-w-36 flex-1 font-medium">{PLATFORM_LABEL[p]}</span>
                      <span className="text-xs text-muted">{t.posts} postingan</span>
                      <StatsLine stats={t} className="text-xs" />
                      <span className="tc w-28 text-right text-xs text-muted">{formatCount(Math.round(t.views / t.posts))} tayangan/post</span>
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="rounded-2xl border border-line bg-panel">
              <h2 className="border-b border-line px-5 py-3 text-sm font-semibold">Postingan teratas</h2>
              <div className="divide-y divide-line">
                {data.posts.map((p) => (
                  <div key={p.id} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                    <PlatformIcon p={p.platform} />
                    <div className="min-w-0 flex-1">
                      <Link href={`/w/${wid}/p/${p.projectId}`} className="block truncate hover:underline">
                        {p.clipTitle}
                      </Link>
                      <span className="block truncate text-[11px] text-muted">
                        {p.accountName ?? PLATFORM_LABEL[p.platform]}
                        {p.postedAt ? ` · ${fmtDateTime(p.postedAt)}` : ""}
                      </span>
                    </div>
                    {p.stats ? <StatsLine stats={p.stats} className="text-xs" /> : <span className="text-[11px] text-muted">menunggu data</span>}
                    {p.url && (
                      <a href={p.url} target="_blank" rel="noreferrer" className="text-muted hover:text-fg" title="Buka postingan">
                        <ExternalLink className="size-3.5" />
                      </a>
                    )}
                  </div>
                ))}
              </div>
            </section>
            <p className="text-[11px] text-muted">
              Angka diambil dari API resmi tiap platform setiap ±6 jam untuk postingan 30 hari terakhir. Platform yang tidak memberi suatu angka (mis. Facebook tanpa izin insights) dihitung 0.
            </p>
          </>
        )}
      </div>
    </Shell>
  );
}

function Tile({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-2xl border border-line bg-panel px-4 py-3">
      <p className="text-[11px] text-muted">{label}</p>
      <p className="tc text-xl font-semibold" title={value.toLocaleString("id-ID")}>
        {formatCount(value)}
      </p>
    </div>
  );
}
