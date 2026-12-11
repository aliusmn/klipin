"use client";

import { useState } from "react";
import useSWR from "swr";
import { Plus } from "lucide-react";
import { api, fetcher, type Admin } from "@/lib/api";
import { fmtDateTime } from "@/lib/time";
import { ADMIN_MIN_PASSWORD, AdminPanel, AdminShell, useAdmin } from "@/components/AdminShell";
import { Badge, Button, Field, Input, toast } from "@/components/ui";

/** Admin management: every admin has the same access; anyone can add or remove others (not themselves). */
export default function AdminUsersPage() {
  const { data: me } = useAdmin();
  const { data, mutate } = useSWR<{ admins: Admin[] }>("/api/admin/admins", fetcher);
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [adding, setAdding] = useState(false);

  async function addAdmin(e: React.FormEvent) {
    e.preventDefault();
    setAdding(true);
    try {
      await api("/api/admin/admins", { method: "POST", json: form });
      setForm({ name: "", email: "", password: "" });
      mutate();
      toast.ok("Admin ditambahkan. Berikan password-nya lewat jalur aman.");
    } catch (err) {
      toast.error(err);
    } finally {
      setAdding(false);
    }
  }

  async function removeAdmin(a: Admin) {
    if (!confirm(`Hapus admin ${a.email}? Sesinya langsung berakhir.`)) return;
    try {
      await api(`/api/admin/admins/${a.id}`, { method: "DELETE" });
      mutate();
    } catch (err) {
      toast.error(err);
    }
  }

  return (
    <AdminShell>
      <main className="mx-auto max-w-3xl space-y-5 p-6">
        <AdminPanel title={`Admin (${data?.admins.length ?? "…"})`}>
          <div className="divide-y divide-line text-sm">
            {data?.admins.map((a) => (
              <div key={a.id} className="flex items-center gap-3 px-4 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 truncate">
                    {a.name} {a.id === me?.admin.id && <Badge>kamu</Badge>}
                  </p>
                  <p className="truncate text-[11px] text-muted">
                    {a.email} · login terakhir {a.lastLoginAt ? fmtDateTime(a.lastLoginAt) : "belum pernah"}
                  </p>
                </div>
                {a.id !== me?.admin.id && (
                  <Button size="xs" variant="ghost" onClick={() => removeAdmin(a)}>
                    Hapus
                  </Button>
                )}
              </div>
            ))}
          </div>
        </AdminPanel>

        <AdminPanel title="Tambah admin">
          <form onSubmit={addAdmin} className="grid gap-3 p-4 sm:grid-cols-3">
            <Field label="Nama">
              <Input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </Field>
            <Field label="Email">
              <Input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </Field>
            <Field label="Password awal" hint={`min. ${ADMIN_MIN_PASSWORD} karakter`}>
              <Input type="password" autoComplete="new-password" required minLength={ADMIN_MIN_PASSWORD} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
            </Field>
            <div className="sm:col-span-3">
              <Button type="submit" variant="primary" loading={adding} icon={<Plus className="size-3.5" />}>
                Tambah admin
              </Button>
            </div>
          </form>
        </AdminPanel>

      </main>
    </AdminShell>
  );
}
