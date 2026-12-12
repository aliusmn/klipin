"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import useSWR from "swr";
import { ExternalLink, ListOrdered, Pencil, Sparkles, Tv } from "lucide-react";
import { api, fetcher, originHref, type ProjectOrigin, type PromptVideo, type PromptVideoRules } from "@/lib/api";
import { PromptVideoFormModal } from "../promptVideo";
import { Button } from "../ui";

/** What a video made in Klipin was made from, beside it on its page: where it is changed and made again. */
export function OriginPanel({ wid, origin, reload }: { wid: string; origin: ProjectOrigin; reload: () => void }) {
  switch (origin.kind) {
    case "prompt":
      return <PromptOrigin wid={wid} origin={origin} reload={reload} />;
    case "series":
      return (
        <OriginCard icon={<Tv className="size-4" />} kind="Episode Serial AI" title={origin.episodeTitle ?? "Episode"} subtitle={origin.seriesTitle}>
          <p className="text-xs text-muted">Shot, narasi dan urutannya diubah di halaman episode, lalu gabung ulang untuk memperbarui video ini.</p>
          <OpenLink href={originHref(wid, origin)} label="Buka episode" />
        </OriginCard>
      );
    case "compilation":
      return (
        <OriginCard icon={<ListOrdered className="size-4" />} kind="Kompilasi" title={origin.title} subtitle={origin.theme}>
          <p className="text-xs text-muted">Momen, urutan, judul dan labelnya diubah di halaman kompilasi, lalu gabung ulang untuk memperbarui video ini.</p>
          <OpenLink href={originHref(wid, origin)} label="Buka kompilasi" />
        </OriginCard>
      );
  }
}

function PromptOrigin({ wid, origin, reload }: { wid: string; origin: Extract<ProjectOrigin, { kind: "prompt" }>; reload: () => void }) {
  const [editing, setEditing] = useState(false);
  const { data } = useSWR<{ promptVideos: PromptVideo[]; rules: PromptVideoRules }>(`/api/workspaces/${wid}/prompt-videos`, fetcher);
  return (
    <OriginCard icon={<Sparkles className="size-4" />} kind="Video dari prompt" title={`${origin.durationSec} detik · ${origin.aspect}`}>
      <p className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded-lg bg-panel-2 p-2.5 text-xs leading-relaxed">{origin.prompt}</p>
      <Button size="sm" variant="outline" className="w-full" icon={<Pencil className="size-3.5" />} disabled={!data} onClick={() => setEditing(true)}>
        Ubah prompt & buat ulang
      </Button>
      {editing && data && (
        <PromptVideoFormModal
          rules={data.rules}
          initial={origin}
          title="Buat ulang video"
          submitLabel="Buat ulang"
          postCredits={null}
          onClose={() => setEditing(false)}
          onSubmit={async (spec) => {
            await api(`/api/prompt-videos/${origin.promptVideoId}`, { method: "PATCH", json: spec });
            setEditing(false);
            reload();
          }}
        />
      )}
    </OriginCard>
  );
}

function OriginCard({ icon, kind, title, subtitle, children }: { icon: ReactNode; kind: string; title: string; subtitle?: string; children: ReactNode }) {
  return (
    <aside className="flex h-full w-[280px] shrink-0 flex-col gap-3 overflow-y-auto border-r border-line bg-panel p-4">
      <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
        {icon} {kind}
      </div>
      <div>
        <p className="text-sm font-medium">{title}</p>
        {subtitle && <p className="mt-0.5 line-clamp-2 text-xs text-muted">{subtitle}</p>}
      </div>
      {children}
    </aside>
  );
}

function OpenLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href}>
      <Button size="sm" variant="outline" className="w-full" icon={<ExternalLink className="size-3.5" />}>
        {label}
      </Button>
    </Link>
  );
}
