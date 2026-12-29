import { Queue } from "bullmq";
import { env } from "../lib/env";

export const QUEUE_NAME = "uisum-p0";

export const JOBS = {
  validateBundle: "validate-bundle",
  syncCache: "sync-cache",
  compensateOutbox: "compensate-outbox",
} as const;

export interface ValidateBundleJobData {
  assetId: number;
  bundleKey: string;
}

export interface SyncCacheJobData {
  outboxId: number;
}

export const redisConnection = {
  host: new URL(env.REDIS_URL).hostname,
  port: Number(new URL(env.REDIS_URL).port || 6379),
};

let queue: Queue | undefined;
// 惰性创建，避免 next build 阶段建立 Redis 连接。
export function getP0Queue(): Queue {
  queue ??= new Queue(QUEUE_NAME, { connection: redisConnection });
  return queue;
}
