"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import useSWR from "swr";
import { Captions, Scissors, Sparkles, UploadCloud } from "lucide-react";
import { api, fetcher, landingFor, PLATFORM_LABEL, PLATFORMS, type AuthProviders, type Me } from "@/lib/api";
import { Button, Field, Input, Logo, ThemeToggle, toast } from "./ui";

/** Only same-site relative paths. */
export const safeNext = (n: string | null) => (n && /^\/(?![/\\])/.test(n) ? n : null);

/** Two-column auth screen: marketing panel on the left, the form on the right. */
export function AuthLayout({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <div className="relative hidden overflow-hidden border-r border-line bg-panel lg:block">
        <div className="grain absolute inset-0 opacity-60" />
        <div className="relative flex h-full flex-col justify-between p-10">
          <Logo />
          <div className="space-y-8">
            <h1 className="max-w-md text-4xl font-semibold leading-[1.1] tracking-tight">
              Video panjang masuk, <span className="text-accent">shorts viral</span> keluar.
            </h1>
            <div className="grid max-w-md gap-3">
              {[
                { icon: <UploadCloud className="size-4" />, t: "Upload video atau tempel link YouTube" },
                { icon: <Captions className="size-4" />, t: "Transkrip otomatis Indonesia & English" },
                { icon: <Sparkles className="size-4" />, t: "AI pilih momen terbaik sesuai seleramu" },
                { icon: <Scissors className="size-4" />, t: "Potong, kasih caption, upload otomatis" },
              ].map((f) => (
                <div key={f.t} className="flex items-center gap-3 rounded-xl border border-line bg-panel-2 px-4 py-3 text-sm">
                  <span className="text-accent">{f.icon}</span>
                  {f.t}
                </div>
              ))}
            </div>
          </div>
          <p className="text-xs text-muted">{PLATFORMS.map((p) => PLATFORM_LABEL[p]).join(" · ")}</p>
        </div>
      </div>
      <div className="relative flex items-center justify-center p-6">
        <ThemeToggle className="absolute right-4 top-4" />
        <div className="w-full max-w-sm space-y-5">
          <div className="space-y-1.5">
            <div className="lg:hidden">
              <Logo />
            </div>
            <h2 className="pt-4 text-2xl font-semibold tracking-tight">{title}</h2>
            {subtitle && <p className="text-sm text-muted">{subtitle}</p>}
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" aria-hidden>
      <path fill="#EA4335" d="M12 10.2v3.9h5.5c-.2 1.3-1.6 3.8-5.5 3.8-3.3 0-6-2.7-6-6.1s2.7-6.1 6-6.1c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.2 14.6 2.2 12 2.2 6.6 2.2 2.3 6.6 2.3 12s4.3 9.8 9.7 9.8c5.6 0 9.3-3.9 9.3-9.5 0-.6-.1-1.1-.2-1.6H12z" />
    </svg>
  );
}

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  /** Invite code from a referral link; the API ignores unknown codes and existing accounts. */
  const ref = params.get("ref") ?? undefined;
  const googleQuery = new URLSearchParams({ ...(next ? { next } : {}), ...(ref ? { ref } : {}) }).toString();
  const { data: providers } = useSWR<AuthProviders>("/api/auth/providers", fetcher);
  const [loading, setLoading] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", password: "" });

  useEffect(() => {
    const err = params.get("oauth_error");
    if (err) toast.error(err);
  }, [params]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      await api(`/api/auth/${mode}`, { method: "POST", json: mode === "login" ? { email: form.email, password: form.password } : { ...form, ref } });
      const me = await api<Me>("/api/auth/me");
      router.replace(landingFor(me, next));
    } catch (err) {
      toast.error(err);
      setLoading(false);
    }
  }

  return (
    <AuthLayout
      title={mode === "login" ? "Masuk ke studio" : "Buat akun"}
      subtitle={mode === "login" ? "Lanjutkan proyek clip kamu." : "Gratis. Workspace pertama dibuat otomatis."}
    >
      {providers?.google && (
        <>
          <a href={`/api/auth/google${googleQuery ? `?${googleQuery}` : ""}`} className="block">
            <Button type="button" variant="outline" className="w-full" icon={<GoogleIcon />}>
              {mode === "login" ? "Masuk dengan Google" : "Daftar dengan Google"}
            </Button>
          </a>
          <div className="flex items-center gap-3 text-[11px] uppercase tracking-wider text-muted">
            <span className="h-px flex-1 bg-line" />
            atau
            <span className="h-px flex-1 bg-line" />
          </div>
        </>
      )}
      <form onSubmit={submit} className="space-y-5">
        {mode === "register" && (
          <Field label="Nama">
            <Input required autoComplete="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Nama kamu" />
          </Field>
        )}
        <Field label="Email">
          <Input required type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="kamu@email.com" />
        </Field>
        <Field
          label="Password"
          hint={
            mode === "register" ? (
              "min. 8 karakter"
            ) : (
              <Link href="/forgot-password" className="text-fg underline-offset-4 hover:underline">
                Lupa password?
              </Link>
            )
          }
        >
          <Input
            required
            type="password"
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            minLength={mode === "register" ? 8 : 1}
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
        </Field>
        <Button variant="primary" className="w-full" loading={loading}>
          {mode === "login" ? "Masuk" : "Daftar"}
        </Button>
      </form>
      <p className="text-center text-sm text-muted">
        {mode === "login" ? (
          <>
            Belum punya akun? <Link className="text-fg underline-offset-4 hover:underline" href={`/register${next ? `?next=${encodeURIComponent(next)}` : ""}`}>Daftar</Link>
          </>
        ) : (
          <>
            Sudah punya akun? <Link className="text-fg underline-offset-4 hover:underline" href={`/login${next ? `?next=${encodeURIComponent(next)}` : ""}`}>Masuk</Link>
          </>
        )}
      </p>
    </AuthLayout>
  );
}
