import type { LedgerEntry } from "@/lib/api";
import { reasonLabel } from "@/lib/credits";
import { fmtShortDateTime } from "@/lib/time";
import { cn } from "./ui";

/** Credit movements of a workspace (studio billing page and admin workspace detail). */
export function CreditLedger({ rows }: { rows: LedgerEntry[] }) {
  if (!rows.length) return <p className="text-sm text-muted">Belum ada pergerakan kredit.</p>;
  return (
    <div className="divide-y divide-line rounded-xl border border-line text-sm">
      {rows.map((r) => (
        <div key={r.id} className="flex items-center gap-3 px-3 py-2">
          <span className="w-28 shrink-0 text-[11px] text-muted">{fmtShortDateTime(r.createdAt)}</span>
          <span className="min-w-0 flex-1 truncate">
            {r.kind === "refund" ? `Dikembalikan: ${reasonLabel(r.reason).toLowerCase()}` : reasonLabel(r.reason)}
            {r.userName && <span className="text-[11px] text-muted"> · {r.userName}</span>}
            {r.refundedAt && <span className="text-[11px] text-muted"> · dikembalikan</span>}
          </span>
          <span className={cn("shrink-0 tabular-nums font-medium", r.delta > 0 ? "text-ok" : r.delta < 0 ? "text-fg" : "text-muted")}>
            {r.delta > 0 ? "+" : ""}
            {r.delta.toLocaleString("id-ID")}
          </span>
        </div>
      ))}
    </div>
  );
}
