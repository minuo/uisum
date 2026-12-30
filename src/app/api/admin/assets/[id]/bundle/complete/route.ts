import { authorizeAdmin } from "@/lib/admin-auth";
import { apiError, apiOk, withApiErrorBoundary } from "@/lib/http";
import { prisma, toJsonId } from "@/lib/prisma";
import { getP0Queue, JOBS } from "@/worker/queues";

export const dynamic = "force-dynamic";

// 宣告 bundle.zip 上传完成，投递 BullMQ 校验任务（B4-04 §4.3）。
// - jobId 用时间戳后缀而非 version：同一 version 下 rejected 重传不会被 BullMQ 完成态去重；
// - 原子条件更新抢占 validating，投递失败回滚为 uploaded（不卡死、可重试）。
export const POST = withApiErrorBoundary(async (request: Request, context: { params: Promise<{ id: string }> }) => {
  const denied = authorizeAdmin(request);
  if (denied) return denied;
  const { id: rawId } = await context.params;
  if (!/^\d+$/.test(rawId)) return apiError(request, 400, "INVALID_PARAM", "id 非法");

  const assetId = BigInt(rawId);
  const claimed = await prisma.asset.updateMany({
    where: { id: assetId, status: "uploaded" },
    data: { status: "validating" },
  });
  if (claimed.count === 0) {
    const asset = await prisma.asset.findUnique({ where: { id: assetId }, select: { id: true } });
    if (!asset) return apiError(request, 404, "ASSET_NOT_FOUND", "资源不存在");
    return apiError(request, 409, "INVALID_STATE", "需先上传 bundle.zip，或校验任务已投递");
  }

  const jobId = `validate:${toJsonId(assetId)}:${Date.now()}`;
  try {
    await getP0Queue().add(JOBS.validateBundle, { assetId: toJsonId(assetId), bundleKey: `bundles/${toJsonId(assetId)}.zip` }, {
      jobId,
      attempts: 2,
    });
  } catch (error) {
    console.error(`[complete] 投递校验任务失败，回滚状态为 uploaded（asset=${rawId}, jobId=${jobId}）`, error);
    await prisma.asset.updateMany({ where: { id: assetId, status: "validating" }, data: { status: "uploaded" } });
    return apiError(request, 503, "QUEUE_UNAVAILABLE", "队列服务暂不可用，资源保持已上传状态，请稍后重试");
  }

  return apiOk(request, { asset_id: toJsonId(assetId), status: "validating", job_id: jobId });

});
