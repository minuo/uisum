import type { Prisma } from "@prisma/client";

export const ADMIN_ASSET_STATUS_VALUES = ["draft", "uploaded", "validating", "reviewed", "published", "rejected", "unpublished"] as const;
export const ADMIN_ASSET_DEFAULT_LIMIT = 20;
export const ADMIN_ASSET_MAX_LIMIT = 200;

export interface AdminAssetListQuery {
  status: string;
  category: string;
  q: string;
  issue: boolean;
  page: number;
  limit: number;
}

export const DEFAULT_ADMIN_ASSET_QUERY: AdminAssetListQuery = {
  status: "",
  category: "",
  q: "",
  issue: false,
  page: 1,
  limit: ADMIN_ASSET_DEFAULT_LIMIT,
};

// 前端请求构造：空条件省略，page=1 省略（与前台 URL 约定一致）。
export function buildAdminAssetListParams(input: Partial<AdminAssetListQuery> & { slug?: string }): URLSearchParams {
  const params = new URLSearchParams();
  const status = input.status?.trim() ?? "";
  const category = input.category?.trim() ?? "";
  const q = input.q?.trim() ?? "";
  const slug = input.slug?.trim() ?? "";
  const limit = input.limit ?? ADMIN_ASSET_DEFAULT_LIMIT;
  if (status) params.set("status", status);
  if (slug) params.set("slug", slug);
  if (category) params.set("category", category);
  if (q) params.set("q", q);
  if (input.issue) params.set("issue", "1");
  if (input.page && input.page > 1) params.set("page", String(input.page));
  if (limit !== ADMIN_ASSET_DEFAULT_LIMIT || params.size === 0) params.set("limit", String(limit));
  return params;
}

function positiveInt(raw: string | null, fallback: number): number {
  if (!raw || !/^\d+$/.test(raw)) return fallback;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 1 ? n : fallback;
}

export interface ParsedAdminAssetQuery {
  status: string;
  exactSlug: string;
  category: string;
  q: string;
  issue: boolean;
  page: number;
  limit: number;
}

export function parseAdminAssetQuery(searchParams: URLSearchParams): ParsedAdminAssetQuery {
  const rawStatus = searchParams.get("status")?.trim() ?? "";
  return {
    status: (ADMIN_ASSET_STATUS_VALUES as readonly string[]).includes(rawStatus) ? rawStatus : "",
    exactSlug: searchParams.get("slug")?.trim() ?? "",
    category: searchParams.get("category")?.trim() ?? "",
    q: searchParams.get("q")?.trim() ?? "",
    issue: searchParams.get("issue") === "1",
    page: positiveInt(searchParams.get("page"), 1),
    limit: Math.min(positiveInt(searchParams.get("limit"), ADMIN_ASSET_DEFAULT_LIMIT), ADMIN_ASSET_MAX_LIMIT),
  };
}

// 基础筛选 where（不含 issue，issue 需要最新 Outbox 子查询 ID 集合，由路由层组合）。
export function buildAdminAssetBaseWhere(parsed: Pick<ParsedAdminAssetQuery, "status" | "exactSlug" | "category" | "q">): Prisma.AssetWhereInput {
  const and: Prisma.AssetWhereInput[] = [];
  if (parsed.status) and.push({ status: parsed.status });
  if (parsed.exactSlug) and.push({ slug: parsed.exactSlug });
  if (parsed.category) {
    // 选中父分类时同时命中其子分类下的资源；精确 slug 与 `${category}/` 前缀互不越界（mechanical 不会误中 mechanical2）。
    and.push({ categories: { some: { category: { OR: [{ slug: parsed.category }, { slug: { startsWith: `${parsed.category}/` } }] } } } });
  }
  if (parsed.q) {
    const q = parsed.q;
    const idMatch = /^#?\d+$/.test(q) ? Number(q.replace(/^#/, "")) : NaN;
    const or: Prisma.AssetWhereInput[] = [
      { title: { contains: q, mode: "insensitive" } },
      { slug: { contains: q, mode: "insensitive" } },
    ];
    if (Number.isSafeInteger(idMatch) && idMatch > 0) or.push({ id: BigInt(idMatch) });
    and.push({ OR: or });
  }
  return and.length > 0 ? { AND: and } : {};
}

// 后台页码窗口：始终包含首页、末页与当前页前后各 2 页，中间以省略号占位。
export function adminPaginationWindow(page: number, totalPages: number): Array<number | "ellipsis"> {
  const items: Array<number | "ellipsis"> = [];
  for (let p = 1; p <= totalPages; p += 1) {
    if (p === 1 || p === totalPages || Math.abs(p - page) <= 2) items.push(p);
    else if (items[items.length - 1] !== "ellipsis") items.push("ellipsis");
  }
  return items;
}
