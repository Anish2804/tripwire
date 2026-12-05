import { createRequire } from "module";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const here = dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // "/" serves the /trade page directly (no redirect round trip; a browser-side redirect rendered first and shifted
  // layout). Replaced by a static landing page in the UI upgrade's Phase 3.
  async rewrites() { return [{ source: "/", destination: "/trade" }]; },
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
