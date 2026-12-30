// 纯函数：生成连续 UTC 日期序列并填充每日计数，供看板趋势图与测试使用。

export function utcDayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function recentUtcDayKeys(days: number, endDate: Date = new Date()): string[] {
  const n = Math.max(1, Math.min(Math.floor(days), 366));
  const end = new Date(Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth(), endDate.getUTCDate()));
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i -= 1) {
    out.push(utcDayKey(new Date(end.getTime() - i * 86_400_000)));
  }
  return out;
}

export function fillDailySeries(
  countsByDay: Record<string, number>,
  days: number,
  endDate: Date = new Date(),
): Array<{ date: string; count: number }> {
  return recentUtcDayKeys(days, endDate).map((date) => ({ date, count: countsByDay[date] ?? 0 }));
}
