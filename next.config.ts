import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // URL 契约：全站带尾斜杠，与 canonical / sitemap 一致；动态端点可跟随 308 或直接带尾斜杠访问
  trailingSlash: true,
  output: "standalone",
  reactStrictMode: true,
  outputFileTracingRoot: process.cwd(),
  serverExternalPackages: ["bullmq"],
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
        ],
      },
    ];
  },
};

export default nextConfig;
