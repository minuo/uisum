import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import whitelist from "../../../config/facet-whitelist.json";

export const dynamic = "force-dynamic";

export async function GET() {
  const base = env.PUBLIC_BASE_URL.replace(/\/$/, "");

  // 分类只收录可见且"自身或可见子分类下有已上架资源"的分类路径（父级按子树去重计数）。
  const counts = await prisma.$queryRaw<Array<{ slug: string; cnt: bigint }>>`
    SELECT p.slug, COUNT(DISTINCT a.id) AS cnt
    FROM categories p
    JOIN categories c ON (c.id = p.id OR c.parent_id = p.id) AND c.is_visible = TRUE
    JOIN asset_categories ac ON ac.category_id = c.id
    JOIN assets a ON a.id = ac.asset_id AND a.status = 'published'
    WHERE p.is_visible = TRUE
    GROUP BY p.slug
  `;
  const categorySlugs = new Set<string>();
  for (const row of counts) {
    if (Number(row.cnt) > 0) categorySlugs.add(row.slug);
  }

  // facet 落地页只收录白名单内、且当前确有已上架对应格式资源的路径；下架最后一个资源即移除。
  const activeLanding = [];
  for (const lp of whitelist.landing_pages) {
    const format = lp.filter.replace("formats = ", "");
    const count = await prisma.asset.count({ where: { status: "published", files: { some: { format } } } });
    if (count > 0) activeLanding.push(`${base}${lp.path}`);
  }

  const locs = [
    `${base}/`,
    ...[...categorySlugs].sort().map((slug) => `${base}/categories/${slug}/`),
    ...activeLanding,
  ];
  const entries = [...new Set(locs)].map((loc) => `  <url><loc>${loc}</loc></url>`);
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join("\n")}\n</urlset>\n`;
  return new Response(xml, {
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=300" },
  });
}
