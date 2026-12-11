import type { ReactNode } from "react";
import type { PaymentRow } from "@/lib/api";
import { credits, rupiah } from "@/lib/credits";
import { planName } from "@/lib/plans";
import { fmtShortDateTime } from "@/lib/time";
import { PaymentStatusBadge } from "./PaymentStatusBadge";

/** Payment history of a workspace. `action` adds a per-row control (e.g. "continue paying" in the studio). */
export function PaymentList({ rows, action }: { rows: PaymentRow[]; action?: (p: PaymentRow) => ReactNode }) {
  if (!rows.length) return <p className="text-sm text-muted">Belum ada pembayaran.</p>;
  return (
    <div className="divide-y divide-line rounded-xl border border-line text-sm">
      {rows.map((p) => (
        <div key={p.orderId} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
          <div className="min-w-0 flex-1">
            <p className="truncate">
              {p.kind === "topup"
                ? `Top-up ${credits(p.credits)}`
                : `Plan ${planName(p.plan)} · ${p.interval === "year" ? "1 tahun" : "1 bulan"}${p.extraSeats ? ` + ${p.extraSeats} anggota` : ""}`}
            </p>
            <p className="text-[11px] text-muted">
              {p.orderId} · {fmtShortDateTime(p.createdAt)}
              {p.paymentType ? ` · ${p.paymentType}` : ""}
            </p>
          </div>
          <span className="tabular-nums">{rupiah(p.amount)}</span>
          <PaymentStatusBadge status={p.status} />
          {action?.(p)}
        </div>
      ))}
    </div>
  );
}
