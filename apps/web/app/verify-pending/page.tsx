"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import useSWR from "swr";
import { MailCheck } from "lucide-react";
import { api, fetcher, landingFor, type AuthProviders, type Me } from "@/lib/api";
import { AuthLayout, safeNext } from "@/components/AuthForm";
import { Button, Field, Input, Spinner, toast } from "@/components/ui";

const RESEND_COOLDOWN_SEC = 60;

export default function VerifyPendingPage() {
  return (
    <Suspense>
      <VerifyPending />
    </Suspense>
  );
}

/** Shown to signed-in users who must verify their email before using the studio. */
function VerifyPending() {
  const router = useRouter();
  const next = safeNext(useSearchParams().get("next"));
  // Poll so the page moves on by itself once the link is clicked (in this or another tab/device).
  const { data: me, mutate } = useSWR<Me>("/api/auth/me", fetcher, { refreshInterval: 4000 });
  const { data: providers } = useSWR<AuthProviders>("/api/auth/providers", fetcher);
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState<"resend" | "email" | "logout" | null>(null);
  const [changing, setChanging] = useState(false);
  const [form, setForm] = useState({ email: "", currentPassword: "" });

  useEffect(() => {
    if (me && !me.mustVerifyEmail) router.replace(landingFor(me, next));
  }, [me, next, router]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  if (!me || !me.mustVerifyEmail) {
    return (
      <AuthLayout title="Memuat…">
        <div className="flex justify-center py-6">
          <Spinner />
        </div>
      </AuthLayout>
    );
  }

  async function resend() {
    setBusy("resend");
    try {
      await api("/api/auth/resend-verification", { method: "POST" });
      toast.ok(`Email verifikasi dikirim ulang ke ${me!.user.email}`);
      setCooldown(RESEND_COOLDOWN_SEC);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(null);
    }
  }

  async function changeEmail(e: React.FormEvent) {
    e.preventDefault();
    setBusy("email");
    try {
      await api("/api/auth/me", {
        method: "PATCH",
        json: { email: form.email, currentPassword: form.currentPassword || undefined },
      });
      await mutate();
      setChanging(false);
      setForm({ email: "", currentPassword: "" });
      setCooldown(RESEND_COOLDOWN_SEC);
      toast.ok("Email diganti. Link verifikasi baru sudah dikirim.");
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(null);
    }
  }

  async function logout() {
    setBusy("logout");
    await api("/api/auth/logout", { method: "POST" }).catch(() => {});
    router.replace("/login");
  }

  return (
    <AuthLayout
      title="Cek email kamu"
      subtitle={
        <>
          Kami mengirim link verifikasi ke <b className="text-fg">{me.user.email}</b>. Klik link itu untuk mulai memakai studio. Halaman ini
          lanjut otomatis setelah email terverifikasi.
        </>
      }
    >
      <div className="flex items-start gap-3 rounded-xl border border-line bg-panel-2 px-4 py-3 text-sm text-muted">
        <MailCheck className="mt-0.5 size-4 shrink-0 text-accent" />
        <span>
          Link berlaku 24 jam. Tidak ada email? Periksa folder spam atau kirim ulang.
          {providers && !providers.email && (
            <span className="mt-1 block text-xs text-warn">Mode development: SMTP belum diatur, link verifikasi dicetak di log API.</span>
          )}
        </span>
      </div>

      <Button variant="primary" className="w-full" loading={busy === "resend"} disabled={cooldown > 0} onClick={resend}>
        {cooldown > 0 ? `Kirim ulang (${cooldown}s)` : "Kirim ulang email verifikasi"}
      </Button>

      {changing ? (
        <form onSubmit={changeEmail} className="space-y-4 rounded-xl border border-line p-4">
          <Field label="Email baru">
            <Input required autoFocus type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </Field>
          {me.user.hasPassword && (
            <Field label="Password">
              <Input
                required
                type="password"
                autoComplete="current-password"
                value={form.currentPassword}
                onChange={(e) => setForm({ ...form, currentPassword: e.target.value })}
              />
            </Field>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setChanging(false)}>
              Batal
            </Button>
            <Button variant="primary" loading={busy === "email"}>
              Simpan & kirim link
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex items-center justify-between text-sm">
          <button className="text-muted underline-offset-4 hover:text-fg hover:underline" onClick={() => setChanging(true)}>
            Salah email? Ganti email
          </button>
          <button className="text-muted underline-offset-4 hover:text-fg hover:underline disabled:opacity-50" disabled={busy === "logout"} onClick={logout}>
            Keluar
          </button>
        </div>
      )}
    </AuthLayout>
  );
}
