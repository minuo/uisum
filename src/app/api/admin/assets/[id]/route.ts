import { authorizeAdmin } from "@/lib/admin-auth";
import { apiError, apiOk } from "@/lib/http";
import { prisma, toJsonId } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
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
    status: asset.status,
    preview_status: asset.previewStatus,
    preview_fail_reason: asset.previewFailReason,
    version: Number(asset.version),
    files: asset.files.map((f) => ({
      variant: f.variantName,
      format: f.format,
      sha256: f.blobSha256,
      byte_size: Number(f.blob.byteSize),
      scan_status: f.blob.scanStatus,
    })),
    preview: asset.preview,
    categories: asset.categories.map((c) => c.category.slug),
    reviews: asset.reviews,
    outbox: asset.outboxEvents.map((e) => ({
      id: Number(e.id),
      version: Number(e.version),
      event_type: e.eventType,
      status: e.status,
      retry_count: e.retryCount,
      last_error: e.lastError,
    })),
  });
}
