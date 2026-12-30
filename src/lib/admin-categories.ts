import { z } from "zod";
import { prisma, toJsonId } from "@/lib/prisma";

export const CATEGORY_SLUG_SEGMENT_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// slug 段约束：小写 kebab-case；保留字 page 与分类分页路由冲突（parseCategorySegments 会拒绝）
export const categorySlugSegmentSchema = z
  .string()
  .trim()
  .min(1, "slug 不能为空")
  .max(48, "slug 段最长 48 个字符")
  .regex(CATEGORY_SLUG_SEGMENT_PATTERN, "slug 仅限小写字母、数字与连字符，且不能以连字符开头或结尾")
  .refine((s) => s !== "page", "page 是分类分页保留字，不能用作 slug");

export type AdminCategoryItem = {
  id: number;
  slug: string;
  name: string;
  depth: number;
  parent_id: number | null;
  sort_order: number;
  is_visible: boolean;
  asset_count: number;
  published_count: number;
  subtree_asset_count: number;
  subtree_published_count: number;
};

type CountRow = {
  id: bigint;
  direct_all: bigint;
  direct_pub: bigint;
  sub_all: bigint;
  sub_pub: bigint;
};

/**
 * 后台分类列表：按 parent_id / sort_order 组织，附带后端 SQL 去重统计的真实计数
 * （asset_count 为直接挂载去重数；subtree_* 为自身 + 直接子分类子树去重数）。
 */
export async function loadAdminCategoryItems(): Promise<AdminCategoryItem[]> {
  const [rows, counts] = await Promise.all([
    prisma.category.findMany({ orderBy: [{ sortOrder: "asc" }, { id: "asc" }] }),
    prisma.$queryRaw<CountRow[]>`
      WITH direct AS (
        SELECT ac.category_id,
               COUNT(DISTINCT ac.asset_id)::bigint AS all_cnt,
               COUNT(DISTINCT ac.asset_id) FILTER (WHERE a.status = 'published')::bigint AS pub_cnt
        FROM asset_categories ac
        JOIN assets a ON a.id = ac.asset_id
        GROUP BY ac.category_id
      ),
      sub AS (
        SELECT p.id AS pid,
               COUNT(DISTINCT ac.asset_id)::bigint AS all_cnt,
               COUNT(DISTINCT ac.asset_id) FILTER (WHERE a.status = 'published')::bigint AS pub_cnt
        FROM categories p
        JOIN categories c ON c.id = p.id OR c.parent_id = p.id
        JOIN asset_categories ac ON ac.category_id = c.id
        JOIN assets a ON a.id = ac.asset_id
        GROUP BY p.id
      )
      SELECT c.id,
             COALESCE(d.all_cnt, 0) AS direct_all,
             COALESCE(d.pub_cnt, 0) AS direct_pub,
             COALESCE(s.all_cnt, 0) AS sub_all,
             COALESCE(s.pub_cnt, 0) AS sub_pub
      FROM categories c
      LEFT JOIN direct d ON d.category_id = c.id
      LEFT JOIN sub s ON s.pid = c.id
    `,
  ]);
  const countMap = new Map(counts.map((c) => [c.id.toString(), c]));
  return rows.map((c) => {
    const m = countMap.get(c.id.toString());
    return {
      id: toJsonId(c.id),
      slug: c.slug,
      name: c.name,
      depth: c.depth,
      parent_id: c.parentId === null ? null : toJsonId(c.parentId),
      sort_order: c.sortOrder,
      is_visible: c.isVisible,
      asset_count: Number(m?.direct_all ?? 0),
      published_count: Number(m?.direct_pub ?? 0),
      subtree_asset_count: Number(m?.sub_all ?? 0),
      subtree_published_count: Number(m?.sub_pub ?? 0),
    };
  });
}
