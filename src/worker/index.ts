import { Worker, type Job } from "bullmq";
import { env } from "../lib/env";
import { JOBS, QUEUE_NAME, type SyncCacheJobData, type ValidateBundleJobData, getP0Queue } from "./queues";
import { handleValidateBundle } from "./validate-job";
import { compensatePendingOutbox, handleSyncCache } from "./sync-cache-job";

const connection = { host: new URL(env.REDIS_URL).hostname, port: Number(new URL(env.REDIS_URL).port || 6379) };

async function processJob(job: Job): Promise<void> {
  switch (job.name) {
    case JOBS.validateBundle:
      await handleValidateBundle(job.data as ValidateBundleJobData);
      return;
    case JOBS.syncCache:
      await handleSyncCache(job.data as SyncCacheJobData);
      return;
    case JOBS.compensateOutbox: {
      const count = await compensatePendingOutbox(async (outboxId, jobId) => {
        await getP0Queue().add(JOBS.syncCache, { outboxId }, { jobId, attempts: 3 });
      });
      console.info(`[compensate] 重新投递 ${count} 条 outbox 事件`);
      return;
    }
    default:
      console.warn(`[worker] 未知任务：${job.name}`);
  }
}

const worker = new Worker(QUEUE_NAME, processJob, { connection, concurrency: 2 });

worker.on("completed", (job) => console.info(`[worker] done ${job.name}:${job.id}`));
worker.on("failed", (job, error) => console.error(`[worker] failed ${job?.name}:${job?.id}`, error.message));

// 每 5 分钟补偿一次
getP0Queue().add(
  JOBS.compensateOutbox,
  {},
  { repeat: { every: 5 * 60_000 }, jobId: "compensate-outbox-repeat" },
).catch((err) => console.error("[worker] 注册补偿任务失败", err));

console.info("[worker] uisum-p0 worker 已启动");
