import type { NextConfig } from "next";
import { BASE_PATH } from "./src/lib/base-path";

const nextConfig: NextConfig = {
  // Served at https://mahbub.me/journal; see src/lib/base-path.ts.
  basePath: BASE_PATH,
  cacheComponents: true,
  partialPrefetching: true,
  // The MetaApi SDK uses Node-only websocket code; keep it out of the bundle.
  serverExternalPackages: ["metaapi.cloud-sdk"],
  // Ship the EA source with the download route.
  outputFileTracingIncludes: { "/api/ea/download": ["./mql5/**"] },
  poweredByHeader: false,
  async redirects() {
    // The domain root has no site of its own yet: send visitors to the journal.
    return [{ source: "/", destination: BASE_PATH, basePath: false, permanent: false }];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
        ],
      },
    ];
  },
  experimental: {
    // MT5 history reports are UTF-16 HTML and can be several MB.
    serverActions: { bodySizeLimit: "10mb" },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
