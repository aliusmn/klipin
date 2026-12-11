"use client";

import useSWR from "swr";
import { fetcher, type DesignPreset } from "./api";

/** The workspace's style presets, oldest first. */
export function usePresets(wid: string | undefined) {
  const { data, mutate } = useSWR<{ presets: DesignPreset[] }>(wid ? `/api/workspaces/${wid}/presets` : null, fetcher);
  return { presets: data?.presets, mutate };
}
