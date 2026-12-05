import type { MetadataRoute } from "next";

// Public devnet demo: pages may be indexed; API routes are not pages.
export default function robots(): MetadataRoute.Robots {
  return { rules: [{ userAgent: "*", allow: "/", disallow: "/api/" }], sitemap: "https://tripwire-devnet.vercel.app/sitemap.xml" };
}
