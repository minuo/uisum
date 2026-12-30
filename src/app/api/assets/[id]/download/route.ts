import { prisma, toJsonId } from "@/lib/prisma";
import { apiError, apiOk } from "@/lib/http";
import { ensureSubjectAlias, readSubjectId } from "@/lib/subject";
import { checkDownloadRateLimit, hashIp } from "@/lib/rate-limit";
import { canDownload } from "@/lib/download-gate";
import { signUrl } from "@/lib/storage";
import { clientIp } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

const VARIANT_PATTERN = /^[A-Za-z0-9._-]{1,120}$/;

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id: rawId } = await context.params;
  if (!/^\d+$/.test(rawId)) return apiError(request, 400, "INVALID_PARAM", "id 必须为正整数");

  const url = new URL(request.url);
  const variant = url.searchParams.get("variant") ?? undefined;
  if (variant && !VARIANT_PATTERN.test(variant)) {
    return apiError(request, 400, "INVALID_PARAM", "variant 格式非法");
  }

  const subjectId = readSubjectId(request);
  if (!subjectId) return apiError(request, 400, "INVALID_PARAM", "缺少合法 subject_id Cookie");

  // 1. 限流（关键路径之前）
  try {
    const limit = await checkDownloadRateLimit(clientIp(request), subjectId);
    if (!limit.allowed) {
      return apiError(request, 429, "RATE_LIMITED", "下载过于频繁，请稍后重试", {
        "Retry-After": String(limit.retryAfter),
      });
    }
  } catch (error) {
    console.error("[download] Redis 不可用", error);
    return apiError(request, 503, "RATE_LIMIT_UNAVAILABLE", "限流服务暂不可用");
  }

  const assetId = BigInt(rawId);
  const asset = await prisma.asset.findUnique({ where: { id: assetId } });
  if (!asset) return apiError(request, 404, "ASSET_NOT_FOUND", "资源不存在");

  // 2. 资产状态与必要产物
  if (asset.status !== "published" || !["ready", "degraded"].includes(asset.previewStatus)) {
    return apiError(request, 409, "ASSET_NOT_PUBLISHED", "资源尚未上架或预览产物未就绪");
  }

  // 3. 变体解析（私有桶 + 已通过本地按需杀毒/magic 校验）
  const files = await prisma.assetFile.findMany({
    where: { assetId, ...(variant ? { variantName: variant } : {}) },
    include: { blob: true },
    orderBy: { sortOrder: "asc" },
  });
  const file = files.find((f) => f.blob.bucketKind === "private" && f.blob.scanStatus === "clean");
  if (!file) return apiError(request, 404, "VARIANT_NOT_FOUND", "下载变体不存在或未通过校验");

  // 4. 统一闸门：P0 恒放行；P2 积分扣减在 canDownload 内部实现
  const gate = canDownload(asset, subjectId);
  if (!gate.allow) return apiError(request, 402, gate.code, "积分不足");

  const idempotencyKey = request.headers.get("idempotency-key") ?? undefined;
  await ensureSubjectAlias(subjectId);

  // 5. 凭证签发（带 Idempotency-Key 时复用有效凭证）
  let token: string;
  if (idempotencyKey) {
    // uq_download_grants_idem 是 PG 部分唯一索引，Prisma 不生成对应 whereUnique 字段，用 findFirst。
    const existing = await prisma.downloadGrant.findFirst({
      where: { subjectId, assetId, idempotencyKey, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
    });
    if (existing && existing.expiresAt > new Date()) {
      token = existing.token;
    } else {
      token = crypto.randomUUID().replace(/-/g, "");
      await prisma.downloadGrant.create({
        data: {
          token,
          assetId,
          blobSha256: file.blobSha256,
          subjectId,
          idempotencyKey,
          expiresAt: new Date(Date.now() + 600_000),
        },
      });
    }
  } else {
    token = crypto.randomUUID().replace(/-/g, "");
    await prisma.downloadGrant.create({
      data: {
        token,
        assetId,
        blobSha256: file.blobSha256,
        subjectId,
        expiresAt: new Date(Date.now() + 600_000),
      },
    });
  }

  // 6. 私有桶签名 URL（10 分钟）；附带语义化下载文件名供 Content-Disposition 使用
  const downloadFilename = `${asset.slug}.${file.format}`;
  let downloadUrl: string;
  try {
    downloadUrl = signUrl(file.blob.storageKey, "private", 600).url;
    if (downloadUrl.includes("/api/blobs/private/")) {
      const sep = downloadUrl.includes("?") ? "&" : "?";
      downloadUrl = `${downloadUrl}${sep}filename=${encodeURIComponent(downloadFilename)}`;
    }
  } catch (error) {
    console.error("[download] 签名失败", error);
    return apiError(request, 500, "SIGNING_FAILED", "签名服务异常");
  }

  // 7. 验证期同步单条落日志（不存明文 IP）
  await prisma.downloadLog.create({
    data: {
      assetId,
      blobSha256: file.blobSha256,
      subjectId,
      grantToken: token,
      ipHash: hashIp(clientIp(request)),
      status: "issued",
      bytesOut: Number(file.blob.byteSize),
    },
  });

  return apiOk(request, {
    asset_id: toJsonId(assetId),
    slug: asset.slug,
    download_url: downloadUrl,
    expires_in: 600,
    grant_token: token,
    filename: downloadFilename,
    format: file.format,
    byte_size: Number(file.blob.byteSize),
    sha256: file.blobSha256,
  });
}
