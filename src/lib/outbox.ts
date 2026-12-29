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

// 发布/下架必须在同一 PG 事务内写 outbox，再于事务后投递（ADR-001 §2.1）。
export async function commitAssetEvent(
  assetId: bigint,
  eventType: OutboxEventType,
  payload: OutboxPayload,
): Promise<{ outboxId: number; version: number }> {
  const result = await prisma.$transaction(async (tx) => {
    const asset = await tx.asset.findUniqueOrThrow({ where: { id: assetId } });
    const version = asset.version + 1n;
    const now = new Date();
    await tx.asset.update({
      where: { id: assetId },
      data: {
        status: eventType === OUTBOX_EVENT.UNPUBLISHED ? "unpublished" : "published",
        version,
        publishedAt: eventType === OUTBOX_EVENT.PUBLISHED ? now : asset.publishedAt,
        searchDirty: true,
      },
    });
    const outbox = await tx.assetPublishOutbox.create({
      data: {
        assetId,
        version,
        eventType,
        payload: payload as unknown as object,
      },
    });
    return { outboxId: Number(outbox.id), version: Number(version) };
  });

  // Redis 瞬断时 outbox 仍保留 pending，由 5 分钟补偿扫表兜底，绝不静默丢失。
  await getP0Queue().add(
    JOBS.syncCache,
    { outboxId: result.outboxId },
    { jobId: `sync:${toJsonId(assetId)}:${result.version}`, attempts: 3, backoff: { type: "exponential", delay: 2000 } },
  );
  return result;
}
