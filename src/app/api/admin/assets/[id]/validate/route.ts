import { authorizeAdmin } from "@/lib/admin-auth";
import { apiError, apiOk, withApiErrorBoundary } from "@/lib/http";
import { prisma, toJsonId } from "@/lib/prisma";
import { getP0Queue, JOBS } from "@/worker/queues";

export const dynamic = "force-dynamic";

// 运维重试入口：Worker 直接回写校验结果，失败或需重跑时由此重新入队。
export const POST = withApiErrorBoundary(async (request: Request, context: { params: Promise<{ id: string }> }) => {
  const denied = authorizeAdmin(request);
  if (denied) return denied;
  const { id: rawId } = await context.params;
  if (!/^\d+$/.test(rawId)) return apiError(request, 400, "INVALID_PARAM", "id 非法");

  const assetId = BigInt(rawId);
  const asset = await prisma.asset.findUnique({ where: { id: assetId } });
  if (!asset) return apiError(request, 404, "ASSET_NOT_FOUND", "资源不存在");

  await prisma.asset.update({ where: { id: assetId }, data: { status: "validating", previewFailReason: null } });
  await getP0Queue().add(
    JOBS.validateBundle,
    { assetId: toJsonId(assetId), bundleKey: `bundles/${toJsonId(assetId)}.zip` },
    { jobId: `validate:${toJsonId(assetId)}:${Date.now()}` },
  );
  return apiOk(request, { asset_id: toJsonId(assetId), status: "validating" });

});
