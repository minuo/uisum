import { prisma } from "./prisma";

export interface PublicSearchItem {
  id: string;
  slug: string;
  title: string;
  summary: string;
  kind: string;
  publishedAt: Date | null;
  score?: number;
}

export interface PublicSearchInput {
  q?: string;
  format?: string;
  take?: number;
}

/**
 * 公网检索（对应文档 §4.2 与 DDL 索引）：
 * - 中文与型号子串：ILIKE 包含命中给最高权重（pg_trgm 对 2 字中文相似度偏低，单靠相似度会漏排）；
 * - 错别字/模糊容错：pg_trgm similarity(title, q)；
 * - 英文/型号 token：to_tsvector('simple', ...) @@ plainto_tsquery('simple', ...)（'simple' 必须为内联 regconfig 常量）。
 * 全程参数化绑定 q，仅 status='published' 可见。
 */
export async function searchPublishedAssets(input: PublicSearchInput): Promise<PublicSearchItem[]> {
  const q = (input.q ?? "").trim().slice(0, 100);
  const format = input.format?.trim() ?? "";
  const take = Math.min(Math.max(input.take ?? 24, 1), 50);

  if (!q) {
    const rows = await prisma.asset.findMany({
      where: { status: "published", ...(format ? { files: { some: { format } } } : {}) },
      select: { id: true, slug: true, title: true, summary: true, kind: true, publishedAt: true },
      orderBy: { publishedAt: "desc" },
      take,
    });
    return rows.map((r) => ({ ...r, id: r.id.toString() }));
  }

  const formatFilter = format ? "AND EXISTS (SELECT 1 FROM asset_files af WHERE af.asset_id = a.id AND af.format = $2)" : "";
  const rows = await prisma.$queryRawUnsafe<
    Array<{ id: bigint; slug: string; title: string; summary: string; kind: string; published_at: Date | null; score: number }>
  >(
    `
    SELECT a.id, a.slug, a.title, a.summary, a.kind, a.published_at,
      (
        CASE WHEN a.title ILIKE '%' || $1 || '%' THEN 100 ELSE 0 END +
        CASE WHEN a.slug ILIKE '%' || $1 || '%' THEN 40 ELSE 0 END +
        CASE WHEN a.summary ILIKE '%' || $1 || '%' THEN 20 ELSE 0 END +
        (similarity(a.title, $1)::float8 * 50) +
        CASE WHEN to_tsvector('simple', coalesce(a.title, '') || ' ' || coalesce(a.summary, '')) @@ plainto_tsquery('simple', $1) THEN 30 ELSE 0 END
      ) AS score
    FROM assets a
    WHERE a.status = 'published'
      ${formatFilter}
      AND (
        a.title ILIKE '%' || $1 || '%' OR
        a.summary ILIKE '%' || $1 || '%' OR
        a.slug ILIKE '%' || $1 || '%' OR
        similarity(a.title, $1) > 0.08 OR
        to_tsvector('simple', coalesce(a.title, '') || ' ' || coalesce(a.summary, '')) @@ plainto_tsquery('simple', $1)
      )
    ORDER BY score DESC, a.published_at DESC NULLS LAST
    LIMIT $${format ? 3 : 2}
    `,
    ...(format ? [q, format, take] : [q, take]),
  );

  return rows.map((r) => ({
    id: r.id.toString(),
    slug: r.slug,
    title: r.title,
    summary: r.summary,
    kind: r.kind,
    publishedAt: r.published_at,
    score: Number(r.score),
  }));
}
