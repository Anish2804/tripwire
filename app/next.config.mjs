import { createRequire } from "module";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const here = dirname(fileURLToPath(import.meta.url));

// D104: compile globals.css into src/generated/inline-css.ts, which the root layout inlines in <head>. Done here so it
// runs before every `next dev` / `next build`, however the build is started (locally or on Vercel).
await import("./scripts/inline-css.mjs");

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The heading font uses font-display: optional, so it must come from cache on every view after the first.
  // Without this, Vercel serves public/ files with max-age=0 and each view revalidates (D113). Rename the file to change it.
  async headers() {
    return [{ source: "/fonts/:file*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] }];
  },
  experimental: {
    // shared protocol code lives in ../scripts/lib (one source of truth with the keeper and tests)
    externalDir: true,
    // CommonJS-only packages (Phase 0 A22): load with Node's require at runtime, do not bundle
    serverComponentsExternalPackages: ["@pythnetwork/pyth-solana-receiver", "@pythnetwork/solana-utils", "@coral-xyz/anchor"],
    // Hosted builds: trace files from the repo root (scripts/lib, deployments/) and ship the SNAPSHOT file,
    // which is read at runtime with fs (not imported).
    outputFileTracingRoot: join(here, ".."),
    outputFileTracingIncludes: { "/**": ["./data/snapshot.json"] },
  },
};
// Dev-only: ANALYZE=1 npx next build writes bundle-analyzer treemaps. The plugin lives in ../perf (outside the app and
// its deploy); without ANALYZE=1 this config is unchanged.
const withAnalyzer = process.env.ANALYZE === "1"
  ? createRequire(join(here, "..", "perf", "package.json"))("@next/bundle-analyzer")({ enabled: true, openAnalyzer: false })
  : (c) => c;
export default withAnalyzer(nextConfig);
