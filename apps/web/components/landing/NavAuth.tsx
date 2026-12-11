"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

/** Swaps the login buttons for "Buka dashboard" when a session exists (the page itself stays static for SEO). */
export function NavAuth() {
  const [loggedIn, setLoggedIn] = useState(false);
  useEffect(() => {
    fetch("/api/auth/me", { credentials: "include" })
      .then((r) => setLoggedIn(r.ok))
      .catch(() => {});
  }, []);

  if (loggedIn) {
    return (
      <Link href="/dashboard" className="inline-flex h-9 items-center rounded-xl bg-fg px-4 text-sm font-semibold text-bg transition hover:opacity-90">
        Buka dashboard
      </Link>
    );
  }
  return (
    <div className="flex items-center gap-2">
      <Link href="/login" className="hidden h-9 items-center rounded-xl px-3 text-sm font-medium text-muted transition hover:text-fg sm:inline-flex">
        Masuk
      </Link>
      <Link href="/register" className="inline-flex h-9 items-center rounded-xl bg-accent px-4 text-sm font-semibold text-white transition hover:brightness-110">
        Coba gratis
      </Link>
    </div>
  );
}
