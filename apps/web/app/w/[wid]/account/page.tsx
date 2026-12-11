"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Bell, KeyRound, LogOut, ShieldCheck, UserRound } from "lucide-react";
import { api, type User } from "@/lib/api";
import { Shell, useMe } from "@/components/Shell";
import { Badge, Button, Field, Input, Spinner, toast, Toggle } from "@/components/ui";

function Card({ title, icon, desc, children }: { title: string; icon: React.ReactNode; desc?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-line bg-panel">
      <div className="flex items-start gap-3 border-b border-line px-5 py-4">
        <span className="mt-0.5 text-muted">{icon}</span>
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          {desc && <p className="text-xs text-muted">{desc}</p>}
        </div>
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

export default function AccountPage() {
  const { wid } = useParams<{ wid: string }>();
  const router = useRouter();
  const { data: me, mutate } = useMe();
  const [profile, setProfile] = useState({ name: "", email: "", currentPassword: "" });
  const [pw, setPw] = useState({ current: "", next: "", confirm: "" });
  const [busy, setBusy] = useState<"profile" | "password" | "resend" | "logout-all" | null>(null);

  useEffect(() => {
    if (me) setProfile({ name: me.user.name, email: me.user.email, currentPassword: "" });
  }, [me]);

  if (!me) {
    return (
      <Shell wid={wid} title="Akun">
        <div className="flex justify-center py-20">
          <Spinner />
        </div>
      </Shell>
    );
  }
  const user = me.user;
  const emailChanged = profile.email.trim().toLowerCase() !== user.email;

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setBusy("profile");
    try {
      await api("/api/auth/me", {
        method: "PATCH",
        json: {
          name: profile.name,
          ...(emailChanged ? { email: profile.email, currentPassword: profile.currentPassword || undefined } : {}),
        },
      });
      await mutate();
      toast.ok(emailChanged ? "Profil disimpan. Cek email baru kamu untuk verifikasi." : "Profil disimpan");
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(null);
    }
  }

  async function saveNotifications(emailNotifications: boolean) {
    try {
      await mutate(
        async (cur) => {
          const res = await api<{ user: User }>("/api/auth/me", { method: "PATCH", json: { emailNotifications } });
          return cur && { ...cur, user: res.user };
        },
        { optimisticData: (cur) => ({ ...cur!, user: { ...user, emailNotifications } }), rollbackOnError: true, revalidate: false },
      );
    } catch (err) {
      toast.error(err);
    }
  }

  async function savePassword(e: React.FormEvent) {
    e.preventDefault();
    if (pw.next !== pw.confirm) return toast.error("Konfirmasi password tidak sama");
    setBusy("password");
    try {
      await api("/api/auth/change-password", {
        method: "POST",
        json: { currentPassword: user.hasPassword ? pw.current : undefined, newPassword: pw.next },
      });
      setPw({ current: "", next: "", confirm: "" });
      await mutate();
      toast.ok("Password diperbarui. Perangkat lain sudah dikeluarkan.");
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(null);
    }
  }

  async function resend() {
    setBusy("resend");
    try {
      await api("/api/auth/resend-verification", { method: "POST" });
      toast.ok(`Email verifikasi dikirim ke ${user.email}`);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(null);
    }
  }

  async function logoutAll() {
    if (!confirm("Keluar dari semua perangkat, termasuk perangkat ini?")) return;
    setBusy("logout-all");
    try {
      await api("/api/auth/logout-all", { method: "POST" });
      router.replace("/login");
    } catch (err) {
      toast.error(err);
      setBusy(null);
    }
  }

  return (
    <Shell wid={wid} title="Akun saya">
      <div className="mx-auto max-w-3xl space-y-5 p-6">
        <Card title="Profil" icon={<UserRound className="size-4" />} desc="Nama dan email yang dipakai untuk masuk.">
          <form onSubmit={saveProfile} className="space-y-4">
            <Field label="Nama">
              <Input required maxLength={80} autoComplete="name" value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} />
            </Field>
            <Field
              label="Email"
              hint={user.emailVerified ? <Badge tone="ok">Terverifikasi</Badge> : <Badge tone="warn">Belum diverifikasi</Badge>}
            >
              <Input required type="email" autoComplete="email" value={profile.email} onChange={(e) => setProfile({ ...profile, email: e.target.value })} />
            </Field>
            {emailChanged && user.hasPassword && (
              <Field label="Password saat ini" hint="wajib untuk mengganti email">
                <Input
                  required
                  type="password"
                  autoComplete="current-password"
                  value={profile.currentPassword}
                  onChange={(e) => setProfile({ ...profile, currentPassword: e.target.value })}
                />
              </Field>
            )}
            {emailChanged && (
              <p className="text-xs text-muted">
                Email baru perlu diverifikasi ulang lewat link yang kami kirim. Sampai saat itu, studio terkunci.
              </p>
            )}
            <div className="flex flex-wrap items-center justify-end gap-2">
              {!user.emailVerified && !emailChanged && (
                <Button type="button" variant="ghost" loading={busy === "resend"} onClick={resend}>
                  Kirim ulang email verifikasi
                </Button>
              )}
              <Button variant="primary" loading={busy === "profile"}>
                Simpan profil
              </Button>
            </div>
          </form>
        </Card>

        <Card
          title={user.hasPassword ? "Ganti password" : "Buat password"}
          icon={<KeyRound className="size-4" />}
          desc={
            user.hasPassword
              ? "Setelah diganti, sesi di perangkat lain otomatis berakhir."
              : "Akun ini masuk lewat Google. Buat password agar bisa masuk dengan email juga."
          }
        >
          <form onSubmit={savePassword} className="space-y-4">
            {user.hasPassword && (
              <Field label="Password saat ini">
                <Input required type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
              </Field>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Password baru" hint="min. 8 karakter">
                <Input required type="password" autoComplete="new-password" minLength={8} value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
              </Field>
              <Field label="Ulangi password baru">
                <Input required type="password" autoComplete="new-password" minLength={8} value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} />
              </Field>
            </div>
            <div className="flex justify-end">
              <Button variant="primary" loading={busy === "password"}>
                {user.hasPassword ? "Ganti password" : "Buat password"}
              </Button>
            </div>
          </form>
        </Card>

        <Card title="Notifikasi email" icon={<Bell className="size-4" />}>
          <Toggle
            checked={user.emailNotifications}
            onChange={saveNotifications}
            label="Kabari saya lewat email"
            desc="Clip selesai dirender, posting otomatis gagal, dan kredit workspace hampir habis. Email akun & keamanan tetap dikirim."
          />
        </Card>

        <Card title="Metode masuk & sesi" icon={<ShieldCheck className="size-4" />}>
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3 text-sm">
              <span>Email & password</span>
              {user.hasPassword ? <Badge tone="ok">Aktif</Badge> : <Badge>Belum diatur</Badge>}
            </div>
            <div className="flex items-center justify-between gap-3 text-sm">
              <span>
                Google
                {!user.googleLinked && (
                  <span className="block text-xs text-muted">Otomatis terhubung saat kamu memakai “Masuk dengan Google” dengan email yang sama.</span>
                )}
              </span>
              {user.googleLinked ? <Badge tone="ok">Terhubung</Badge> : <Badge>Belum terhubung</Badge>}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
              <p className="text-xs text-muted">Curiga ada yang memakai akunmu? Akhiri semua sesi, lalu ganti password.</p>
              <Button variant="danger" icon={<LogOut className="size-3.5" />} loading={busy === "logout-all"} onClick={logoutAll}>
                Keluar dari semua perangkat
              </Button>
            </div>
          </div>
        </Card>
      </div>
    </Shell>
  );
}
