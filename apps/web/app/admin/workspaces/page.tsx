"use client";

import Link from "next/link";
import { Suspense } from "react";
import useSWR from "swr";
import { fetcher, type AdminPage, type AdminWorkspace } from "@/lib/api";
import { PUBLIC_PLANS } from "@/lib/plans";
import { fmtShortDateTime } from "@/lib/time";
import { AdminPager, AdminPanel, AdminSearch, AdminShell, useUrlFilters } from "@/components/AdminShell";
import { PlanBadge } from "@/components/AdminWorkspace";
import { Select, Spinner } from "@/components/ui";

const SORTS = [
  { value: "newest", label: "Terbaru dibuat" },
  { value: "expiring", label: "Plan segera berakhir" },
  { value: "usage", label: "Paling banyak pakai kredit" },
] as const;
type Sort = (typeof SORTS)[number]["value"];
const PLAN_FILTERS = [{ value: "", label: "Semua plan" }, ...PUBLIC_PLANS.map((p) => ({ value: p.id, label: p.name }))];

export default function AdminWorkspacesPage() {
  return (
    <AdminShell>
      <Suspense>
        <Workspaces />
      </Suspense>
    </AdminShell>
  );
}

/** Every workspace with its plan in effect and credit balance. */
function Workspaces() {
  const { get, page, set } = useUrlFilters();
  const q = get("q");
  const plan = get("plan");
  const sort = (get("sort") || "newest") as Sort;
  const query = new URLSearchParams({ q, sort, page: String(page), ...(plan ? { plan } : {}) });
  const { data } = useSWR<AdminPage<"workspaces", AdminWorkspace>>(`/api/admin/workspaces?${query}`, fetcher, { keepPreviousData: true });

  return (
    <main className="mx-auto max-w-6xl space-y-4 p-6">
      <div className="flex flex-wrap items-center gap-3">
        <AdminSearch value={q} placeholder="Cari nama workspace, nama atau email owner" onSearch={(v) => set({ q: v, page: 1 })} />
        <Select className="h-8 w-40" value={plan} onChange={(v) => set({ plan: v, page: 1 })} options={PLAN_FILTERS} />
        <Select className="h-8 w-52" value={sort} onChange={(v) => set({ sort: v, page: 1 })} options={[...SORTS]} />
      </div>
      <AdminPanel title="Workspace">
        {!data ? (
          <div className="flex justify-center py-10">
            <Spinner />
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-left text-[11px] text-muted">
                  <tr>
                    <th className="px-4 py-2 font-medium">Workspace</th>
                    <th className="px-4 py-2 font-medium">Plan</th>
                    <th className="px-4 py-2 font-medium">Berakhir</th>
                    <th className="px-4 py-2 text-right font-medium">Sisa kredit</th>
                    <th className="px-4 py-2 text-right font-medium">Terpakai periode ini</th>
                    <th className="px-4 py-2 text-right font-medium">Anggota</th>
                    <th className="px-4 py-2 text-right font-medium">Akun sosial</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data.workspaces.map((w) => (
                    <tr key={w.id} className="hover:bg-panel-2">
                      <td className="px-4 py-2">
                        <Link href={`/admin/workspaces/${w.id}`} className="font-medium hover:underline">
                          {w.name}
                        </Link>
                        <p className="text-[11px] text-muted">
                          {w.owner.name} · {w.owner.email}
                        </p>
                      </td>
                      <td className="px-4 py-2">
                        <PlanBadge w={w} />
                      </td>
                      <td className="px-4 py-2 text-muted">{w.planExpiresAt ? fmtShortDateTime(w.planExpiresAt) : "–"}</td>
                      <td className="tc px-4 py-2 text-right">
                        {w.balance.total.toLocaleString("id-ID")}
                        <span className="text-muted"> / {w.monthlyAllowance.toLocaleString("id-ID")}</span>
                      </td>
                      <td className="tc px-4 py-2 text-right">{w.usedThisPeriod.toLocaleString("id-ID")}</td>
                      <td className="tc px-4 py-2 text-right">
                        {w.members} / {w.seatLimit}
                      </td>
                      <td className="tc px-4 py-2 text-right">{w.socialAccounts}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {data.workspaces.length === 0 && <p className="px-4 py-3 text-xs text-muted">Tidak ada workspace yang cocok.</p>}
            </div>
            <AdminPager page={page} pageSize={data.pageSize} total={data.total} onPage={(p) => set({ page: p })} />
          </>
        )}
      </AdminPanel>
      <p className="text-[11px] text-muted">
        Sisa kredit = rollover + jatah bulanan + top-up yang masih berlaku; angka kedua adalah jatah bulanan plan yang berlaku.
      </p>
    </main>
  );
}
