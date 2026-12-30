import { z } from "zod";
import { authorizeAdmin } from "@/lib/admin-auth";
import {
  categorySlugSegmentSchema,
  loadAdminCategoryItems,
} from "@/lib/admin-categories";
import { apiError, apiOk, withApiErrorBoundary } from "@/lib/http";
import { prisma, toJsonId } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  name: z.string().trim().min(1, "分类名称不能为空").max(40, "分类名称最长 40 个字符"),
  slug: categorySlugSegmentSchema,
  parent_id: z.number().int().positive().nullable().optional(),
  is_visible: z.boolean().optional().default(true),
});

export const GET = withApiErrorBoundary(async (request: Request) => {
  const denied = authorizeAdmin(request);
  if (denied) return denied;
  return apiOk(request, { items: await loadAdminCategoryItems() });

});

// 新建一级或二级分类：二级 slug 只传末段，完整 slug 自动拼为 parentSlug/segment；新建后排在同级末尾。
export const POST = withApiErrorBoundary(async (request: Request) => {
  const denied = authorizeAdmin(request);
  if (denied) return denied;
  const raw = await request.json().catch(() => null);
  if (raw && typeof raw === "object" && ("depth" in raw || "sort_order" in raw)) {
    return apiError(request, 400, "CATEGORY_FIELD_READONLY", "depth 与 sort_order 由服务端维护（sort_order 请用同级上移/下移调整）");
  }
  const parsed = createSchema.safeParse(raw);
  if (!parsed.success) {
    return apiError(request, 400, "INVALID_PARAM", parsed.error.issues[0]?.message ?? "参数不合法");
  }

  const { name, slug: segment, parent_id: parentIdRaw, is_visible: isVisible } = parsed.data;
  const parentId = parentIdRaw ?? null;
  let fullSlug = segment;
  let depth = 1;

  if (parentId !== null) {
    const parent = await prisma.category.findUnique({ where: { id: BigInt(parentId) } });
    if (!parent) return apiError(request, 400, "CATEGORY_PARENT_INVALID", "所选父级分类不存在");
    if (parent.parentId !== null || parent.depth !== 1) {
      return apiError(request, 400, "CATEGORY_PARENT_INVALID", "父级必须是一级分类，分类最多两层");
    }
    fullSlug = `${parent.slug}/${segment}`;
    depth = 2;
  }

  const maxAgg = await prisma.category.aggregate({
    where: { parentId: parentId === null ? null : BigInt(parentId) },
    _max: { sortOrder: true },
  });
  const sortOrder = (maxAgg._max.sortOrder ?? 0) + 10;

  try {
    const created = await prisma.category.create({
      data: {
        slug: fullSlug,
        name,
        depth,
        parentId: parentId === null ? null : BigInt(parentId),
        sortOrder,
        isVisible,
      },
    });
    const items = await loadAdminCategoryItems();
    return apiOk(request, { created_id: toJsonId(created.id), created_slug: created.slug, items }, 201);
  } catch (err) {
    if ((err as { code?: string })?.code === "P2002") {
      return apiError(request, 409, "CATEGORY_SLUG_EXISTS", `分类 slug「${fullSlug}」已存在`);
    }
    throw err;
  }

});
