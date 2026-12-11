"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { CheckCircle2, XCircle } from "lucide-react";
import { api } from "@/lib/api";
import { AuthLayout } from "@/components/AuthForm";
import { Button, Spinner } from "@/components/ui";

export default function VerifyEmailPage() {
  return (
    <Suspense>
      <VerifyEmail />
    </Suspense>
  );
}

function VerifyEmail() {
  const token = useSearchParams().get("token") ?? "";
  const [state, setState] = useState<{ status: "loading" | "ok" | "error"; msg?: string }>({ status: "loading" });
  const started = useRef(false);

  useEffect(() => {
    // Tokens are single-use: guard against React strict-mode double effects.
    if (started.current) return;
    started.current = true;
    if (!token) return setState({ status: "error", msg: "Link verifikasi tidak lengkap." });
    api("/api/auth/verify-email", { method: "POST", json: { token } })
      .then(() => setState({ status: "ok" }))
      .catch((e: Error) => setState({ status: "error", msg: e.message }));
  }, [token]);

  if (state.status === "loading") {
    return (
      <AuthLayout title="Memverifikasi email…">
        <div className="flex justify-center py-6">
          <Spinner />
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title={state.status === "ok" ? "Email terverifikasi" : "Verifikasi gagal"}
      subtitle={state.status === "ok" ? "Terima kasih, email kamu sudah dikonfirmasi." : state.msg}
    >
      <div className="flex justify-center py-2">
        {state.status === "ok" ? <CheckCircle2 className="size-10 text-ok" /> : <XCircle className="size-10 text-bad" />}
      </div>
      {state.status === "error" && (
        <p className="text-center text-sm text-muted">Masuk lalu kirim ulang email verifikasi dari banner di atas aplikasi atau halaman Akun.</p>
      )}
      <Link href="/" className="block">
        <Button variant="primary" className="w-full">Buka studio</Button>
      </Link>
    </AuthLayout>
  );
}
