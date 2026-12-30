import { prisma, toJsonId } from "../lib/prisma";
import { toAssetKind } from "../lib/kinds";
import { readLocalObject, putObject } from "../lib/storage";
import { validateBundle, type ValidatedEntry, type SheetInfo } from "../lib/validate";
import { buildSpecTags } from "../lib/specs";
import type { ValidateBundleJobData } from "./queues";

// 内容哈希寻址：sha256 全局唯一，storage_key 不含域名且跨资源可复用（B4-01 / B4-06）。
function objectKey(entry: ValidatedEntry): string {
  const ext = entry.storageKey.split(".").pop() ?? "bin";
  const prefix = entry.bucketKind === "private" ? "private" : "preview";
  return `${prefix}/${entry.sha256.slice(0, 2)}/${entry.sha256}.${ext}`;
}

/**
 * B4-06 校验任务：读取 bundle.zip → 9 步校验 → 写 asset_blobs/files/previews 与状态。
 * 验证期第 1–8 步任一失败一律 rejected，不带病上架。
 */
export async function handleValidateBundle(data: ValidateBundleJobData): Promise<void> {
  const assetId = BigInt(data.assetId);
  const asset = await prisma.asset.findUnique({ where: { id: assetId } });
  if (!asset) return;

  let bundle: Buffer;
  try {
    bundle = await readLocalObject(data.bundleKey, "private");
  } catch {
    await prisma.asset.update({
      where: { id: assetId },
      data: { status: "rejected", previewStatus: "failed", previewFailReason: "BUNDLE_INVALID" },
    });
    await prisma.assetReview.create({
      data: { assetId, decision: "reject", reason: "BUNDLE_INVALID", reviewer: "worker" },
    });
    return;
  }

  const result = await validateBundle(bundle);
  if (!result.ok || !result.meta || result.failReasons.length > 0) {
    const reason = result.failReasons.join(",");
    await prisma.$transaction([
      prisma.asset.update({
        where: { id: assetId },
        data: { status: "rejected", previewStatus: "failed", previewFailReason: reason },
      }),
      prisma.assetReview.create({ data: { assetId, decision: "reject", reason, reviewer: "worker" } }),
    ]);
    console.warn(`[validate] asset ${toJsonId(assetId)} rejected: ${reason}`);
    return;
  }

  const meta = result.meta;
  const wantedSlugs = [...new Set(meta.classification.categories)];
  const matchedCategories = await prisma.category.findMany({ where: { slug: { in: wantedSlugs } } });
  if (matchedCategories.length !== wantedSlugs.length) {
    const found = new Set(matchedCategories.map((c) => c.slug));
    const missing = wantedSlugs.filter((s) => !found.has(s)).join(",");
    await prisma.$transaction([
      prisma.asset.update({
        where: { id: assetId },
        data: { status: "rejected", previewStatus: "failed", previewFailReason: `CATEGORY_NOT_FOUND:${missing}` },
      }),
      prisma.assetReview.create({
        data: { assetId, decision: "reject", reason: `CATEGORY_NOT_FOUND:${missing}`, reviewer: "worker" },
      }),
    ]);
    console.warn(`[validate] asset ${toJsonId(assetId)} rejected: missing categories ${missing}`);
    return;
  }

  const keyBySourcePath = new Map<string, string>();
  // 对象写入在 DB 事务之外；内容哈希寻址保证幂等。
  for (const entry of result.entries) {
    const bytes = result.files.get(entry.storageKey);
    if (!bytes) continue;
    const key = objectKey(entry);
    keyBySourcePath.set(entry.storageKey, key);
    await putObject(key, bytes, entry.bucketKind);
  }

  const sheets: SheetInfo[] = result.sheets.map((sheet) => {
    const key = keyBySourcePath.get(sheet.storage_key) ?? sheet.storage_key;
    return { ...sheet, url: `/preview/${key}`, storage_key: key };
  });
  const pdfKey = result.pdfKey ? keyBySourcePath.get(result.pdfKey) ?? result.pdfKey : null;

  await prisma.$transaction(async (tx) => {
    for (const entry of result.entries) {
      const key = keyBySourcePath.get(entry.storageKey) ?? entry.storageKey;
      await tx.assetBlob.upsert({
        where: { sha256: entry.sha256 },
        create: {
          sha256: entry.sha256,
          storageKey: key,
          bucketKind: entry.bucketKind,
          byteSize: BigInt(entry.byteSize),
          mimeType: entry.mimeType,
          scanStatus: "clean", // 本地预处理机按需杀毒结果（B4-06 第 4 步）
        },
        update: {},
      });
    }

    await tx.asset.update({
      where: { id: assetId },
      data: {
        title: meta.title,
        summary: meta.summary ?? "",
        kind: toAssetKind(meta.kind),
        meta: meta as unknown as object,
        sourceStatement: meta.source.statement,
        licenseStatement: meta.license.statement,
        sourceUrl: meta.source.url ?? null,
        tags: buildSpecTags(meta.specs, meta.classification.tags),
        previewStatus: "ready",
        previewFailReason: null,
        status: "reviewed",
      },
    });

    await tx.assetPreview.upsert({
      where: { assetId },
      create: {
        assetId,
        sheets: sheets as unknown as object,
        pdfKey,
        status: "ready",
      },
      update: {
        sheets: sheets as unknown as object,
        pdfKey,
        status: "ready",
        failReason: null,
      },
    });

    // 分类挂载以 meta.json classification.categories 为唯一事实源，避免后台勾选与元数据分叉。
    await tx.assetCategory.deleteMany({ where: { assetId } });
    for (const cat of matchedCategories) {
      await tx.assetCategory.create({ data: { assetId, categoryId: cat.id } });
    }

    await tx.assetFile.deleteMany({ where: { assetId } });
    const sources = result.entries.filter((e) => e.role === "source");
    for (const [index, entry] of sources.entries()) {
      await tx.assetFile.create({
        data: {
          assetId,
          blobSha256: entry.sha256,
          variantName: entry.variantName ?? entry.storageKey,
          format: entry.format ?? "",
          software: meta.formats[index]?.software ?? null,
          softwareVersion: meta.formats[index]?.software_version ?? null,
          unit: meta.units,
          polyCount: meta.kind === "3d" && meta.geometry && "poly_count" in meta.geometry
            ? Number(meta.geometry.poly_count)
            : null,
          isWatertight: meta.kind === "3d" && meta.geometry && "is_watertight" in meta.geometry
            ? Boolean(meta.geometry.is_watertight)
            : null,
          isPrintable: meta.kind === "3d" && meta.geometry && "is_printable" in meta.geometry
            ? Boolean(meta.geometry.is_printable)
            : null,
          dims: (meta.geometry ?? {}) as object,
          sortOrder: index,
        },
      });
    }

    await tx.assetReview.create({ data: { assetId, decision: "submit", reviewer: "worker" } });
  });

  console.info(`[validate] asset ${toJsonId(assetId)} reviewed`);
}
