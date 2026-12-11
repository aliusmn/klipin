"use client";

import { useState } from "react";
import useSWR from "swr";
import { fetcher, type AdminOverview } from "@/lib/api";
import { credits, reasonLabel, rupiah } from "@/lib/credits";
import { planName } from "@/lib/plans";
import { fmtDateTime } from "@/lib/time";
import { AdminPanel, AdminShell, AdminTile } from "@/components/AdminShell";
import { PaymentStatusBadge } from "@/components/PaymentStatusBadge";
import { Segmented, Spinner } from "@/components/ui";

const PERIODS = ["7", "30", "90"] as const;
const usd = (n: number) => `$${n.toFixed(2)}`;

/** Operator overview: revenue vs. platform AI cost, credit usage and growth. */
export default function AdminPage() {
  const [days, setDays] = useState<(typeof PERIODS)[number]>("30");
  const { data } = useSWR<AdminOverview>(`/api/admin/overview?days=${days}`, fetcher);

  return (
    <AdminShell actions={<Segmented value={days} onChange={setDays} options={PERIODS.map((d) => ({ value: d, label: `${d} hari` }))} />}>
      {!data ? (
        <div className="flex justify-center py-20">
          <Spinner />
        </div>
      ) : (
        <main className="mx-auto max-w-6xl space-y-5 p-6">
          <div className="grid gap-3 sm:grid-cols-4">
            <AdminTile label="Pendapatan" value={rupiah(data.revenue)} note={`${data.payments} pembayaran`} />
            <AdminTile label="Biaya AI platform" value={usd(data.aiCostUsd)} note="saran clip + tugas AI kecil" />
            <AdminTile label="Pengguna" value={data.users.total.toLocaleString("id-ID")} note={`+${data.users.recent} periode ini`} />
            <AdminTile
              label="Workspace per plan"
              value={Object.values(data.plans).reduce((n, v) => n + (v ?? 0), 0).toLocaleString("id-ID")}
              note={Object.entries(data.plans).map(([id, n]) => `${planName(id)} ${n}`).join(" · ")}
            />
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <AdminPanel title="Harian (WIB)">
              <Table
                head={["Tanggal", "Pendapatan", "Biaya AI"]}
                rows={[...data.daily].reverse().map((d) => [d.day, rupiah(d.revenue), usd(d.aiCostUsd)])}
                empty="Belum ada pembayaran atau biaya AI."
              />
            </AdminPanel>
            <AdminPanel title="Kredit terpakai per aksi">
              <Table
                head={["Aksi", "Kredit"]}
                rows={data.creditsByReason.map((r) => [reasonLabel(r.reason), credits(r.used)])}
                empty="Belum ada pemakaian."
              />
            </AdminPanel>
            <AdminPanel title="Workspace paling aktif">
              <Table
                head={["Workspace", "Plan", "Kredit"]}
                rows={data.topWorkspaces.map((w) => [w.name, planName(w.plan), credits(w.used)])}
                empty="Belum ada pemakaian."
              />
            </AdminPanel>
            <AdminPanel title="Pembayaran terbaru">
              <div className="divide-y divide-line text-xs">
                {data.recentPayments.length === 0 && <p className="px-4 py-3 text-muted">Belum ada pembayaran.</p>}
                {data.recentPayments.map((p) => (
                  <div key={p.orderId} className="flex items-center gap-3 px-4 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate">
                        {p.workspace} · {p.kind === "plan" ? `Plan ${planName(p.plan)}` : `Top-up ${p.packId ?? ""}`}
                      </p>
                      <p className="truncate text-[11px] text-muted">
                        {p.email ?? "–"} · {fmtDateTime(p.paidAt ?? p.createdAt)}
                      </p>
                    </div>
                    <span className="tc">{rupiah(p.amount)}</span>
                    <PaymentStatusBadge status={p.status} />
                  </div>
                ))}
              </div>
            </AdminPanel>
          </div>
        </main>
      )}
    </AdminShell>
  );
}

function Table({ head, rows, empty }: { head: string[]; rows: string[][]; empty: string }) {
  if (!rows.length) return <p className="px-4 py-3 text-xs text-muted">{empty}</p>;
  return (
    <table className="w-full text-xs">
      <thead className="text-left text-[11px] text-muted">
        <tr>
          {head.map((h, i) => (
            <th key={h} className={i ? "px-4 py-2 text-right font-medium" : "px-4 py-2 font-medium"}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y divide-line">
        {rows.map((r, i) => (
          <tr key={i}>
            {r.map((c, j) => (
              <td key={j} className={j ? "tc px-4 py-1.5 text-right" : "px-4 py-1.5"}>
                {c}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
