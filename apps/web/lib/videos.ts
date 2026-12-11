"use client";

import useSWR from "swr";
import { fetcher, type Project } from "./api";

/** Still being downloaded, processed or transcribed. */
export const isImporting = (v: Project) => v.status !== "ready" && v.status !== "failed";

/** The workspace's Gallery (every imported video, newest first), refreshed while any is still importing. */
export function useVideos(wid: string) {
  const { data, mutate } = useSWR<{ videos: Project[] }>(`/api/workspaces/${wid}/videos`, fetcher, {
    refreshInterval: (d) => (d?.videos.some(isImporting) ? 2500 : 0),
  });
  return { videos: data?.videos, mutate };
}
