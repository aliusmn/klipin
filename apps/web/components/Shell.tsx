"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import useSWR from "swr";
import { useEffect, useState, type ReactNode } from "react";
import { BarChart3, CalendarClock, ChevronsUpDown, Clapperboard, Coins, Images, LogOut, MailWarning, Palette, Plus, Radar, Settings, Check, ChevronRight } from "lucide-react";
import { api, fetcher, type Billing, type Me } from "@/lib/api";
import { Button, cn, Field, Input, Logo, Modal, ThemeToggle, toast } from "./ui";

export function useMe() {
  return useSWR<Me>("/api/auth/me", fetcher);
}

/** Plan + credit balance of a workspace (shared SWR key, so pages that change credits can revalidate it). */
export function useBilling(wid: string) {
  return useSWR<Billing>(`/api/workspaces/${wid}/billing`, fetcher, { refreshInterval: 30_000 });
}

/** Page title as a trail back to Projects, e.g. Proyek / Serial / Episode; the last item is the current page. */
export function Crumbs({ wid, items }: { wid: string; items: { label: string; href?: string }[] }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      {[{ label: "Proyek", href: `/w/${wid}` }, ...items].map((c, i, all) => (
        <span key={i} className={cn("flex items-center gap-1.5", i === all.length - 1 && "min-w-0")}>
          {i > 0 && <ChevronRight className="size-3.5 shrink-0 text-muted" />}
          {c.href && i < all.length - 1 ? (
            <Link href={c.href} className="shrink-0 text-muted hover:text-fg">
              {c.label}
            </Link>
          ) : (
            <span className="truncate">{c.label}</span>
          )}
        </span>
      ))}
    </span>
  );
}

export function Shell({ wid, title, actions, children }: { wid: string; title: ReactNode; actions?: ReactNode; children: ReactNode }) {
  const { data: me, mutate } = useMe();
  const path = usePathname();
  const router = useRouter();
  const [switcher, setSwitcher] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const current = me?.workspaces.find((w) => w.id === wid);
  const { data: billing } = useBilling(wid);

  // Studio is locked until the email is verified (REQUIRE_EMAIL_VERIFICATION on the API).
  useEffect(() => {
    if (me?.mustVerifyEmail) router.replace(`/verify-pending?next=${encodeURIComponent(path)}`);
  }, [me?.mustVerifyEmail, path, router]);

  const nav = [
    // Series and compilations are kinds of project, opened from the Projects list.
    { href: `/w/${wid}`, label: "Proyek", icon: Clapperboard, exact: true, also: [`/w/${wid}/series`, `/w/${wid}/compilations`] },
    { href: `/w/${wid}/gallery`, label: "Galeri", icon: Images },
    { href: `/w/${wid}/channels`, label: "Pantau Channel", icon: Radar },
    { href: `/w/${wid}/schedule`, label: "Jadwal Posting", icon: CalendarClock },
    { href: `/w/${wid}/analytics`, label: "Statistik", icon: BarChart3 },
    { href: `/w/${wid}/styles`, label: "Preset Gaya", icon: Palette },
    { href: `/w/${wid}/billing`, label: "Langganan & Kredit", icon: Coins },
    { href: `/w/${wid}/settings`, label: "Pengaturan", icon: Settings },
  ];

  async function createWorkspace() {
    try {
      const res = await api<{ workspace: { id: string } }>("/api/workspaces", { method: "POST", json: { name } });
      await mutate();
      setCreating(false);
      setName("");
      router.push(`/w/${res.workspace.id}`);
    } catch (e) {
      toast.error(e);
    }
  }

  return (
    <div className="flex h-screen overflow-hidden">
      <aside className="flex w-60 shrink-0 flex-col border-r border-line bg-panel">
        <div className="flex h-14 items-center px-4">
          <Logo />
        </div>
        <div className="relative px-3">
          <button
            onClick={() => setSwitcher((s) => !s)}
            className="flex w-full items-center gap-2.5 rounded-xl border border-line bg-panel-2 px-2.5 py-2 text-left transition hover:bg-panel-3"
          >
            <span className="flex size-7 items-center justify-center rounded-lg bg-gradient-to-br from-accent to-ai text-xs font-bold text-white">
              {current?.name.slice(0, 1).toUpperCase() ?? "·"}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{current?.name ?? "…"}</span>
              <span className="block text-[11px] capitalize text-muted">{current?.role ?? ""}</span>
            </span>
            <ChevronsUpDown className="size-3.5 text-muted" />
          </button>
          {switcher && (
            <div className="absolute inset-x-3 top-full z-30 mt-1 rounded-xl border border-line bg-panel p-1 shadow-panel" onMouseLeave={() => setSwitcher(false)}>
              {me?.workspaces.map((w) => (
                <Link
                  key={w.id}
                  href={`/w/${w.id}`}
                  onClick={() => setSwitcher(false)}
                  className="flex items-center justify-between rounded-lg px-2.5 py-2 text-sm hover:bg-panel-3"
                >
                  <span className="truncate">{w.name}</span>
                  {w.id === wid && <Check className="size-3.5 text-accent" />}
                </Link>
              ))}
              <button
                onClick={() => {
                  setSwitcher(false);
                  setCreating(true);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-sm text-muted hover:bg-panel-3 hover:text-fg"
              >
                <Plus className="size-3.5" /> Workspace baru
              </button>
            </div>
          )}
        </div>
        <nav className="mt-4 space-y-0.5 px-3">
          {nav.map((n) => {
            const active = (n.exact ? path === n.href : path.startsWith(n.href)) || Boolean(n.also?.some((p) => path.startsWith(p)));
            return (
              <Link
                key={n.href}
                href={n.href}
                className={cn(
                  "flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition",
                  active ? "bg-panel-3 font-medium text-fg" : "text-muted hover:bg-panel-2 hover:text-fg",
                )}
              >
                <n.icon className={cn("size-4", active && "text-accent")} />
                {n.label}
              </Link>
            );
          })}
        </nav>
        {billing?.enabled && (
          <Link
            href={`/w/${wid}/billing`}
            className="mx-3 mt-auto rounded-xl border border-line bg-panel-2 px-3 py-2.5 transition hover:bg-panel-3"
          >
            <span className="flex items-center justify-between text-[11px] text-muted">
              <span>Plan {billing.plan.name}</span>
              <span>reset {billing.balance.periodEnd ? new Date(billing.balance.periodEnd).toLocaleDateString("id-ID", { day: "numeric", month: "short" }) : "–"}</span>
            </span>
            <span className={cn("mt-0.5 block text-sm font-semibold tabular-nums", billing.balance.total < 20 && "text-warn")}>
              {billing.balance.total.toLocaleString("id-ID")} kredit
            </span>
          </Link>
        )}
        <div className={cn("flex items-center gap-2 border-t border-line p-3", billing?.enabled ? "mt-3" : "mt-auto")}>
          <Link
            href={`/w/${wid}/account`}
            title="Akun saya"
            className={cn(
              "-m-1 flex min-w-0 flex-1 items-center gap-2 rounded-lg p-1 transition hover:bg-panel-3",
              path.startsWith(`/w/${wid}/account`) && "bg-panel-3",
            )}
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-panel-3 text-xs font-semibold">
              {me?.user.name.slice(0, 1).toUpperCase()}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm">{me?.user.name}</span>
              <span className="block truncate text-[11px] text-muted">{me?.user.email}</span>
            </span>
          </Link>
          <ThemeToggle />
          <button
            className="inline-flex size-8 items-center justify-center rounded-lg text-muted hover:bg-panel-3 hover:text-fg"
            title="Keluar"
            onClick={async () => {
              await api("/api/auth/logout", { method: "POST" });
              router.replace("/login");
            }}
          >
            <LogOut className="size-4" />
          </button>
        </div>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-line px-6">
          <h1 className="text-[15px] font-semibold tracking-tight">{title}</h1>
          <div className="flex items-center gap-2">{actions}</div>
        </header>
        {/* Soft mode only (verification not required): a reminder instead of a lock. */}
        {me && !me.mustVerifyEmail && !me.user.emailVerified && <VerifyBanner email={me.user.email} wid={wid} />}
        <div className="flex-1 overflow-y-auto">{children}</div>
      </main>

      <Modal open={creating} onClose={() => setCreating(false)} title="Workspace baru">
        <div className="space-y-4">
          <Field label="Nama workspace">
            <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="mis. Channel Podcast" />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setCreating(false)}>
              Batal
            </Button>
            <Button variant="primary" disabled={!name.trim()} onClick={createWorkspace}>
              Buat
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function VerifyBanner({ email, wid }: { email: string; wid: string }) {
  const [sending, setSending] = useState(false);
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-warn/10 px-6 py-2 text-xs">
      <MailWarning className="size-3.5 text-warn" />
      <span className="flex-1">
        Email <b>{email}</b> belum diverifikasi. Cek inbox kamu, atau{" "}
        <Link href={`/w/${wid}/account`} className="underline underline-offset-2">ubah email</Link>.
      </span>
      <Button
        size="xs"
        variant="ghost"
        loading={sending}
        onClick={async () => {
          setSending(true);
          try {
            await api("/api/auth/resend-verification", { method: "POST" });
            toast.ok(`Email verifikasi dikirim ke ${email}`);
          } catch (e) {
            toast.error(e);
          } finally {
            setSending(false);
          }
        }}
      >
        Kirim ulang
      </Button>
    </div>
  );
}
