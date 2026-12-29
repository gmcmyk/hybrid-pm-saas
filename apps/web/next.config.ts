import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

// 127.0.0.1 rather than localhost: the API listens on IPv4 only.
const apiUrl = process.env.API_URL ?? "http://127.0.0.1:3001";

const config: NextConfig = {
  outputFileTracingRoot: fileURLToPath(new URL("../..", import.meta.url)),
  // AI agents can take minutes, and the proxy gives up after 30 seconds by default.
  experimental: { proxyTimeout: 5 * 60_000 },
  rewrites: async () => [{ source: "/api/backend/:path*", destination: `${apiUrl}/api/:path*` }],
};

export default config;
