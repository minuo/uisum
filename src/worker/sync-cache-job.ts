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

async function purgePaths(paths: string[]): Promise<void> {
  const unique = [...new Set(paths)];
  if (env.CDN_PURGE_ENDPOINT && env.CDN_PURGE_TOKEN) {
    const response = await fetch(env.CDN_PURGE_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.CDN_PURGE_TOKEN}`,
      },
      body: JSON.stringify({ paths: unique }),
    });
    if (!response.ok) throw new Error(`CDN purge failed: ${response.status}`);
    return;
  }
  // 验证期未接 CDN：记录回源路径，页面回源重新生成（spike 4）。
  console.info(`[sync-cache] CDN 未接入，回源路径：${unique.join(", ")}`);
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
export async function handleSyncCache(data: SyncCacheJobData): Promise<void> {
  const outbox = await prisma.assetPublishOutbox.findUnique({ where: { id: BigInt(data.outboxId) } });
  if (!outbox) return;
  if (outbox.status === "processed") return;

  // 幂等：若存在更高版本的 processed 事件，当前旧事件直接跳过。
  const newer = await prisma.assetPublishOutbox.findFirst({
    where: { assetId: outbox.assetId, version: { gt: outbox.version }, status: "processed" },
    select: { id: true },
  });
  if (newer) {
    await prisma.assetPublishOutbox.update({
      where: { id: outbox.id },
      data: { status: "processed", processedAt: new Date() },
    });
    return;
  }

  await prisma.assetPublishOutbox.update({
    where: { id: outbox.id },
    data: { status: "processing" },
  });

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
    await purgePaths(paths);

    await prisma.assetPublishOutbox.update({
      where: { id: outbox.id },
      data: { status: "processed", processedAt: new Date(), lastError: null },
    });
    console.info(`[sync-cache] outbox ${toJsonId(outbox.id)} processed`);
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
export async function compensatePendingOutbox(enqueue: (outboxId: number, jobId: string) => Promise<void>): Promise<number> {
  const stale = await prisma.assetPublishOutbox.findMany({
    where: {
      status: { in: ["pending", "failed"] },
      retryCount: { lt: 5 },
      createdAt: { lt: new Date(Date.now() - 2 * 60_000) },
    },
    select: { id: true },
    take: 100,
  });
  for (const row of stale) {
    await enqueue(Number(row.id), `retry:${row.id}:${Date.now()}`);
  }
  return stale.length;
}
