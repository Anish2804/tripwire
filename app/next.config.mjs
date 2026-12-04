/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    // shared protocol code lives in ../scripts/lib (one source of truth with the keeper and tests)
    externalDir: true,
    // CommonJS-only packages (Phase 0 A22): load with Node's require at runtime, do not bundle
    serverComponentsExternalPackages: ["@pythnetwork/pyth-solana-receiver", "@pythnetwork/solana-utils", "@coral-xyz/anchor"],
  },
};
export default nextConfig;
