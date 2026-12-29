import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET() {
  const base = env.PUBLIC_BASE_URL.replace(/\/$/, "");
  const assets = await prisma.asset.findMany({
    where: { status: "published" },
    select: { slug: true, publishedAt: true },
    orderBy: { publishedAt: "desc" },
  });
  const entries = assets.map((a) =>
    `  <url><loc>${base}/assets/${a.slug}/</loc><lastmod>${(a.publishedAt ?? new Date()).toISOString()}</lastmod></url>`,
  );
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join("\n")}\n</urlset>\n`;
  return new Response(xml, {
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=300" },
  });
}
