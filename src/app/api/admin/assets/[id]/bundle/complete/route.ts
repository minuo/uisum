import { authorizeAdmin } from "@/lib/admin-auth";
import { apiError, apiOk } from "@/lib/http";
import { prisma, toJsonId } from "@/lib/prisma";
import { getP0Queue, JOBS } from "@/worker/queues";

export const dynamic = "force-dynamic";

// 宣告 bundle.zip 上传完成，投递 BullMQ 校验任务（B4-04 §4.3）。
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const denied = authorizeAdmin(request);
  if (denied) return denied;
  const { id: rawId } = await context.params;
  if (!/^\d+$/.test(rawId)) return apiError(request, 400, "INVALID_PARAM", "id 非法");

  const assetId = BigInt(rawId);
  const asset = await prisma.asset.findUnique({ where: { id: assetId } });
  if (!asset) return apiError(request, 404, "ASSET_NOT_FOUND", "资源不存在");
  if (asset.status !== "uploaded") {
    return apiError(request, 409, "INVALID_STATE", "需先上传 bundle.zip");
  }

  await prisma.asset.update({ where: { id: assetId }, data: { status: "validating" } });
  await getP0Queue().add(
    JOBS.validateBundle,
    { assetId: toJsonId(assetId), bundleKey: `bundles/${toJsonId(assetId)}.zip` },
    { jobId: `validate:${toJsonId(assetId)}:${asset.version}`, attempts: 2 },
  );

  return apiOk(request, { asset_id: toJsonId(assetId), status: "validating" });
}
