import type { MetadataRoute } from "next";
import { BASE_PATH, withBase } from "@/lib/base-path";

export default function robots(): MetadataRoute.Robots {
  const base = (process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/$/, "");
  return {
    // Only the landing page is public; everything else is a private, signed-in app.
    rules: [{ userAgent: "*", allow: [`${BASE_PATH}/$`, withBase("/login")], disallow: ["/api/", "/dashboard", "/trades", "/calendar", "/journal", "/notebook", "/settings", "/accounts"].map(withBase) }],
    ...(base ? { sitemap: `${base}/sitemap.xml` } : {}),
  };
}
