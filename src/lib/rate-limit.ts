import { createHash } from "node:crypto";
import Redis from "ioredis";
import { env } from "./env";

const globalForRedis = globalThis as unknown as { redis?: Redis };
export const redis = globalForRedis.redis ?? new Redis(env.REDIS_URL, {
  maxRetriesPerRequest: 2,
  lazyConnect: true,
  retryStrategy: (times) => Math.min(times * 200, 2000),
});

if (process.env.NODE_ENV !== "production") {
  globalForRedis.redis = redis;
}

export const LIMITS = {
  ipPerHour: 60,
  subjectPerDay: 50,
} as const;

export function hashIp(ip: string): string {
  return createHash("sha256").update(`${env.IP_HASH_SALT}:${ip}`).digest("hex");
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfter: number;
  reason?: "IP_RATE_LIMITED" | "SUBJECT_RATE_LIMITED";
}

async function consume(key: string, limit: number, windowSec: number): Promise<{ allowed: boolean; retryAfter: number }> {
  const count = await redis.incr(key);
  if (count === 1) {
    await redis.expire(key, windowSec);
  }
  const ttl = await redis.ttl(key);
  return {
    allowed: count <= limit,
    retryAfter: ttl > 0 ? ttl : windowSec,
  };
}

// 下载关键路径之前执行；Redis 不可用时拒绝放行，避免限流被静默绕过。
export async function checkDownloadRateLimit(ip: string, subjectId: string): Promise<RateLimitResult> {
  const now = Date.now();
  const hour = Math.floor(now / 3600_000);
  const day = Math.floor(now / 86_400_000);
  const ipKey = `rl:download:ip:${hashIp(ip)}:${hour}`;
  const subjectKey = `rl:download:subject:${subjectId}:${day}`;

  const [ipResult, subjectResult] = await Promise.all([
    consume(ipKey, LIMITS.ipPerHour, 3600),
    consume(subjectKey, LIMITS.subjectPerDay, 86_400),
  ]);

  if (!ipResult.allowed) {
    return { allowed: false, retryAfter: ipResult.retryAfter, reason: "IP_RATE_LIMITED" };
  }
  if (!subjectResult.allowed) {
    return { allowed: false, retryAfter: subjectResult.retryAfter, reason: "SUBJECT_RATE_LIMITED" };
  }
  return { allowed: true, retryAfter: 0 };
}

// 公开侵权投诉防刷：每 IP 每小时最多 5 次。
export async function checkTakedownRateLimit(ip: string): Promise<{ allowed: boolean; retryAfter: number }> {
  const hour = Math.floor(Date.now() / 3600_000);
  const key = `rl:takedown:ip:${hashIp(ip)}:${hour}`;
  return consume(key, 5, 3600);
}
