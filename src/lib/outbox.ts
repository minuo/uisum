import type { Prisma } from "@prisma/client";
import { prisma, toJsonId } from "./prisma";
import { JOBS, getP0Queue } from "../worker/queues";

// DDL 中 event_type 为 TEXT + CHECK，Prisma 映射为 String。
export const OUTBOX_EVENT = {
  PUBLISHED: "ASSET_PUBLISHED",
  UPDATED: "ASSET_UPDATED",
  UNPUBLISHED: "ASSET_UNPUBLISHED",
} as const;
export type OutboxEventType = (typeof OUTBOX_EVENT)[keyof typeof OUTBOX_EVENT];

export interface OutboxPayload {
  slug: string;
  category_slugs: string[];
  formats: string[];
  published_at?: string;
}

export type EnqueueSyncCache = (outboxId: number, jobId: string) => Promise<unknown>;

async function defaultEnqueueSyncCache(outboxId: number, jobId: string): Promise<unknown> {
  return getP0Queue().add(
    JOBS.syncCache,
    { outboxId },
    { jobId, attempts: 3, backoff: { type: "exponential", delay: 2000 } },
  );
}

export interface CommitAssetEventOptions {
  /** 与事件同事务写入的资源字段变更（如已发布资源改标题）。 */
  data?: Prisma.AssetUpdateInput;
  /** 可注入队列投递函数，默认走 BullMQ。 */
  enqueue?: EnqueueSyncCache;
}

// 发布/下架必须在同一 PG 事务内写 outbox，再于事务后投递（ADR-001 §2.1）。
// - version 用 SQL 原子自增，避免并发下读到同一 version；
// - outbox 按 (asset_id, version) upsert，等价 ON CONFLICT DO NOTHING；
// - 事务提交后 Redis 投递失败不回滚、不抛 500，保留 pending 由 5 分钟补偿任务兜底。
export async function commitAssetEvent(
  assetId: bigint,
  eventType: OutboxEventType,
  payload: OutboxPayload,
  options: CommitAssetEventOptions = {},
): Promise<{ outboxId: number; version: number; queued: boolean }> {
  const result = await prisma.$transaction(async (tx) => {
    const current = await tx.asset.findUniqueOrThrow({ where: { id: assetId } });
    const now = new Date();
    const updated = await tx.asset.update({
      where: { id: assetId },
      data: {
        ...options.data,
        status: eventType === OUTBOX_EVENT.UNPUBLISHED ? "unpublished" : "published",
        version: { increment: 1 },
        publishedAt: eventType === OUTBOX_EVENT.PUBLISHED ? now : current.publishedAt,
        searchDirty: true,
      },
    });
    const version = updated.version;
    const outbox = await tx.assetPublishOutbox.upsert({
      where: { assetId_version: { assetId, version } },
      create: {
        assetId,
        version,
        eventType,
        payload: payload as unknown as object,
      },
      update: {},
    });
    return { outboxId: Number(outbox.id), version: Number(version) };
  });

  const jobId = `sync:${toJsonId(assetId)}:${result.version}`;
  try {
    const enqueue = options.enqueue ?? defaultEnqueueSyncCache;
    await enqueue(result.outboxId, jobId);
    return { ...result, queued: true };
  } catch (error) {
    console.error(`[outbox] 事件已入库但 Redis 投递失败，等待补偿（outbox=${result.outboxId}）`, error);
    return { ...result, queued: false };
  }
}
