import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import whitelist from "../../../config/facet-whitelist.json";

export const dynamic = "force-dynamic";

export async function GET() {
  const base = env.PUBLIC_BASE_URL.replace(/\/$/, "");
  const categories = await prisma.category.findMany({ select: { slug: true } });
  const locs = [
    `${base}/`,
    ...categories.map((c) => `${base}/categories/${c.slug}/`),
    ...whitelist.landing_pages.map((lp) => `${base}${lp.path}`),
  ];
  const entries = [...new Set(locs)].map((loc) => `  <url><loc>${loc}</loc></url>`);
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join("\n")}\n</urlset>\n`;
  return new Response(xml, {
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=300" },
  });
}
