import { prisma } from "./prisma";

export interface CategoryNavNode {
  id: bigint;
  slug: string;
  name: string;
  depth: number;
  sortOrder: number;
  count: number;
  children: CategoryNavNode[];
}

/**
 * 分类树 + 已上架资源计数（父级计数为其子树内去重后的已上架资源数）。
 * 供首页分类导览、分类页子分类胶囊与后台/筛选共用。
 */
export async function loadCategoryNavTree(): Promise<CategoryNavNode[]> {
  const [categories, subtreeCounts] = await Promise.all([
    prisma.category.findMany({ where: { isVisible: true }, orderBy: [{ depth: "asc" }, { sortOrder: "asc" }, { id: "asc" }] }),
    // 分类 slug 最多两段，父级计数为其可见子树（自身 + 可见直接子分类）内去重后的已上架资源数。
    // 不可见分类不出现在 categories 列表中，其下级子树也不会从根节点遍历到（整棵隐藏子树一并从前台导航隐藏）。
    prisma.$queryRaw<Array<{ slug: string; cnt: bigint }>>`
      SELECT p.slug, COUNT(DISTINCT a.id)::bigint AS cnt
      FROM categories p
      JOIN categories c ON (c.id = p.id OR c.parent_id = p.id) AND c.is_visible = TRUE
      LEFT JOIN asset_categories ac ON ac.category_id = c.id
      LEFT JOIN assets a ON a.id = ac.asset_id AND a.status = 'published'
      WHERE p.is_visible = TRUE
      GROUP BY p.slug
    `,
  ]);
  const cntMap = new Map(subtreeCounts.map((r) => [r.slug, Number(r.cnt)]));

  const byParent = new Map<string | null, typeof categories>();
  for (const c of categories) {
    const key = c.parentId ? c.parentId.toString() : null;
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key)!.push(c);
  }
  const build = (parentKey: string | null): CategoryNavNode[] =>
    (byParent.get(parentKey) ?? []).map((c) => ({
      id: c.id,
      slug: c.slug,
      name: c.name,
      depth: c.depth,
      sortOrder: c.sortOrder,
      count: cntMap.get(c.slug) ?? 0,
      children: build(c.id.toString()),
    }));

  return build(null);
}

export async function loadPublishedFormatCounts(): Promise<Array<{ format: string; count: number }>> {
  const rows = await prisma.$queryRaw<Array<{ format: string; cnt: bigint }>>`
    SELECT af.format, COUNT(DISTINCT af.asset_id)::bigint AS cnt
    FROM asset_files af
    JOIN assets a ON a.id = af.asset_id
    WHERE a.status = 'published'
    GROUP BY af.format
    ORDER BY cnt DESC, af.format ASC
  `;
  return rows.map((r) => ({ format: r.format.toLowerCase(), count: Number(r.cnt) })).filter((r) => r.count > 0);
}
