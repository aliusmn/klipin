"use client";

import useSWR from "swr";
import { fetcher, isWorking, type Project } from "./api";

/** The workspace's Gallery (every imported video, newest first), refreshed while any is still importing. */
export function useVideos(wid: string) {
  const { data, mutate } = useSWR<{ videos: Project[] }>(`/api/workspaces/${wid}/videos`, fetcher, {
    refreshInterval: (d) => (d?.videos.some((v) => isWorking(v.status)) ? 2500 : 0),
  });
  return { videos: data?.videos, mutate };
}
