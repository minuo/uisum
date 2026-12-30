import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { escapeLikePattern, tokenizeSearchQuery } from "./search-tokens";
import { NOMINAL_SIZE_PATTERN, PRESSURE_RATING_PATTERN } from "./spec-facets";

export interface PublicSearchItem {
  id: string;
  slug: string;
  title: string;
  summary: string;
  kind: string;
  publishedAt: Date | null;
  score?: number;
}

export interface PublicBrowseItem extends PublicSearchItem {
  formats: string[];
  downloads: number;
}

export interface PublicSearchInput {
  q?: string;
  format?: string;
  take?: number;
}

export interface PublicBrowseQueryInput {
  q?: string;
  format?: string;
  categorySlug?: string;
  /** 工程规格筛选：公称压力（如 PN16，匹配 meta.specs.pressure_rating） */
  pressureRating?: string;
  /** 工程规格筛选：公称尺寸（如 DN50 / M12，匹配 meta.specs.nominal_size） */
  nominalSize?: string;
  sort?: "newest" | "title" | "relevance";
  take?: number;
  skip?: number;
}

const FORMAT_PATTERN = /^[a-z0-9]{1,12}$/;

// 批量补全资源可用格式列表与累计下载次数，避免 N+1 查询。
async function attachFormats(items: PublicSearchItem[]): Promise<PublicBrowseItem[]> {
  if (items.length === 0) return [];
  const ids = items.map((i) => BigInt(i.id));
  const [rows, downloadGroups] = await Promise.all([
    prisma.assetFile.findMany({
      where: { assetId: { in: ids } },
      select: { assetId: true, format: true },
    }),
    prisma.downloadLog.groupBy({
      by: ["assetId"],
      where: { assetId: { in: ids } },
      _count: { _all: true },
    }),
  ]);
  const byAsset = new Map<string, Set<string>>();
  for (const r of rows) {
    const key = r.assetId.toString();
    if (!byAsset.has(key)) byAsset.set(key, new Set());
    byAsset.get(key)!.add(r.format.toLowerCase());
  }
  const downloadsByAsset = new Map(downloadGroups.map((g) => [g.assetId.toString(), g._count._all]));
  return items.map((i) => ({
    ...i,
    formats: [...(byAsset.get(i.id) ?? [])].sort(),
    downloads: downloadsByAsset.get(i.id) ?? 0,
  }));
}

/**
 * 前台通用已上架资源检索：支持关键词相关性、格式、分类子树聚合、分页与真实 total。
 * - 仅 status='published' 可见；
 * - categorySlug 同时命中自身与其下二级分类（slug = X OR slug LIKE 'X/%'）；
 * - 多关键词按空格/标点切词后逐词 AND（词序无关，可在不同字段命中），标题/型号子串权重最高、tags 精确命中次之，pg_trgm 与 tsvector('simple') 补充排序。
 */
export async function queryPublicAssets(input: PublicBrowseQueryInput): Promise<{ items: PublicBrowseItem[]; total: number }> {
  const q = (input.q ?? "").trim().slice(0, 100);
  const tokens = tokenizeSearchQuery(q);
  const format = (input.format ?? "").trim().toLowerCase();
  const categorySlug = (input.categorySlug ?? "").trim();
  const pressureRating = (input.pressureRating ?? "").trim();
  const nominalSize = (input.nominalSize ?? "").trim();
  const hasPressureFilter = PRESSURE_RATING_PATTERN.test(pressureRating);
  const hasSizeFilter = NOMINAL_SIZE_PATTERN.test(nominalSize);
  const sort = input.sort ?? (tokens.length > 0 ? "relevance" : "newest");
  const take = Math.min(Math.max(input.take ?? 24, 1), 60);
  const skip = Math.max(input.skip ?? 0, 0);

  if (tokens.length === 0) {
    const specAnd: Prisma.AssetWhereInput[] = [];
    if (hasPressureFilter) specAnd.push({ meta: { path: ["specs", "pressure_rating"], equals: pressureRating } });
    if (hasSizeFilter) specAnd.push({ meta: { path: ["specs", "nominal_size"], equals: nominalSize } });
    const where: Prisma.AssetWhereInput = {
      status: "published",
      ...(format && FORMAT_PATTERN.test(format) ? { files: { some: { format } } } : {}),
      ...(categorySlug
        ? { categories: { some: { category: { OR: [{ slug: categorySlug }, { slug: { startsWith: `${categorySlug}/` } }] } } } }
        : {}),
      ...(specAnd.length > 0 ? { AND: specAnd } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.asset.findMany({
        where,
        select: { id: true, slug: true, title: true, summary: true, kind: true, publishedAt: true },
        orderBy: sort === "title" ? [{ title: "asc" }, { publishedAt: "desc" }] : { publishedAt: "desc" },
        skip,
        take,
      }),
      prisma.asset.count({ where }),
    ]);
    const mapped: PublicSearchItem[] = rows.map((r) => ({ ...r, id: r.id.toString() }));
    return { items: await attachFormats(mapped), total };
  }

  // 参数位置动态分配，全部绑定传值（$1 恒为整串 q，供整串 trigram/tsvector 加权使用）
  const params: Array<string | number> = [q];
  const nextParam = (val: string | number) => {
    params.push(val);
    return `$${params.length}`;
  };
  const conditions: string[] = ["a.status = 'published'"];
  if (format && FORMAT_PATTERN.test(format)) {
    const p = nextParam(format);
    conditions.push(`EXISTS (SELECT 1 FROM asset_files af WHERE af.asset_id = a.id AND af.format = ${p})`);
  }
  if (categorySlug && /^[a-z0-9/-]{1,120}$/.test(categorySlug)) {
    const p1 = nextParam(categorySlug);
    const p2 = nextParam(`${categorySlug}/%`);
    conditions.push(`EXISTS (SELECT 1 FROM asset_categories ac JOIN categories c ON c.id = ac.category_id WHERE ac.asset_id = a.id AND (c.slug = ${p1} OR c.slug LIKE ${p2}))`);
  }
  if (hasPressureFilter) {
    conditions.push(`a.meta #>> '{specs,pressure_rating}' = ${nextParam(pressureRating)}`);
  }
  if (hasSizeFilter) {
    conditions.push(`a.meta #>> '{specs,nominal_size}' = ${nextParam(nominalSize)}`);
  }
  // 多关键词 AND：每个词都须在标题/摘要/slug/标签中命中子串（词序无关），不同词可分布在不同字段。
  const scoreParts: string[] = [];
  for (const token of tokens) {
    const likeP = nextParam(`%${escapeLikePattern(token)}%`);
    const rawP = nextParam(token);
    conditions.push(`(
      a.title ILIKE ${likeP} ESCAPE '\\' OR
      a.summary ILIKE ${likeP} ESCAPE '\\' OR
      a.slug ILIKE ${likeP} ESCAPE '\\' OR
      EXISTS (SELECT 1 FROM unnest(a.tags) t WHERE t ILIKE ${likeP} ESCAPE '\\')
    )`);
    scoreParts.push(`(
      CASE WHEN a.title ILIKE ${likeP} ESCAPE '\\' THEN 100 ELSE 0 END +
      CASE WHEN a.slug ILIKE ${likeP} ESCAPE '\\' THEN 40 ELSE 0 END +
      CASE WHEN a.summary ILIKE ${likeP} ESCAPE '\\' THEN 20 ELSE 0 END +
      CASE WHEN EXISTS (SELECT 1 FROM unnest(a.tags) t WHERE lower(t) = lower(${rawP})) THEN 60 ELSE 0 END
    )`);
  }

  const scoreExpr = `(
    ${scoreParts.join(" + ")} +
    (similarity(a.title, $1)::float8 * 50) +
    CASE WHEN to_tsvector('simple', coalesce(a.title, '') || ' ' || coalesce(a.summary, '')) @@ plainto_tsquery('simple', $1) THEN 30 ELSE 0 END
  )`;
  const orderBy = sort === "title" ? "a.title ASC, a.published_at DESC NULLS LAST" : "score DESC, a.published_at DESC NULLS LAST";
  const takeP = nextParam(take);
  const skipP = nextParam(skip);

  const rows = await prisma.$queryRawUnsafe<
    Array<{ id: bigint; slug: string; title: string; summary: string; kind: string; published_at: Date | null; score: number; total_count: number }>
  >(
    `
    SELECT a.id, a.slug, a.title, a.summary, a.kind, a.published_at,
      ${scoreExpr} AS score,
      COUNT(*) OVER()::int AS total_count
    FROM assets a
    WHERE ${conditions.join("\n      AND ")}
    ORDER BY ${orderBy}
    LIMIT ${takeP} OFFSET ${skipP}
    `,
    ...params,
  );

  // 当请求页超出范围返回 0 行时窗口函数也为空，补一次精确 count。
  let total = rows[0]?.total_count ?? 0;
  if (rows.length === 0 && skip > 0) {
    total = (await queryPublicAssets({ ...input, skip: 0, take: 1 })).total;
  }

  const mapped: PublicSearchItem[] = rows.map((r) => ({
    id: r.id.toString(),
    slug: r.slug,
    title: r.title,
    summary: r.summary,
    kind: r.kind,
    publishedAt: r.published_at,
    score: Number(r.score),
  }));
  return { items: await attachFormats(mapped), total };
}

/**
 * 公网 API 检索兼容入口（契约返回字段不含 formats/downloads，供 GET /api/search/ 使用）。
 */
export async function searchPublishedAssets(input: PublicSearchInput): Promise<PublicSearchItem[]> {
  const { items } = await queryPublicAssets({ q: input.q, format: input.format, take: input.take ?? 24 });
  return items.map(({ formats: _formats, downloads: _downloads, ...rest }) => rest);
}
