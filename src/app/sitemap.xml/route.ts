import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

// B4-05 / 11.4：sitemap index，按类型分块；lastmod 用真实发布时间。
export async function GET() {
  const base = env.PUBLIC_BASE_URL.replace(/\/$/, "");
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap><loc>${base}/sitemap-static.xml</loc></sitemap>
  <sitemap><loc>${base}/sitemap-assets.xml</loc></sitemap>
  <sitemap><loc>${base}/sitemap-categories.xml</loc></sitemap>
</sitemapindex>
`;
  return new Response(xml, {
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=300" },
  });
}
