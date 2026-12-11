"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { cn, toast } from "./ui";

/**
 * "Sertakan sumber" checkbox of a clip: when on, the credit for the source video(s) is added to the end of the post
 * caption. Hidden when there is nothing to credit (uploads, AI series).
 */
export function SourceCreditToggle({ clipId, enabled, credit, onChanged }: { clipId: string; enabled: boolean; credit: string | null; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  if (!credit) return null;

  async function set(creditSource: boolean) {
    setBusy(true);
    try {
      await api(`/api/clips/${clipId}`, { method: "PATCH", json: { creditSource } });
      onChanged();
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-1.5 rounded-lg border border-line bg-panel-2 p-2.5">
      <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
        <input type="checkbox" className="size-3.5 accent-[var(--accent)]" checked={enabled} disabled={busy} onChange={(e) => set(e.target.checked)} />
        Sertakan sumber di caption
      </label>
      <p className={cn("whitespace-pre-line break-all text-[11px] text-muted", !enabled && "line-through opacity-60")}>{credit}</p>
    </div>
  );
}
