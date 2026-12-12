"use client";

import Link from "next/link";
import { useState, type ComponentType, type ReactNode } from "react";
import { AlertTriangle, MoreHorizontal } from "lucide-react";
import { ago } from "@/lib/time";
import { Badge, cn, Progress, Spinner } from "./ui";

export type Tone = "neutral" | "ok" | "warn" | "bad" | "ai";

export type CardAction = { label: string; icon: ReactNode; danger?: boolean; run: () => Promise<unknown> };

/** A card's tag: the kind's icon and a short word (language, format). */
export const cardTag = (Icon: ComponentType<{ className?: string }>, text: string) => (
  <>
    <Icon className="size-3" /> {text}
  </>
);

/** One card of the Projects or Gallery grid. */
export type CardData = {
  key: string;
  createdAt: string;
  /** A page to go to, or what clicking the card does. */
  open: string | (() => void);
  thumb: string | null;
  /** Shown when there is no thumbnail. */
  icon: ComponentType<{ className?: string }>;
  tag: ReactNode;
  title: string;
  status: { label: string; tone: Tone };
  meta: string | null;
  /** Shown while a video is being imported. */
  progress: { value: number; stage: string | null; tone: "ai" | "accent" } | null;
  error: string | null;
  actions: CardAction[];
};

export function MediaCard({ c }: { c: CardData }) {
  const [menu, setMenu] = useState(false);
  const body = (
    <>
      <div className="relative aspect-video bg-panel-3">
        {c.thumb ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={c.thumb} alt="" className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full items-center justify-center text-muted">{c.progress ? <Spinner /> : <c.icon className="size-6" />}</div>
        )}
        <span className="absolute left-2 top-2 flex items-center gap-1 rounded-md bg-black/60 px-1.5 py-0.5 text-[10px] text-white">{c.tag}</span>
      </div>
      <div className="space-y-2 p-3.5">
        <p className="line-clamp-1 text-sm font-medium">{c.title}</p>
        <div className="flex items-center gap-2 text-xs text-muted">
          <Badge tone={c.status.tone}>{c.status.label}</Badge>
          {c.meta && <span className="truncate">{c.meta}</span>}
          <span className="ml-auto shrink-0">{ago(c.createdAt)}</span>
        </div>
        {c.progress && (
          <div className="space-y-1">
            <Progress value={c.progress.value} tone={c.progress.tone} />
            <p className="truncate text-[11px] text-muted">{c.progress.stage ?? "Menunggu antrean…"}</p>
          </div>
        )}
        {c.error && (
          <p className="flex items-start gap-1.5 text-[11px] text-bad">
            <AlertTriangle className="mt-px size-3 shrink-0" />
            <span className="line-clamp-2">{c.error}</span>
          </p>
        )}
      </div>
    </>
  );
  return (
    <div className="group relative overflow-hidden rounded-2xl border border-line bg-panel transition hover:border-fg/20 hover:shadow-panel">
      {typeof c.open === "string" ? (
        <Link href={c.open} className="block">
          {body}
        </Link>
      ) : (
        <button type="button" onClick={c.open} className="block w-full text-left">
          {body}
        </button>
      )}
      {c.actions.length > 0 && (
        <button
          onClick={() => setMenu((m) => !m)}
          className="absolute right-2 top-2 flex size-7 items-center justify-center rounded-lg bg-black/50 text-white opacity-0 transition group-hover:opacity-100"
        >
          <MoreHorizontal className="size-4" />
        </button>
      )}
      {menu && (
        <div className="absolute right-2 top-10 z-10 w-44 rounded-xl border border-line bg-panel p-1 shadow-panel" onMouseLeave={() => setMenu(false)}>
          {c.actions.map((a) => (
            <button
              key={a.label}
              className={cn("flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm", a.danger ? "text-bad hover:bg-bad/10" : "hover:bg-panel-3")}
              onClick={() => {
                setMenu(false);
                void a.run();
              }}
            >
              {a.icon} {a.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** The cards in a responsive grid. */
export function CardGrid({ cards }: { cards: CardData[] }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-4">
      {cards.map((c) => (
        <MediaCard key={c.key} c={c} />
      ))}
    </div>
  );
}
