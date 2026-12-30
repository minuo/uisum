import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { authorizeAdmin } from "@/lib/admin-auth";
import { apiError, apiOk, withApiErrorBoundary } from "@/lib/http";
import { prisma, toJsonId } from "@/lib/prisma";
import { toAssetKind } from "@/lib/kinds";
import { publicAssetUrl } from "@/lib/env";
import { buildAdminAssetBaseWhere, parseAdminAssetQuery } from "@/lib/admin-asset-query";

// 提取列表小缩略图（sheets[0]），与前台 AssetCard 取图规则一致。
function thumbUrlOf(preview: { sheets: unknown } | null): string | null {
  if (!preview || !Array.isArray(preview.sheets) || preview.sheets.length === 0) return null;
  const first = preview.sheets[0] as { url?: string; storage_key?: string } | undefined;
  if (!first) return null;
  if (first.url) return first.url.startsWith("http") ? first.url : publicAssetUrl(first.url);
  if (first.storage_key) return publicAssetUrl(`/preview/${first.storage_key}`);
  return null;
}

export const dynamic = "force-dynamic";

const createSchema = z.object({
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  title: z.string().min(2).max(160),
  kind: z.enum(["3d", "2d"]),
  category_slugs: z.array(z.string()).max(3).optional().default([]),
  summary: z.string().max(1000).optional(),
  tags: z.array(z.string().min(1).max(40)).max(20),
  source_statement: z.string().min(1),
  license_statement: z.string().min(1),
});

// 资源列表：供 /admin 网页后台使用（IP 白名单 + 令牌/会话 Cookie 鉴权）。
// 支持 status / category(含子树) / q(标题、slug、#ID 或纯数字 ID) / issue=1(最新 Outbox 未处理完) / slug(精确查重) 与 page/limit 服务端分页。
export const GET = withApiErrorBoundary(async (request: Request) => {
  const denied = authorizeAdmin(request);
  if (denied) return denied;

  const url = new URL(request.url);
  const parsed = parseAdminAssetQuery(url.searchParams);

  // 全局各状态计数（一次 GROUP BY）与最新 Outbox 异常资源 ID 集合，状态 Tab 徽标不受当前筛选影响。
  const [statusGroups, issueRows] = await Promise.all([
    prisma.asset.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.$queryRaw<Array<{ asset_id: bigint }>>`
      SELECT o.asset_id FROM asset_publish_outbox o
      INNER JOIN (
        SELECT asset_id, MAX(id) AS max_id FROM asset_publish_outbox GROUP BY asset_id
      ) latest ON latest.max_id = o.id
      WHERE o.status <> 'processed'
    `,
  ]);
  const statusCounts: Record<string, number> = {};
  for (const g of statusGroups) statusCounts[g.status] = g._count._all;
  const issueIds = issueRows.map((r) => r.asset_id);

  const baseWhere = buildAdminAssetBaseWhere(parsed);
  const andClauses: Prisma.AssetWhereInput[] = baseWhere.AND ? (baseWhere.AND as Prisma.AssetWhereInput[]) : [];
  if (parsed.issue) andClauses.push({ id: { in: issueIds } });
  const where: Prisma.AssetWhereInput = andClauses.length > 0 ? { AND: andClauses } : {};

  const total = parsed.issue && issueIds.length === 0 ? 0 : await prisma.asset.count({ where });
  const totalPages = Math.max(1, Math.ceil(total / parsed.limit));
  const page = Math.min(parsed.page, totalPages);
  const take = parsed.limit;
  const skip = (page - 1) * take;

  const items = total === 0 ? [] : await prisma.asset.findMany({
    where,
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take,
    skip,
    include: {
      categories: { include: { category: true } },
      files: { select: { format: true } },
      preview: { select: { sheets: true } },
      outboxEvents: {
        orderBy: { id: "desc" },
        take: 1,
        select: { version: true, eventType: true, status: true, retryCount: true, lastError: true },
      },
    },
  });

  return apiOk(request, {
    items: items.map((a) => {
      const lastOutbox = a.outboxEvents[0];
      return {
        asset_id: toJsonId(a.id),
        slug: a.slug,
        title: a.title,
        summary: a.summary,
        tags: a.tags,
        kind: a.kind,
        status: a.status,
        preview_status: a.previewStatus,
        preview_fail_reason: a.previewFailReason,
        version: Number(a.version),
        categories: a.categories.map((c) => c.category.slug),
        file_formats: [...new Set(a.files.map((f) => f.format))],
        thumb_url: thumbUrlOf(a.preview),
        last_outbox: lastOutbox
          ? {
              version: Number(lastOutbox.version),
              event_type: lastOutbox.eventType,
              status: lastOutbox.status,
              retry_count: lastOutbox.retryCount,
              last_error: lastOutbox.lastError,
            }
          : null,
        published_at: a.publishedAt,
        updated_at: a.updatedAt,
        created_at: a.createdAt,
      };
    }),
    total,
    page,
    limit: take,
    total_pages: totalPages,
    status_counts: statusCounts,
    issue_count: issueIds.length,
  });

});

export const POST = withApiErrorBoundary(async (request: Request) => {
  const denied = authorizeAdmin(request);
  if (denied) return denied;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError(request, 400, "INVALID_PARAM", "请求体不是合法 JSON");
  }
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(request, 400, "INVALID_PARAM", parsed.error.issues.map((i) => i.message).join("; "));
  }
  const input = parsed.data;

  // 预建前校验分类 slug，避免先落库一个缺分类的草稿再由 Worker 报错
  if (input.category_slugs.length > 0) {
    const found = await prisma.category.findMany({
      where: { slug: { in: input.category_slugs } },
      select: { slug: true },
    });
    const foundSet = new Set(found.map((c) => c.slug));
    const missing = input.category_slugs.filter((s) => !foundSet.has(s));
    if (missing.length > 0) {
      return apiError(request, 400, "CATEGORY_NOT_FOUND", `所选分类不存在：${missing.join("、")}。请先在「分类管理」中创建该分类或改选已有分类。`, undefined, { missing_categories: missing });
    }
  }

  const conflictStatusLabel: Record<string, string> = {
    draft: "草稿", uploaded: "已上传", validating: "校验中", reviewed: "待审核",
    published: "已上架", rejected: "已退回", unpublished: "已下架",
  };
  const toConflictResponse = (existing: { id: bigint; slug: string; title: string; status: string }) => {
    const statusLabel = conflictStatusLabel[existing.status] ?? existing.status;
    return apiError(
      request,
      409,
      "SLUG_CONFLICT",
      `URL slug「${existing.slug}」已被现有资源 #${toJsonId(existing.id)}《${existing.title}》（当前状态：${statusLabel}）占用，不能重复新建。若这是同一模型的更新包，请使用「下架并换包」或在资源列表对该资源点「重传」；若是一款新模型，请更换 slug。`,
      undefined,
      {
        existing_asset: {
          asset_id: toJsonId(existing.id),
          slug: existing.slug,
          title: existing.title,
          status: existing.status,
        },
      },
    );
  };

  const existing = await prisma.asset.findUnique({
    where: { slug: input.slug },
    select: { id: true, slug: true, title: true, status: true },
  });
  if (existing) return toConflictResponse(existing);

  let asset;
  try {
    asset = await prisma.asset.create({
      data: {
        slug: input.slug,
        title: input.title,
        summary: input.summary ?? "",
        kind: toAssetKind(input.kind),
        tags: input.tags,
        sourceStatement: input.source_statement,
        licenseStatement: input.license_statement,
        submittedBy: "admin",
        status: "draft",
      },
    });
  } catch (error) {
    // 并发下兜底唯一约束 P2002，同样返回可读 409 而不是 500
    if (typeof error === "object" && error !== null && (error as { code?: string }).code === "P2002") {
      const raced = await prisma.asset.findUnique({
        where: { slug: input.slug },
        select: { id: true, slug: true, title: true, status: true },
      });
      if (raced) return toConflictResponse(raced);
    }
    throw error;
  }

  for (const categorySlug of input.category_slugs) {
    const category = await prisma.category.findUnique({ where: { slug: categorySlug } });
    if (category) {
      await prisma.assetCategory.create({ data: { assetId: asset.id, categoryId: category.id } });
    }
  }

  return apiOk(request, {
    asset_id: toJsonId(asset.id),
    slug: asset.slug,
    status: asset.status,
    upload_url: `/api/admin/assets/${toJsonId(asset.id)}/bundle`,
  }, 201);

});
