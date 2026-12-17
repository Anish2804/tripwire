import { createRequire } from "module";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const here = dirname(fileURLToPath(import.meta.url));

// D104: compile globals.css into src/generated/inline-css.ts, which the root layout inlines in <head>. Done here so it
// runs before every `next dev` / `next build`, however the build is started (locally or on Vercel).
await import("./scripts/inline-css.mjs");

// scripts/lib/feed.ts and trigger.ts load these with eval("require"), which the build's file tracing cannot see, so a
// hosted build can ship without them ("Cannot find module", live 2026-12-17). Trace them here and include the files.
const root = join(here, "..");
const rootRequire = createRequire(join(root, "package.json"));
const { nodeFileTrace } = createRequire(import.meta.url)("next/dist/compiled/@vercel/nft");
const pythIds = ["@pythnetwork/pyth-solana-receiver", "@pythnetwork/solana-utils", "@coral-xyz/anchor"];
const { fileList } = await nodeFileTrace(pythIds.map((id) => rootRequire.resolve(id)), { base: root });
// The tracer starts inside each package, so it skips the package.json that Node needs to find the package by name.
const pythFiles = [...fileList, ...pythIds.map((id) => `node_modules/${id}/package.json`)].map((f) => `../${f}`);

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
    outputFileTracingIncludes: {
      "/**": ["./data/snapshot.json"],
      "/api/keeper/tick": pythFiles,
      "/api/feed/refresh": pythFiles,
      "/api/hermes/update": pythFiles,
    },
  },
};
// Dev-only: ANALYZE=1 npx next build writes bundle-analyzer treemaps. The plugin lives in ../perf (outside the app and
// its deploy); without ANALYZE=1 this config is unchanged.
const withAnalyzer = process.env.ANALYZE === "1"
  ? createRequire(join(here, "..", "perf", "package.json"))("@next/bundle-analyzer")({ enabled: true, openAnalyzer: false })
  : (c) => c;
export default withAnalyzer(nextConfig);
