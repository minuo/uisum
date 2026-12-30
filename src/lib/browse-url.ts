// 前台浏览/筛选 URL 统一构造：省略空参数与第 1 页，避免产生无意义的 ?page=1 变体。
export interface BrowseFilterParams {
  category?: string;
  q?: string;
  format?: string;
  page?: number;
  /** 公称压力筛选值（如 PN16，仅 categoryBrowseHref 输出为 pn） */
  pressureRating?: string;
  /** 公称尺寸筛选值（如 DN50 / M12 / 6204，仅 categoryBrowseHref 输出为 size） */
  nominalSize?: string;
}

export function buildQueryString(entries: Array<[string, string | undefined]>): string {
  const parts: string[] = [];
  for (const [key, value] of entries) {
    const v = (value ?? "").trim();
    if (v) parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(v)}`);
  }
  return parts.length ? `?${parts.join("&")}` : "";
}

export function homeBrowseHref(input: BrowseFilterParams): string {
  const category = input.category?.trim();
  const q = input.q?.trim();
  const format = input.format?.trim().toLowerCase();
  const page = input.page && input.page > 1 ? input.page : 1;
  const qs = buildQueryString([
    ["category", category],
    ["q", q],
    ["format", format],
    ["page", page > 1 ? String(page) : undefined],
  ]);
  return `/${qs}`;
}

export function categoryBrowseHref(slugPath: string, input: BrowseFilterParams): string {
  const q = input.q?.trim();
  const format = input.format?.trim().toLowerCase();
  const pressureRating = input.pressureRating?.trim();
  const nominalSize = input.nominalSize?.trim();
  const page = input.page && input.page > 1 ? Math.floor(input.page) : 1;
  const base = page > 1 ? `/categories/${slugPath}/page/${page}/` : `/categories/${slugPath}/`;
  const qs = buildQueryString([
    ["format", format],
    ["pn", pressureRating],
    ["size", nominalSize],
    ["q", q],
  ]);
  return `${base}${qs}`;
}

export function formatBrowseHref(format: string, input: Omit<BrowseFilterParams, "format">): string {
  const q = input.q?.trim();
  const page = input.page && input.page > 1 ? Math.floor(input.page) : 1;
  const qs = buildQueryString([
    ["q", q],
    ["page", page > 1 ? String(page) : undefined],
  ]);
  return `/formats/${format.trim().toLowerCase()}/${qs}`;
}

export function parsePageParam(raw: string | string[] | undefined): number {
  if (typeof raw !== "string" || !/^\d+$/.test(raw)) return 1;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 1 ? Math.min(n, 100000) : 1;
}
