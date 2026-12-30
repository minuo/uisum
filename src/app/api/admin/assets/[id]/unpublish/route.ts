import { z } from "zod";
import { OUTBOX_EVENT } from "@/lib/outbox";
import { authorizeAdmin } from "@/lib/admin-auth";
import { apiError, apiOk, withApiErrorBoundary } from "@/lib/http";
import { prisma, toJsonId } from "@/lib/prisma";
import { commitAssetEvent } from "@/lib/outbox";

export const dynamic = "force-dynamic";

export const POST = withApiErrorBoundary(async (request: Request, context: { params: Promise<{ id: string }> }) => {
  const denied = authorizeAdmin(request);
  if (denied) return denied;
  const { id: rawId } = await context.params;
  if (!/^\d+$/.test(rawId)) return apiError(request, 400, "INVALID_PARAM", "id 非法");

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const parsed = z.object({ reason: z.string().max(500).optional() }).safeParse(body);
  if (!parsed.success) return apiError(request, 400, "INVALID_PARAM", "reason 格式非法");

  const assetId = BigInt(rawId);
  const asset = await prisma.asset.findUnique({
    where: { id: assetId },
    include: { categories: { include: { category: true } }, files: true },
  });
  if (!asset) return apiError(request, 404, "ASSET_NOT_FOUND", "资源不存在");
  if (asset.status !== "published") return apiError(request, 409, "INVALID_STATE", "仅已上架资源可下架");

  const event = await commitAssetEvent(assetId, OUTBOX_EVENT.UNPUBLISHED, {
    slug: asset.slug,
    category_slugs: asset.categories.map((c) => c.category.slug),
    formats: [...new Set(asset.files.map((f) => f.format))],
  });
  await prisma.assetReview.create({
    data: { assetId, decision: "unpublish", reason: parsed.data.reason ?? null, reviewer: "admin" },
  });

  return apiOk(request, { asset_id: toJsonId(assetId), status: "unpublished", ...event });

});
