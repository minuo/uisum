import { z } from "zod";
import { authorizeAdmin } from "@/lib/admin-auth";
import { loadAdminCategoryItems } from "@/lib/admin-categories";
import { apiError, apiOk, withApiErrorBoundary } from "@/lib/http";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const patchSchema = z
  .object({
    name: z.string().trim().min(1, "分类名称不能为空").max(40, "分类名称最长 40 个字符").optional(),
    is_visible: z.boolean().optional(),
    move: z.enum(["up", "down"]).optional(),
  })
  .refine((v) => v.name !== undefined || v.is_visible !== undefined || v.move !== undefined, {
    message: "至少提供一个修改字段（name / is_visible / move）",
  });

export const PATCH = withApiErrorBoundary(async (request: Request, context: { params: Promise<{ id: string }> }) => {
  const denied = authorizeAdmin(request);
  if (denied) return denied;
  const { id: rawId } = await context.params;
  if (!/^\d+$/.test(rawId)) return apiError(request, 400, "INVALID_PARAM", "id 非法");

  const raw = await request.json().catch(() => null);
  if (raw && typeof raw === "object" && ("slug" in raw || "parent_id" in raw || "depth" in raw || "sort_order" in raw)) {
    return apiError(
      request,
      400,
      "CATEGORY_SLUG_LOCKED",
      "分类 slug、父级归属与排序值已锁定（排序请用 move 上移/下移），避免旧 URL 404 及存量包 meta.json 校验失败",
    );
  }
  const parsed = patchSchema.safeParse(raw);
  if (!parsed.success) {
    return apiError(request, 400, "INVALID_PARAM", parsed.error.issues[0]?.message ?? "参数不合法");
  }

  const id = BigInt(rawId);
  const { name, is_visible: isVisible, move } = parsed.data;

  const result = await prisma.$transaction(async (tx) => {
    const target = await tx.category.findUnique({ where: { id } });
    if (!target) return { found: false as const };

    let moved = false;
    if (move) {
      const siblings = await tx.category.findMany({
        where: { parentId: target.parentId },
        orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
      });
      const idx = siblings.findIndex((s) => s.id === id);
      const swapIdx = move === "up" ? idx - 1 : idx + 1;
      const a = siblings[idx];
      const b = swapIdx >= 0 && swapIdx < siblings.length ? siblings[swapIdx] : undefined;
      if (a && b) {
        siblings[idx] = b;
        siblings[swapIdx] = a;
        for (let i = 0; i < siblings.length; i++) {
          const item = siblings[i];
          if (!item) continue;
          const desired = (i + 1) * 10;
          if (item.sortOrder !== desired) {
            await tx.category.update({ where: { id: item.id }, data: { sortOrder: desired } });
          }
        }
        moved = true;
      }
    }

    if (name !== undefined || isVisible !== undefined) {
      await tx.category.update({
        where: { id },
        data: {
          ...(name !== undefined ? { name } : {}),
          ...(isVisible !== undefined ? { isVisible } : {}),
        },
      });
    }
    return { found: true as const, moved };
  });

  if (!result.found) return apiError(request, 404, "CATEGORY_NOT_FOUND", "分类不存在");
  return apiOk(request, { ok: true, moved: result.moved, items: await loadAdminCategoryItems() });

});

// 受保护删除：仅允许删除无子分类且未挂载任何资源的空分类（与 FK onDelete: Restrict 一致并给出可读原因）。
export const DELETE = withApiErrorBoundary(async (request: Request, context: { params: Promise<{ id: string }> }) => {
  const denied = authorizeAdmin(request);
  if (denied) return denied;
  const { id: rawId } = await context.params;
  if (!/^\d+$/.test(rawId)) return apiError(request, 400, "INVALID_PARAM", "id 非法");

  const id = BigInt(rawId);
  const existing = await prisma.category.findUnique({ where: { id } });
  if (!existing) return apiError(request, 404, "CATEGORY_NOT_FOUND", "分类不存在");

  const [childCount, mountCount, publishedMountCount] = await Promise.all([
    prisma.category.count({ where: { parentId: id } }),
    prisma.assetCategory.count({ where: { categoryId: id } }),
    prisma.assetCategory.count({ where: { categoryId: id, asset: { status: "published" } } }),
  ]);

  if (childCount > 0) {
    return apiError(request, 409, "CATEGORY_NOT_EMPTY", `该分类下还有 ${childCount} 个子分类，请先处理子分类后再删除`);
  }
  if (mountCount > 0) {
    return apiError(
      request,
      409,
      "CATEGORY_NOT_EMPTY",
      `该分类已挂载 ${mountCount} 个资源（其中已上架 ${publishedMountCount} 个），受外键保护不可删除`,
    );
  }

  await prisma.category.delete({ where: { id } });
  return apiOk(request, { deleted: true, items: await loadAdminCategoryItems() });

});
