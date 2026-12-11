"use client";

import Link from "next/link";
import { Suspense } from "react";
import useSWR from "swr";
import { fetcher, type AdminCustomer, type AdminPage } from "@/lib/api";
import { planName } from "@/lib/plans";
import { fmtShortDateTime } from "@/lib/time";
import { AdminPager, AdminPanel, AdminSearch, AdminShell, useUrlFilters } from "@/components/AdminShell";
import { Badge, Select, Spinner } from "@/components/ui";

const SORTS = [
  { value: "newest", label: "Terbaru daftar" },
  { value: "oldest", label: "Terlama daftar" },
  { value: "name", label: "Nama A–Z" },
] as const;
type Sort = (typeof SORTS)[number]["value"];

export default function AdminCustomersPage() {
  return (
    <AdminShell>
      <Suspense>
        <Customers />
      </Suspense>
    </AdminShell>
  );
}

/** Registered studio users. Filters live in the URL so a view can be shared or reloaded. */
function Customers() {
  const { get, page, set: setParams } = useUrlFilters();
  const q = get("q");
  const sort = (get("sort") || "newest") as Sort;
  const { data } = useSWR<AdminPage<"customers", AdminCustomer>>(`/api/admin/customers?${new URLSearchParams({ q, sort, page: String(page) })}`, fetcher, {
    keepPreviousData: true,
  });

  return (
    <main className="mx-auto max-w-6xl space-y-4 p-6">
      <div className="flex flex-wrap items-center gap-3">
        <AdminSearch value={q} placeholder="Cari nama atau email" onSearch={(v) => setParams({ q: v, page: 1 })} />
        <Select className="h-8 w-44" value={sort} onChange={(v) => setParams({ sort: v, page: 1 })} options={[...SORTS]} />
      </div>
      <AdminPanel title="Pengguna terdaftar">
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
                    <th className="px-4 py-2 font-medium">Pengguna</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 font-medium">Login</th>
                    <th className="px-4 py-2 font-medium">Plan tertinggi</th>
                    <th className="px-4 py-2 text-right font-medium">Workspace dimiliki</th>
                    <th className="px-4 py-2 text-right font-medium">Daftar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data.customers.map((c) => (
                    <tr key={c.id}>
                      <td className="px-4 py-2">
                        <p className="font-medium">{c.name}</p>
                        <p className="text-[11px] text-muted">{c.email}</p>
                      </td>
                      <td className="px-4 py-2">{c.emailVerified ? <Badge tone="ok">terverifikasi</Badge> : <Badge tone="warn">belum verifikasi</Badge>}</td>
                      <td className="px-4 py-2 text-muted">{[c.hasPassword && "Password", c.googleLinked && "Google"].filter(Boolean).join(" + ") || "–"}</td>
                      <td className="px-4 py-2">
                        <Badge tone={c.topPlan === "free" ? "neutral" : "accent"}>{planName(c.topPlan)}</Badge>
                      </td>
                      <td className="tc px-4 py-2 text-right">
                        <Link href={`/admin/workspaces?q=${encodeURIComponent(c.email)}`} className="underline-offset-2 hover:underline">
                          {c.ownedWorkspaces}
                        </Link>
                      </td>
                      <td className="px-4 py-2 text-right text-muted">{fmtShortDateTime(c.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {data.customers.length === 0 && <p className="px-4 py-3 text-xs text-muted">Tidak ada pengguna yang cocok.</p>}
            </div>
            <AdminPager page={page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p })} />
          </>
        )}
      </AdminPanel>
    </main>
  );
}
