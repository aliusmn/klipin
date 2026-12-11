"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { api } from "@/lib/api";
import { safeNext } from "@/components/AuthForm";
import { Button, Field, Input, Logo, ThemeToggle, toast } from "@/components/ui";

export default function AdminLoginPage() {
  return (
    <Suspense>
      <AdminLogin />
    </Suspense>
  );
}

/** Operator sign-in. Admin accounts live in their own table; studio accounts cannot sign in here. */
function AdminLogin() {
  const router = useRouter();
  const params = useSearchParams();
  const [form, setForm] = useState({ email: "", password: "" });
  const [loading, setLoading] = useState(false);
  const next = safeNext(params.get("next"));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      await api("/api/admin/auth/login", { method: "POST", json: form });
      router.replace(next?.startsWith("/admin") ? next : "/admin");
    } catch (err) {
      toast.error(err);
      setLoading(false);
    }
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center p-6">
      <ThemeToggle className="absolute right-4 top-4" />
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-2xl border border-line bg-panel p-6">
        <div className="space-y-1">
          <Logo />
          <h1 className="pt-3 text-xl font-semibold tracking-tight">Masuk admin</h1>
          <p className="text-xs text-muted">Khusus operator Klipin. Akun studio tidak bisa dipakai di sini.</p>
        </div>
        <Field label="Email">
          <Input type="email" autoComplete="username" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </Field>
        <Field label="Password">
          <Input type="password" autoComplete="current-password" required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        </Field>
        <Button type="submit" variant="primary" className="w-full" loading={loading}>
          Masuk
        </Button>
      </form>
    </div>
  );
}
