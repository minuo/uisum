import { prisma } from "./prisma";
import { readAffiliateStats } from "./affiliate-stats";
import { recentUtcDayKeys } from "./daily-series";

export async function getAdminDashboardStats() {
  const now = new Date();
  const dayKeys = recentUtcDayKeys(14, now);
  const since14d = new Date(`${dayKeys[0]}T00:00:00.000Z`);
  const since7d = new Date(now.getTime() - 7 * 86_400_000);
  const since30d = new Date(now.getTime() - 30 * 86_400_000);

  const [
    assetGroups,
    outboxGroups,
    takedownsPending,
    dlTotal,
    dlLast7d,
    dlLast30d,
    bytesAgg,
    uniqueSubjectsRows,
    dailyDlRows,
    topAssetRows,
    formatRows,
    affiliate,
  ] = await Promise.all([
    prisma.asset.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.assetPublishOutbox.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.takedownRequest.count({ where: { status: "pending" } }),
    prisma.downloadLog.count(),
    prisma.downloadLog.count({ where: { createdAt: { gte: since7d } } }),
    prisma.downloadLog.count({ where: { createdAt: { gte: since30d } } }),
    prisma.downloadLog.aggregate({ _sum: { bytesOut: true } }),
    prisma.$queryRaw<Array<{ n: bigint }>>`
      SELECT COUNT(DISTINCT subject_id)::bigint AS n FROM download_logs WHERE created_at >= ${since30d}
    `,
    prisma.$queryRaw<Array<{ day: string; count: number }>>`
      SELECT to_char((created_at AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD') AS day, COUNT(*)::int AS count
      FROM download_logs
      WHERE created_at >= ${since14d}
      GROUP BY 1
    `,
    prisma.$queryRaw<
      Array<{ asset_id: bigint; slug: string; title: string; status: string; downloads: number; unique_subjects: number }>
    >`
      SELECT dl.asset_id, a.slug, a.title, a.status,
             COUNT(*)::int AS downloads,
             COUNT(DISTINCT dl.subject_id)::int AS unique_subjects
      FROM download_logs dl
      JOIN assets a ON a.id = dl.asset_id
      GROUP BY dl.asset_id, a.slug, a.title, a.status
      ORDER BY downloads DESC, dl.asset_id ASC
      LIMIT 10
    `,
    prisma.$queryRaw<Array<{ format: string; downloads: number }>>`
      SELECT UPPER(af.format) AS format, COUNT(*)::int AS downloads
      FROM download_logs dl
      JOIN (SELECT DISTINCT blob_sha256, format FROM asset_files) af ON af.blob_sha256 = dl.blob_sha256
      GROUP BY UPPER(af.format)
      ORDER BY downloads DESC
    `,
    readAffiliateStats(14),
  ]);

  const assetsByStatus: Record<string, number> = {};
  for (const g of assetGroups) assetsByStatus[g.status] = g._count._all;
  const outboxByStatus: Record<string, number> = {};
  for (const g of outboxGroups) outboxByStatus[g.status] = g._count._all;

  const dlMap = new Map(dailyDlRows.map((r) => [r.day, Number(r.count) || 0]));
  const affMap = new Map(affiliate.daily_clicks.map((r) => [r.date, r.count]));
  const daily = dayKeys.map((date) => ({ date, downloads: dlMap.get(date) ?? 0, clicks: affMap.get(date) ?? 0 }));

  return {
    generated_at: now.toISOString(),
    assets_by_status: assetsByStatus,
    outbox: {
      pending: outboxByStatus.pending ?? 0,
      processing: outboxByStatus.processing ?? 0,
      failed: outboxByStatus.failed ?? 0,
      processed: outboxByStatus.processed ?? 0,
    },
    takedowns_pending: takedownsPending,
    downloads: {
      total: dlTotal,
      last_7d: dlLast7d,
      last_30d: dlLast30d,
      unique_subjects_30d: Number(uniqueSubjectsRows[0]?.n ?? 0),
      bytes_total: Number(bytesAgg._sum.bytesOut ?? 0),
    },
    affiliate: {
      redis_available: affiliate.redis_available,
      total_clicks: affiliate.channels.reduce((sum, c) => sum + c.total_clicks, 0),
      clicks_14d: affiliate.daily_clicks.reduce((sum, r) => sum + r.count, 0),
    },
    daily,
    top_assets: topAssetRows.map((r) => ({
      asset_id: Number(r.asset_id),
      slug: r.slug,
      title: r.title,
      status: r.status,
      downloads: Number(r.downloads),
      unique_subjects: Number(r.unique_subjects),
    })),
    format_breakdown: formatRows.map((r) => ({ format: String(r.format).toUpperCase(), downloads: Number(r.downloads) })),
    affiliate_channels: affiliate.channels,
  };
}

export type AdminDashboardStats = Awaited<ReturnType<typeof getAdminDashboardStats>>;
