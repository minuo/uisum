import { z } from "zod";
import { authorizeAdmin } from "@/lib/admin-auth";
import { apiError, apiOk, withApiErrorBoundary } from "@/lib/http";
import { prisma, toJsonId } from "@/lib/prisma";
import { commitAssetEvent, OUTBOX_EVENT } from "@/lib/outbox";

export const dynamic = "force-dynamic";

const patchSchema = z
  .object({
    title: z.string().min(2).max(160).optional(),
    summary: z.string().max(1000).optional(),
    tags: z.array(z.string().min(1).max(40)).max(20).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: "至少提供一个修改字段" });

export const GET = withApiErrorBoundary(async (request: Request, context: { params: Promise<{ id: string }> }) => {
  const denied = authorizeAdmin(request);
  if (denied) return denied;
  const { id: rawId } = await context.params;
  if (!/^\d+$/.test(rawId)) return apiError(request, 400, "INVALID_PARAM", "id 非法");

  const asset = await prisma.asset.findUnique({
    where: { id: BigInt(rawId) },
    include: {
      files: { include: { blob: true } },
      preview: true,
      categories: { include: { category: true } },
      reviews: { orderBy: { createdAt: "desc" }, take: 20 },
      outboxEvents: { orderBy: { id: "desc" }, take: 10 },
    },
  });
  if (!asset) return apiError(request, 404, "ASSET_NOT_FOUND", "资源不存在");

  return apiOk(request, {
    asset_id: toJsonId(asset.id),
    slug: asset.slug,
    title: asset.title,
    summary: asset.summary,
    tags: asset.tags,
    kind: asset.kind,
    status: asset.status,
    preview_status: asset.previewStatus,
    preview_fail_reason: asset.previewFailReason,
    version: Number(asset.version),
    source_statement: asset.sourceStatement,
    license_statement: asset.licenseStatement,
    published_at: asset.publishedAt,
    created_at: asset.createdAt,
    updated_at: asset.updatedAt,
    files: asset.files.map((f) => ({
      variant: f.variantName,
      format: f.format,
      sha256: f.blobSha256,
      byte_size: Number(f.blob.byteSize),
      scan_status: f.blob.scanStatus,
    })),
    preview: asset.preview,
    categories: asset.categories.map((c) => c.category.slug),
    reviews: asset.reviews.map((r) => ({
      id: toJsonId(r.id),
      decision: r.decision,
      reason: r.reason,
      reviewer: r.reviewer,
      created_at: r.createdAt,
    })),
    outbox: asset.outboxEvents.map((e) => ({
      id: Number(e.id),
      version: Number(e.version),
      event_type: e.eventType,
      status: e.status,
      retry_count: e.retryCount,
      last_error: e.lastError,
      processed_at: e.processedAt,
      created_at: e.createdAt,
    })),
  });

});

// 修改资源基础信息：已上架资源改标题/摘要/标签时同事务写 ASSET_UPDATED outbox（version+1）。
export const PATCH = withApiErrorBoundary(async (request: Request, context: { params: Promise<{ id: string }> }) => {
  const denied = authorizeAdmin(request);
  if (denied) return denied;
  const { id: rawId } = await context.params;
  if (!/^\d+$/.test(rawId)) return apiError(request, 400, "INVALID_PARAM", "id 非法");

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError(request, 400, "INVALID_PARAM", "请求体不是合法 JSON");
  }
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(request, 400, "INVALID_PARAM", parsed.error.issues.map((i) => i.message).join("; "));
  }

  const assetId = BigInt(rawId);
  const asset = await prisma.asset.findUnique({
    where: { id: assetId },
    include: { categories: { include: { category: true } }, files: true },
  });
  if (!asset) return apiError(request, 404, "ASSET_NOT_FOUND", "资源不存在");

  const input = parsed.data;
  const nextTitle = input.title ?? asset.title;
  const nextSummary = input.summary ?? asset.summary;
  const nextTags = input.tags ?? asset.tags;
  const meta = { ...(asset.meta as Record<string, unknown>), title: nextTitle, summary: nextSummary };

  if (asset.status === "published") {
    const event = await commitAssetEvent(
      assetId,
      OUTBOX_EVENT.UPDATED,
      {
        slug: asset.slug,
        category_slugs: asset.categories.map((c) => c.category.slug),
        formats: [...new Set(asset.files.map((f) => f.format))],
        published_at: asset.publishedAt?.toISOString(),
      },
      { data: { title: nextTitle, summary: nextSummary, tags: nextTags, meta } },
    );
    await prisma.assetReview.create({ data: { assetId, decision: "publish", reason: "metadata update", reviewer: "admin" } });
    return apiOk(request, { asset_id: toJsonId(assetId), status: "published", ...event });
  }

  await prisma.asset.update({
    where: { id: assetId },
    data: { title: nextTitle, summary: nextSummary, tags: nextTags, meta },
  });
  return apiOk(request, { asset_id: toJsonId(assetId), status: asset.status, version: Number(asset.version), queued: false });

});
