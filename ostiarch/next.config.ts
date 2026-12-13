import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The shared foundation ships as TypeScript source; Next compiles it with the app.
  transpilePackages: ["tekkster-foundation"],
  // Old addresses (before 0.8.0): the App settings tab lived at /apps. Next keeps the query string, so
  // /apps?app=palimpath lands on /settings?app=palimpath. Not permanent: browsers must not remember it forever.
  // test/ostiarch-redirects.test.ts pins these two rules.
  async redirects() {
    return [
      { source: "/apps", destination: "/settings", permanent: false },
      { source: "/apps/:rest*", destination: "/settings/:rest*", permanent: false },
    ];
  },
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
          // Always HTTPS, remembered 2 years, for tekkster.works AND every sub-address — even ones this browser
          // hasn't visited yet, because the shared sign-in cookie reaches them (tekkster-foundation/cookie).
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
        ],
      },
    ];
  },
};

export default nextConfig;
