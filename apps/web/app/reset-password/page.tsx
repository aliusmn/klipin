"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { api, landingFor, type Me } from "@/lib/api";
import { AuthLayout } from "@/components/AuthForm";
import { Button, Field, Input, toast } from "@/components/ui";

export default function ResetPasswordPage() {
  return (
    <Suspense>
      <ResetPassword />
    </Suspense>
  );
}

function ResetPassword() {
  const router = useRouter();
  const token = useSearchParams().get("token") ?? "";
  const [form, setForm] = useState({ password: "", confirm: "" });
  const [loading, setLoading] = useState(false);

  if (!token) {
    return (
      <AuthLayout title="Link tidak valid" subtitle="Link reset password tidak lengkap. Minta link baru dari halaman lupa password.">
        <Link href="/forgot-password" className="block">
          <Button variant="primary" className="w-full">Minta link baru</Button>
        </Link>
      </AuthLayout>
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (form.password !== form.confirm) return toast.error("Konfirmasi password tidak sama");
    setLoading(true);
    try {
      await api("/api/auth/reset-password", { method: "POST", json: { token, password: form.password } });
      toast.ok("Password diperbarui. Semua perangkat lain sudah dikeluarkan.");
      const me = await api<Me>("/api/auth/me");
      router.replace(landingFor(me));
    } catch (err) {
      toast.error(err);
      setLoading(false);
    }
  }

  return (
    <AuthLayout title="Buat password baru" subtitle="Setelah disimpan, kamu langsung masuk dan sesi di perangkat lain berakhir.">
      <form onSubmit={submit} className="space-y-5">
        <Field label="Password baru" hint="min. 8 karakter">
          <Input required autoFocus type="password" autoComplete="new-password" minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        </Field>
        <Field label="Ulangi password">
          <Input required type="password" autoComplete="new-password" minLength={8} value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} />
        </Field>
        <Button variant="primary" className="w-full" loading={loading}>
          Simpan password
        </Button>
      </form>
      <p className="text-center text-sm text-muted">
        <Link className="text-fg underline-offset-4 hover:underline" href="/forgot-password">Minta link baru</Link>
      </p>
    </AuthLayout>
  );
}
