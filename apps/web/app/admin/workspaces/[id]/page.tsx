"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import useSWR from "swr";
import { ArrowLeft } from "lucide-react";
import { fetcher, PLATFORM_LABEL, type AdminWorkspaceDetail } from "@/lib/api";
import { credits } from "@/lib/credits";
import { fmtShortDateTime } from "@/lib/time";
import { AdminPanel, AdminShell, AdminTile } from "@/components/AdminShell";
import { PlanBadge } from "@/components/AdminWorkspace";
import { CreditLedger } from "@/components/CreditLedger";
import { PaymentList } from "@/components/PaymentList";
import { PlatformIcon } from "@/components/icons";
import { Badge, Spinner } from "@/components/ui";

const date = (iso: string | null) => (iso ? fmtShortDateTime(iso) : "–");

/** One workspace: plan, credit buckets, members, connected accounts, credit ledger and payments. Read-only. */
export default function AdminWorkspaceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { data } = useSWR<AdminWorkspaceDetail>(`/api/admin/workspaces/${id}`, fetcher);
  const w = data?.workspace;

  return (
    <AdminShell>
      {!data || !w ? (
        <div className="flex justify-center py-20">
          <Spinner />
        </div>
      ) : (
        <main className="mx-auto max-w-6xl space-y-5 p-6">
          <div className="space-y-1">
            <Link href="/admin/workspaces" className="inline-flex items-center gap-1 text-xs text-muted hover:text-fg">
              <ArrowLeft className="size-3.5" /> Workspace
            </Link>
            <h1 className="flex flex-wrap items-center gap-2 text-lg font-semibold">
              {w.name} <PlanBadge w={w} />
              {w.aiMode === "byok" && <Badge tone="ai">API key sendiri</Badge>}
            </h1>
            <p className="text-xs text-muted">
              Owner {w.owner.name} · {w.owner.email} · dibuat {date(w.createdAt)}
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-4">
            <AdminTile label="Sisa kredit" value={w.balance.total.toLocaleString("id-ID")} note={`jatah bulanan ${credits(w.monthlyAllowance)}`} />
            <AdminTile label="Terpakai periode ini" value={w.usedThisPeriod.toLocaleString("id-ID")} note={`${date(w.periodStart)} – ${date(w.periodEnd)}`} />
            <AdminTile label="Plan berakhir" value={w.planExpiresAt ? date(w.planExpiresAt) : "–"} note={w.extraSeats ? `+${w.extraSeats} kursi tambahan` : undefined} />
            <AdminTile label="Anggota" value={`${w.members} / ${w.seatLimit}`} note={`${w.socialAccounts} akun sosial`} />
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <AdminPanel title="Rincian kredit">
              <dl className="grid grid-cols-[1fr_auto] gap-y-1.5 p-4 text-xs">
                <dt className="text-muted">Bulanan</dt>
                <dd className="tc text-right">{w.balance.monthly.toLocaleString("id-ID")}</dd>
                <dt className="text-muted">Rollover</dt>
                <dd className="tc text-right">{w.balance.rollover.toLocaleString("id-ID")}</dd>
                <dt className="text-muted">Top-up {w.topupExpiresAt && `(berlaku s.d. ${date(w.topupExpiresAt)})`}</dt>
                <dd className="tc text-right">{w.balance.topup.toLocaleString("id-ID")}</dd>
                <dt className="font-medium">Total</dt>
                <dd className="tc text-right font-medium">{w.balance.total.toLocaleString("id-ID")}</dd>
              </dl>
            </AdminPanel>

            <AdminPanel title={`Anggota (${data.members.length})`}>
              <div className="divide-y divide-line text-xs">
                {data.members.map((m) => (
                  <div key={m.userId} className="flex items-center gap-3 px-4 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate">{m.name}</p>
                      <p className="truncate text-[11px] text-muted">{m.email}</p>
                    </div>
                    <Badge>{m.role}</Badge>
                    <span className="tc w-28 text-right text-muted">
                      {m.used.toLocaleString("id-ID")}
                      {m.limit !== null && ` / ${m.limit.toLocaleString("id-ID")}`} kredit
                    </span>
                  </div>
                ))}
              </div>
            </AdminPanel>
          </div>

          <AdminPanel title={`Akun sosial (${data.socialAccounts.length})`}>
            {data.socialAccounts.length === 0 ? (
              <p className="px-4 py-3 text-xs text-muted">Belum ada akun terhubung.</p>
            ) : (
              <div className="flex flex-wrap gap-2 p-4 text-xs">
                {data.socialAccounts.map((a) => (
                  <span key={a.id} className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel-2 px-2.5 py-1">
                    <PlatformIcon p={a.platform} />
                    {a.displayName}
                    <span className="text-muted">· {PLATFORM_LABEL[a.platform]}</span>
                  </span>
                ))}
              </div>
            )}
          </AdminPanel>

          <div className="grid gap-5 lg:grid-cols-2">
            <AdminPanel title="Riwayat kredit (100 terakhir)">
              <div className="p-4">
                <CreditLedger rows={data.ledger} />
              </div>
            </AdminPanel>
            <AdminPanel title="Riwayat pembayaran (50 terakhir)">
              <div className="p-4">
                <PaymentList rows={data.payments} />
              </div>
            </AdminPanel>
          </div>
        </main>
      )}
    </AdminShell>
  );
}
