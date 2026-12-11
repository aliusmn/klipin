"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { fmtDateTime } from "@/lib/time";
import { ADMIN_MIN_PASSWORD, AdminPanel, AdminShell, useAdmin } from "@/components/AdminShell";
import { Button, Field, Input, toast } from "@/components/ui";

/** The signed-in admin's own account: profile details and password. */
export default function AdminAccountPage() {
  const { data } = useAdmin();
  const [pw, setPw] = useState({ currentPassword: "", newPassword: "" });
  const [saving, setSaving] = useState(false);

  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await api("/api/admin/me/password", { method: "POST", json: pw });
      setPw({ currentPassword: "", newPassword: "" });
      toast.ok("Password diganti. Sesi di perangkat lain sudah dikeluarkan.");
    } catch (err) {
      toast.error(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <AdminShell>
      <main className="mx-auto max-w-xl space-y-5 p-6">
        {data && (
          <AdminPanel title="Akun saya">
            <dl className="grid grid-cols-[8rem_1fr] gap-y-2 p-4 text-sm">
              <dt className="text-muted">Nama</dt>
              <dd>{data.admin.name}</dd>
              <dt className="text-muted">Email</dt>
              <dd>{data.admin.email}</dd>
              <dt className="text-muted">Admin sejak</dt>
              <dd>{fmtDateTime(data.admin.createdAt)}</dd>
            </dl>
          </AdminPanel>
        )}

        <AdminPanel title="Ganti password">
          <form onSubmit={changePassword} className="space-y-3 p-4">
            <Field label="Password saat ini">
              <Input type="password" autoComplete="current-password" required value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} />
            </Field>
            <Field label="Password baru" hint={`min. ${ADMIN_MIN_PASSWORD} karakter`}>
              <Input
                type="password"
                autoComplete="new-password"
                required
                minLength={ADMIN_MIN_PASSWORD}
                value={pw.newPassword}
                onChange={(e) => setPw({ ...pw, newPassword: e.target.value })}
              />
            </Field>
            <Button type="submit" variant="primary" loading={saving}>
              Simpan password
            </Button>
          </form>
        </AdminPanel>
      </main>
    </AdminShell>
  );
}
