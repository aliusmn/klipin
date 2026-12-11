"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import useSWR from "swr";
import { Building2, ChevronLeft, ChevronRight, CircleUser, LayoutDashboard, LogOut, Search, ShieldCheck, Users } from "lucide-react";
import { api, fetcher, type Admin } from "@/lib/api";
import { Button, cn, Input, Logo, Spinner, ThemeToggle, toast } from "./ui";

/** Mirrors adminPassword in apps/api/src/lib/admins.ts. */
export const ADMIN_MIN_PASSWORD = 12;

/** Signed-in operator; a 401 sends the browser to /admin/login (see api()). */
export function useAdmin() {
  return useSWR<{ admin: Admin }>("/api/admin/me", fetcher);
}

const NAV = [
  { href: "/admin", label: "Ringkasan", icon: LayoutDashboard, exact: true },
  { href: "/admin/customers", label: "Pengguna", icon: Users },
  { href: "/admin/workspaces", label: "Workspace", icon: Building2 },
  { href: "/admin/users", label: "Admin", icon: ShieldCheck },
];

/** Frame for operator pages: own header and navigation, no studio workspace context. */
export function AdminShell({ actions, children }: { actions?: ReactNode; children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const { data } = useAdmin();

  async function logout() {
    try {
      await api("/api/admin/auth/logout", { method: "POST" });
      router.replace("/admin/login");
    } catch (e) {
      toast.error(e);
    }
  }

  return (
    <div className="min-h-screen">
      <header className="flex h-14 items-center gap-4 border-b border-line px-5">
        <Logo />
        <span className="text-sm font-semibold">Admin</span>
        <nav className="flex gap-1">
          {NAV.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              className={cn(
                "flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs",
                (n.exact ? path === n.href : path.startsWith(n.href)) ? "bg-panel-3 font-medium" : "text-muted hover:text-fg",
              )}
            >
              <n.icon className="size-3.5" />
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          {actions}
          {data && (
            <Link
              href="/admin/account"
              aria-label="Akun saya"
              className={cn("flex items-center gap-1.5 text-xs", path === "/admin/account" ? "font-medium" : "text-muted hover:text-fg")}
            >
              <CircleUser className="size-4" />
              <span className="hidden sm:inline">{data.admin.name}</span>
            </Link>
          )}
          <ThemeToggle />
          <button type="button" onClick={logout} aria-label="Keluar" className="text-muted hover:text-fg">
            <LogOut className="size-4" />
          </button>
        </div>
      </header>
      {data ? (
        children
      ) : (
        <div className="flex justify-center py-20">
          <Spinner />
        </div>
      )}
    </div>
  );
}

export function AdminTile({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-line bg-panel px-4 py-3">
      <p className="text-[11px] text-muted">{label}</p>
      <p className="tc text-xl font-semibold">{value}</p>
      {note && <p className="truncate text-[11px] text-muted">{note}</p>}
    </div>
  );
}

export function AdminPanel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-line bg-panel">
      <h2 className="border-b border-line px-4 py-3 text-sm font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/** List filters kept in the URL, so a view survives reloads and can be linked to. Needs a Suspense boundary. */
export function useUrlFilters() {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const set = (next: Record<string, string | number>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v === "") p.delete(k);
      else p.set(k, String(v));
    }
    router.replace(`${path}?${p}`);
  };
  return { get: (k: string) => params.get(k) ?? "", page: Math.max(1, Number(params.get("page")) || 1), set };
}

/** Search box that applies on Enter / button, so the list is not re-queried on every keystroke. */
export function AdminSearch({ value, onSearch, placeholder }: { value: string; onSearch: (q: string) => void; placeholder: string }) {
  const [draft, setDraft] = useState(value);
  return (
    <form
      className="flex min-w-64 flex-1 gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSearch(draft.trim());
      }}
    >
      <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={placeholder} className="h-8" />
      <Button type="submit" size="sm" icon={<Search className="size-3.5" />}>
        Cari
      </Button>
    </form>
  );
}

export function AdminPager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex items-center justify-between px-4 py-2.5 text-xs text-muted">
      <span>{total.toLocaleString("id-ID")} hasil</span>
      <div className="flex items-center gap-2">
        <Button size="xs" variant="ghost" disabled={page <= 1} onClick={() => onPage(page - 1)} icon={<ChevronLeft className="size-3.5" />} aria-label="Sebelumnya" />
        <span>
          {page} / {pages}
        </span>
        <Button size="xs" variant="ghost" disabled={page >= pages} onClick={() => onPage(page + 1)} icon={<ChevronRight className="size-3.5" />} aria-label="Berikutnya" />
      </div>
    </div>
  );
}
