import useSWR from "swr";
import { fetcher, type AiTier, type WorkspaceDetail } from "./api";

/**
 * The AI the workspace's AI actions run on (same rule as the API: the plan decides what the setting can use) and
 * whether credits are billed at all; null while loading.
 */
export function useAiMode(wid: string) {
  const { data } = useSWR<WorkspaceDetail>(`/api/workspaces/${wid}`, fetcher);
  if (!data) return null;
  const { workspace, ai } = data;
  const mode: AiTier | "byok" =
    workspace.aiMode === "byok" && ai.byokAllowed ? "byok" : workspace.aiTier === "premium" && ai.premiumAllowed ? "premium" : "standard";
  return { mode, billing: ai.billing };
}

/** Whether AI actions cost credits in this workspace: billing is on and the workspace is not on its own key. */
export function useAiCharged(wid: string) {
  const ai = useAiMode(wid);
  return !!ai && ai.billing && ai.mode !== "byok";
}
