import type { NextConfig } from "next";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const nextConfig: NextConfig = {
  // The shared foundation ships as TypeScript source; Next compiles it with the app.
  transpilePackages: ["tekkster-foundation"],
  // The foundation is installed from the folder above (file:..), so Next must be allowed to read up to it.
  turbopack: { root: resolve(dirname(fileURLToPath(import.meta.url)), "..") },
  // Standard hardening: no other site may show these pages inside a frame (clickjacking), browsers must not
  // guess file types, and links to other sites don't reveal our addresses.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },
};

export default nextConfig;
