/**
 * 前台多关键词分词与 LIKE 通配符转义（纯函数，供检索与单测共用）。
 * 规则：按半角/全角空白、中英文逗号、分号、顿号切分；保留标准号与型号内部的 `/`、`-`（如 HG/T、PL-RF、GB/T）。
 */

export const MAX_SEARCH_TOKENS = 8;
export const MAX_TOKEN_LENGTH = 40;

export function tokenizeSearchQuery(q: string | undefined | null): string[] {
  if (!q) return [];
  const parts = q
    .replace(/[\u3000\s,，;；、]+/g, " ")
    .trim()
    .split(" ")
    .map((t) => t.trim().slice(0, MAX_TOKEN_LENGTH))
    .filter(Boolean);
  return [...new Set(parts)].slice(0, MAX_SEARCH_TOKENS);
}

/** 转义 SQL LIKE 的 %、_ 与 \，配合 `ESCAPE '\'` 使用，避免输入 `100%` 变成任意通配。 */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

/** 计算可用落地页格式：白名单 ∩ 当前已上架供给（count > 0），保持 formatCounts 原有排序。 */
export function activeLandingFormats(
  formatCounts: Array<{ format: string; count: number }>,
  whitelistedFormats: string[],
): string[] {
  const allowed = new Set(whitelistedFormats.map((f) => f.toLowerCase()));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of formatCounts) {
    const fmt = item.format.toLowerCase();
    if (item.count <= 0 || !allowed.has(fmt) || seen.has(fmt)) continue;
    seen.add(fmt);
    out.push(fmt);
  }
  return out;
}
