"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { api, landingFor, type Me } from "@/lib/api";
import { Spinner } from "@/components/ui";

export default function Dashboard() {
  const router = useRouter();
  useEffect(() => {
    api<Me>("/api/auth/me")
      .then((me) => router.replace(landingFor(me)))
      .catch(() => router.replace("/login"));
  }, [router]);
  return (
    <div className="flex h-screen items-center justify-center">
      <Spinner />
    </div>
  );
}
