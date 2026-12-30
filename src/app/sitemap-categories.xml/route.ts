import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import whitelist from "../../../config/facet-whitelist.json";

export const dynamic = "force-dynamic";

export async function GET() {
  const base = env.PUBLIC_BASE_URL.replace(/\/$/, "");

  // 分类只收录"自身或子分类下有已上架资源"且真实存在的分类路径（含真实存在的父级路径）。
  const [counts, allCategories] = await Promise.all([
    prisma.$queryRaw<Array<{ slug: string; cnt: bigint }>>`
      SELECT c.slug, COUNT(DISTINCT a.id) AS cnt
      FROM categories c
      JOIN asset_categories ac ON ac.category_id = c.id
      JOIN assets a ON a.id = ac.asset_id AND a.status = 'published'
      GROUP BY c.slug
    `,
    prisma.category.findMany({ select: { slug: true } }),
  ]);
  const existingSlugs = new Set(allCategories.map((c) => c.slug));
  const categorySlugs = new Set<string>();
  for (const row of counts) {
    if (Number(row.cnt) <= 0) continue;
    categorySlugs.add(row.slug);
    const parent = row.slug.split("/")[0];
    if (parent && parent !== row.slug && existingSlugs.has(parent)) categorySlugs.add(parent);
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
