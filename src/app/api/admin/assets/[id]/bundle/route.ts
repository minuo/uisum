import { authorizeAdmin } from "@/lib/admin-auth";
import { apiError, apiOk, withApiErrorBoundary } from "@/lib/http";
import { env } from "@/lib/env";
import { prisma, toJsonId } from "@/lib/prisma";
import { putObject } from "@/lib/storage";

export const dynamic = "force-dynamic";

// 验证期整体 PUT（≤50 MB），不做分片；生产改用 S3 presigned PUT。
export const POST = withApiErrorBoundary(async (request: Request, context: { params: Promise<{ id: string }> }) => {
  const denied = authorizeAdmin(request);
  if (denied) return denied;
  const { id: rawId } = await context.params;
  if (!/^\d+$/.test(rawId)) return apiError(request, 400, "INVALID_PARAM", "id 非法");

  const assetId = BigInt(rawId);
  const asset = await prisma.asset.findUnique({ where: { id: assetId } });
  if (!asset) return apiError(request, 404, "ASSET_NOT_FOUND", "资源不存在");
  if (!["draft", "rejected", "unpublished"].includes(asset.status)) {
    return apiError(request, 409, "INVALID_STATE", "仅草稿、已退回或已下架状态可（重）传 bundle");
  }

  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > env.MAX_BUNDLE_BYTES) {
    return apiError(request, 413, "FILE_TOO_LARGE", "bundle.zip 超过 50 MB");
  }
  const buffer = Buffer.from(await request.arrayBuffer());
  if (buffer.length > env.MAX_BUNDLE_BYTES) {
    return apiError(request, 413, "FILE_TOO_LARGE", "bundle.zip 超过 50 MB");
  }
  if (buffer.subarray(0, 2).toString("ascii") !== "PK") {
    return apiError(request, 400, "BUNDLE_INVALID", "不是合法 zip 文件");
  }

  const bundleKey = `bundles/${toJsonId(assetId)}.zip`;
  await putObject(bundleKey, buffer, "private");
  await prisma.asset.update({
    where: { id: assetId },
    data: { status: "uploaded", previewStatus: "pending", previewFailReason: null },
  });

  return apiOk(request, { asset_id: toJsonId(assetId), bundle_zip_key: bundleKey, status: "uploaded" });

});
