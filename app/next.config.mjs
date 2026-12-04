import { dirname, join } from "path";
import { fileURLToPath } from "url";

const here = dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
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
export default nextConfig;
