import { z } from "zod";
import { OUTBOX_EVENT } from "@/lib/outbox";
import { authorizeAdmin } from "@/lib/admin-auth";
import { apiError, apiOk, withApiErrorBoundary } from "@/lib/http";
import { prisma, toJsonId } from "@/lib/prisma";
import { commitAssetEvent } from "@/lib/outbox";

export const dynamic = "force-dynamic";

const schema = z.object({
  decision: z.enum(["publish", "reject"]),
  reason: z.string().max(500).optional(),
});

export const POST = withApiErrorBoundary(async (request: Request, context: { params: Promise<{ id: string }> }) => {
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
  const parsed = schema.safeParse(body);
  if (!parsed.success) return apiError(request, 400, "INVALID_PARAM", "decision 必须为 publish 或 reject");

  const assetId = BigInt(rawId);
  const asset = await prisma.asset.findUnique({
    where: { id: assetId },
    include: { categories: { include: { category: true } }, files: true },
  });
  if (!asset) return apiError(request, 404, "ASSET_NOT_FOUND", "资源不存在");

  if (parsed.data.decision === "reject") {
    await prisma.$transaction([
      prisma.asset.update({ where: { id: assetId }, data: { status: "rejected", previewFailReason: parsed.data.reason ?? null } }),
      prisma.assetReview.create({
        data: { assetId, decision: "reject", reason: parsed.data.reason ?? null, reviewer: "admin" },
      }),
    ]);
    return apiOk(request, { asset_id: toJsonId(assetId), status: "rejected" });
  }

  const republish = asset.status === "published";
  if (!["reviewed", "published", "unpublished"].includes(asset.status) || !["ready", "degraded"].includes(asset.previewStatus)) {
    return apiError(request, 409, "INVALID_STATE", "仅校验通过且预览就绪的资源可发布（退回资源需先重传 bundle 校验）");
  }

  const event = await commitAssetEvent(
    assetId,
    republish ? OUTBOX_EVENT.UPDATED : OUTBOX_EVENT.PUBLISHED,
    {
      slug: asset.slug,
      category_slugs: asset.categories.map((c) => c.category.slug),
      formats: [...new Set(asset.files.map((f) => f.format))],
      published_at: asset.publishedAt?.toISOString() ?? new Date().toISOString(),
    },
  );
  await prisma.assetReview.create({ data: { assetId, decision: "publish", reviewer: "admin" } });

  return apiOk(request, { asset_id: toJsonId(assetId), status: "published", ...event });

});
