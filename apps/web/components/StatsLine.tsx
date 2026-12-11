import { Eye, Heart, MessageCircle, Share2 } from "lucide-react";
import type { PostStats } from "@/lib/api";
import { cn } from "./ui";

const compact = new Intl.NumberFormat("id-ID", { notation: "compact", maximumFractionDigits: 1 });
export const formatCount = (n: number) => compact.format(n);

const METRICS = [
  { key: "views", Icon: Eye, label: "tayangan" },
  { key: "likes", Icon: Heart, label: "suka" },
  { key: "comments", Icon: MessageCircle, label: "komentar" },
  { key: "shares", Icon: Share2, label: "dibagikan" },
] as const;

/** Views, likes, comments and shares of a post; counters a platform does not report are left out. */
export function StatsLine({ stats, className }: { stats: PostStats; className?: string }) {
  return (
    <p className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-muted", className)}>
      {METRICS.filter((m) => stats[m.key] !== undefined).map(({ key, Icon, label }) => (
        <span key={key} className="tc inline-flex items-center gap-1" title={`${stats[key]!.toLocaleString("id-ID")} ${label}`}>
          <Icon className="size-3" />
          {formatCount(stats[key]!)}
        </span>
      ))}
    </p>
  );
}
