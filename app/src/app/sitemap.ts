import type { MetadataRoute } from "next";

const BASE = "https://tripwire-devnet.vercel.app";
export default function sitemap(): MetadataRoute.Sitemap {
  return ["", "/trade", "/positions", "/guard", "/proof"].map((p) => ({ url: BASE + p }));
}
