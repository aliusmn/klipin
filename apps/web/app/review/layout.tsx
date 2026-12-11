import type { Metadata } from "next";
import type { ReactNode } from "react";

/** Review links carry a secret token: keep them out of search engines and out of Referer headers. */
export const metadata: Metadata = {
  title: "Review clip",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function ReviewLayout({ children }: { children: ReactNode }) {
  return children;
}
