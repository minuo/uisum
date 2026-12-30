import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { prisma, toJsonId } from "../lib/prisma";
import { env } from "../lib/env";
import whitelist from "../../config/facet-whitelist.json";
import type { SyncCacheJobData } from "./queues";

interface OutboxPayload {
  slug: string;
  category_slugs: string[];
  formats: string[];
  published_at?: string;
}

// 动态读取 process.env，便于运维改配置与集成测试切换 CDN 端点而无需重启进程。
async function purgePaths(paths: string[]): Promise<string[]> {
  const unique = [...new Set(paths)];
  const endpoint = process.env.CDN_PURGE_ENDPOINT || env.CDN_PURGE_ENDPOINT;
  const token = process.env.CDN_PURGE_TOKEN || env.CDN_PURGE_TOKEN;
  if (endpoint && token) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ paths: unique }),
    });
    if (!response.ok) throw new Error(`CDN purge failed: ${response.status}`);
    return unique;
  }
  // 验证期未接 CDN：记录回源路径，页面回源重新生成（spike 4）。
  console.info(`[sync-cache] CDN 未接入，回源路径：${unique.join(", ")}`);
  return unique;
}

async function writeSitemapSnapshot(): Promise<void> {
  const assets = await prisma.asset.findMany({
    where: { status: "published" },
    select: { slug: true, publishedAt: true },
    orderBy: { publishedAt: "desc" },
  });
  const base = env.PUBLIC_BASE_URL.replace(/\/$/, "");
  const urls = assets.map((a) =>
    `  <url><loc>${base}/assets/${a.slug}/</loc><lastmod>${(a.publishedAt ?? new Date()).toISOString()}</lastmod></url>`,
  );
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
  const dir = path.join(process.cwd(), ".data", "sitemaps");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "sitemap-assets.xml"), xml);
}

/**
 * B4-05 Outbox 幂等消费：
 * - 独立 Worker 不调用 Next.js revalidatePath()，验证期以 CDN 为唯一缓存层；
 * - 更新 sitemap 快照 + CDN purge，页面回源重新生成。
 */
export interface SyncCacheResult {
  outcome: "processed" | "skipped_processed" | "skipped_superseded" | "skipped_claimed";
  purgedPaths?: string[];
}

export async function handleSyncCache(data: SyncCacheJobData): Promise<SyncCacheResult> {
  const outbox = await prisma.assetPublishOutbox.findUnique({ where: { id: BigInt(data.outboxId) } });
  if (!outbox) return { outcome: "skipped_claimed" };
  if (outbox.status === "processed") return { outcome: "skipped_processed" };

  // 幂等：若存在更高版本的 processed 事件，当前旧事件直接跳过（不重复 purge）。
  const newer = await prisma.assetPublishOutbox.findFirst({
    where: { assetId: outbox.assetId, version: { gt: outbox.version }, status: "processed" },
    select: { id: true },
  });
  if (newer) {
    await prisma.assetPublishOutbox.updateMany({
      where: { id: outbox.id, status: { in: ["pending", "failed"] } },
      data: { status: "processed", processedAt: new Date() },
    });
    return { outcome: "skipped_superseded" };
  }

  // 原子认领：只有 pending/failed 能迁到 processing，防补偿任务与 BullMQ 重试并发重复执行。
  const claimed = await prisma.assetPublishOutbox.updateMany({
    where: { id: outbox.id, status: { in: ["pending", "failed"] } },
    data: { status: "processing" },
  });
  if (claimed.count === 0) return { outcome: "skipped_claimed" };

  try {
    const payload = outbox.payload as unknown as OutboxPayload;
    const paths = [`/assets/${payload.slug}/`, "/sitemap.xml", "/sitemap-assets.xml", "/"];
    for (const slug of payload.category_slugs ?? []) {
      paths.push(`/categories/${slug}/`);
    }
    for (const lp of whitelist.landing_pages) {
      const fmt = lp.filter.replace("formats = ", "");
      if ((payload.formats ?? []).includes(fmt)) paths.push(lp.path);
    }

    await writeSitemapSnapshot();
    const purged = await purgePaths(paths);

    await prisma.assetPublishOutbox.update({
      where: { id: outbox.id },
      data: { status: "processed", processedAt: new Date(), lastError: null },
    });
    console.info(`[sync-cache] outbox ${toJsonId(outbox.id)} processed`);
    return { outcome: "processed", purgedPaths: purged };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await prisma.assetPublishOutbox.update({
      where: { id: outbox.id },
      data: { status: "failed", retryCount: { increment: 1 }, lastError: message },
    });
    throw error;
  }
}

/** 每 5 分钟补偿扫表，绕开 BullMQ 已完成 jobId 去重（B4-05 §2 第 6 步）。 */
export async function compensatePendingOutbox(
  enqueue: (outboxId: number, jobId: string) => Promise<unknown>,
  options: { olderThanMs?: number; assetId?: bigint } = {},
): Promise<number> {
  const olderThanMs = options.olderThanMs ?? 2 * 60_000;
  const stale = await prisma.assetPublishOutbox.findMany({
    where: {
      status: { in: ["pending", "failed"] },
      retryCount: { lt: 5 },
      createdAt: { lt: new Date(Date.now() - olderThanMs) },
      ...(options.assetId !== undefined ? { assetId: options.assetId } : {}),
    },
    select: { id: true },
    take: 100,
  });
  for (const row of stale) {
    await enqueue(Number(row.id), `retry:${row.id}:${Date.now()}`);
  }
  return stale.length;
}
