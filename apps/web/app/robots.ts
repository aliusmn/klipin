import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/plans";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/api/", "/w/", "/dashboard", "/verify-", "/reset-password", "/forgot-password", "/admin"] }],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
