import { authorizeAdmin } from "@/lib/admin-auth";
import { apiError, apiOk } from "@/lib/http";
import { env } from "@/lib/env";
import { prisma, toJsonId } from "@/lib/prisma";
import { putObject } from "@/lib/storage";

export const dynamic = "force-dynamic";

// 验证期整体 PUT（≤50 MB），不做分片；生产改用 S3 presigned PUT。
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const denied = authorizeAdmin(request);
  if (denied) return denied;
  const { id: rawId } = await context.params;
  if (!/^\d+$/.test(rawId)) return apiError(request, 400, "INVALID_PARAM", "id 非法");

  const assetId = BigInt(rawId);
  const asset = await prisma.asset.findUnique({ where: { id: assetId } });
  if (!asset) return apiError(request, 404, "ASSET_NOT_FOUND", "资源不存在");
  if (asset.status !== "draft" && asset.status !== "rejected") {
    return apiError(request, 409, "INVALID_STATE", "当前状态不可上传 bundle");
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
}
