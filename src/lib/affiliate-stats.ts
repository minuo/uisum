import { redis } from "./rate-limit";
import { getAffiliateChannels } from "./affiliate";
import { recentUtcDayKeys } from "./daily-series";

// 联盟跳转计数只写 Redis（不查/不写 PostgreSQL 业务库），失败不阻塞 302 跳转。
export function affiliateTotalKey(channelId: string): string {
  return `go:clicks:total:${channelId}`;
}

export function affiliateDailyKey(utcDay: string): string {
  return `go:clicks:daily:${utcDay}`;
}

export async function recordAffiliateClick(channelId: string, now: Date = new Date()): Promise<void> {
  const day = now.toISOString().slice(0, 10);
  const dailyKey = affiliateDailyKey(day);
  try {
    const pipeline = redis.pipeline();
    pipeline.incr(affiliateTotalKey(channelId));
    pipeline.hincrby(dailyKey, channelId, 1);
    pipeline.expire(dailyKey, 35 * 86_400);
    await pipeline.exec();
  } catch (error) {
    console.warn(`[go] 联盟点击计数失败（不影响跳转）channel=${channelId}:`, error instanceof Error ? error.message : error);
  }
}

export interface AffiliateChannelStat {
  channel_id: string;
  title: string;
  total_clicks: number;
  clicks_14d: number;
}

export async function readAffiliateStats(days = 14): Promise<{
  redis_available: boolean;
  channels: AffiliateChannelStat[];
  daily_clicks: Array<{ date: string; count: number }>;
}> {
  const daysKeys = recentUtcDayKeys(days);
  try {
    const declared = getAffiliateChannels();
    const titleMap = new Map(declared.map((c) => [c.id, c.title]));
    const existingKeys = await redis.keys("go:clicks:total:*");
    const ids = new Set<string>([
      ...declared.map((c) => c.id),
      ...existingKeys.map((k) => k.slice("go:clicks:total:".length)).filter((id) => /^[a-z0-9-]{1,40}$/.test(id)),
    ]);
    const idList = [...ids].sort();

    const pipeline = redis.pipeline();
    for (const id of idList) pipeline.get(affiliateTotalKey(id));
    for (const day of daysKeys) pipeline.hgetall(affiliateDailyKey(day));
    const results = await pipeline.exec();

    const totalMap = new Map<string, number>();
    idList.forEach((id, idx) => {
      const raw = results?.[idx]?.[1];
      totalMap.set(id, typeof raw === "string" ? Number(raw) || 0 : Number(raw ?? 0) || 0);
    });

    const daily_clicks = daysKeys.map((date, dIdx) => {
      const hash = (results?.[idList.length + dIdx]?.[1] ?? {}) as Record<string, string>;
      let sum = 0;
      for (const [ch, val] of Object.entries(hash)) {
        const n = Number(val) || 0;
        sum += n;
        totalMap.set(ch, totalMap.get(ch) ?? 0);
      }
      return { date, count: sum };
    });

    const channels: AffiliateChannelStat[] = idList.map((id) => {
      let clicks14d = 0;
      for (let d = 0; d < daysKeys.length; d += 1) {
        const hash = (results?.[idList.length + d]?.[1] ?? {}) as Record<string, string>;
        clicks14d += Number(hash[id] ?? 0) || 0;
      }
      return {
        channel_id: id,
        title: titleMap.get(id) || id,
        total_clicks: totalMap.get(id) ?? 0,
        clicks_14d: clicks14d,
      };
    });

    channels.sort((a, b) => b.total_clicks - a.total_clicks || a.channel_id.localeCompare(b.channel_id));
    return { redis_available: true, channels, daily_clicks };
  } catch (error) {
    console.warn("[stats] 读取联盟 Redis 计数失败:", error instanceof Error ? error.message : error);
    return {
      redis_available: false,
      channels: [],
      daily_clicks: daysKeys.map((date) => ({ date, count: 0 })),
    };
  }
}
