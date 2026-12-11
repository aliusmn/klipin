"use client";

import Link from "next/link";
import { useState } from "react";
import { MailCheck } from "lucide-react";
import { api } from "@/lib/api";
import { AuthLayout } from "@/components/AuthForm";
import { Button, Field, Input, toast } from "@/components/ui";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      await api("/api/auth/forgot-password", { method: "POST", json: { email } });
      setSent(true);
    } catch (err) {
      toast.error(err);
    } finally {
      setLoading(false);
    }
  }

  if (sent) {
    return (
      <AuthLayout title="Cek email kamu" subtitle={<>Jika <b className="text-fg">{email}</b> terdaftar, kami sudah mengirim link untuk membuat password baru. Link berlaku 1 jam.</>}>
        <div className="flex items-center gap-3 rounded-xl border border-line bg-panel-2 px-4 py-3 text-sm text-muted">
          <MailCheck className="size-4 shrink-0 text-accent" />
          Tidak ada email? Periksa folder spam, atau coba lagi beberapa menit lagi.
        </div>
        <Button variant="outline" className="w-full" onClick={() => setSent(false)}>
          Kirim ulang
        </Button>
        <p className="text-center text-sm text-muted">
          <Link className="text-fg underline-offset-4 hover:underline" href="/login">Kembali ke halaman masuk</Link>
        </p>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Lupa password" subtitle="Masukkan email akunmu. Kami kirim link untuk membuat password baru.">
      <form onSubmit={submit} className="space-y-5">
        <Field label="Email">
          <Input required autoFocus type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="kamu@email.com" />
        </Field>
        <Button variant="primary" className="w-full" loading={loading}>
          Kirim link reset
        </Button>
      </form>
      <p className="text-center text-sm text-muted">
        Ingat password? <Link className="text-fg underline-offset-4 hover:underline" href="/login">Masuk</Link>
      </p>
    </AuthLayout>
  );
}
