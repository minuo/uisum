// 服务端组件即可使用 next/link：保留无 JS 可抓取的真实 href，同时客户端切换不刷新整页。
import Link from "next/link";
import type { SpecFacetOption } from "@/lib/spec-facets";

export function FormatPills({
  options,
  activeFormat,
  makeHref,
}: {
  options: Array<{ format: string; count: number }>;
  activeFormat: string;
  makeHref: (format: string) => string;
}) {
  if (options.length === 0) return null;
  const pill = (active: boolean) =>
    active
      ? "inline-flex shrink-0 items-center rounded-full bg-ink px-3.5 py-1.5 text-xs font-medium text-white transition"
      : "inline-flex shrink-0 items-center rounded-full bg-[#f3f4f6] px-3.5 py-1.5 text-xs text-[#4b5563] transition hover:bg-[#e8eaee] hover:text-ink";

  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="按文件格式筛选">
      <span className="mr-0.5 text-xs text-[#9ca3af]">格式</span>
      <Link href={makeHref("")} scroll={false} className={pill(!activeFormat)} aria-current={!activeFormat ? "true" : undefined}>
        全部
      </Link>
      {options.map((opt) => {
        const active = activeFormat === opt.format;
        return (
          <Link
            key={opt.format}
            href={makeHref(opt.format)}
            scroll={false}
            className={pill(active)}
            aria-current={active ? "true" : undefined}
          >
            {opt.format.toUpperCase()} <span className={`ml-1 ${active ? "text-white/65" : "text-[#9ca3af]"}`}>{opt.count}</span>
          </Link>
        );
      })}
    </div>
  );
}

export function SpecFacetBar({
  pressureOptions,
  sizeOptions,
  activePressure,
  activeSize,
  showPressure,
  showSize,
  makeHref,
}: {
  pressureOptions: SpecFacetOption[];
  sizeOptions: SpecFacetOption[];
  activePressure: string;
  activeSize: string;
  showPressure: boolean;
  showSize: boolean;
  makeHref: (next: { pressureRating?: string; nominalSize?: string }) => string;
}) {
  if (!showPressure && !showSize) return null;
  const pill = (active: boolean) =>
    active
      ? "inline-flex shrink-0 items-center rounded-full bg-ink px-3 py-1 text-xs font-medium text-white transition"
      : "inline-flex shrink-0 items-center rounded-full bg-white px-3 py-1 text-xs text-[#4b5563] ring-1 ring-[#e8eaee] transition hover:bg-[#eef0f3] hover:text-ink";

  return (
    <div data-testid="spec-facet-bar" className="w-full space-y-2 border-t border-[#eef0f3] pt-2.5">
      {showPressure && (
        <div data-testid="facet-pressure" className="flex flex-wrap items-center gap-1.5" role="group" aria-label="按公称压力筛选">
          <span className="mr-1 text-xs text-[#8a9099]">公称压力</span>
          {pressureOptions.map((opt) => {
            const active = activePressure === opt.value;
            return (
              <Link
                key={opt.value}
                href={makeHref({ pressureRating: active ? undefined : opt.value, nominalSize: activeSize || undefined })}
                scroll={false}
                aria-current={active ? "true" : undefined}
                title={active ? "再次点击取消公称压力筛选" : `筛选公称压力 ${opt.value}`}
                className={pill(active)}
              >
                {opt.value} <span className={`ml-1 ${active ? "text-white/80" : "text-[#9ca3af]"}`}>{active ? "✓" : opt.count}</span>
              </Link>
            );
          })}
        </div>
      )}
      {showSize && (
        <div data-testid="facet-size" className="flex flex-wrap items-center gap-1.5" role="group" aria-label="按公称尺寸筛选">
          <span className="mr-1 text-xs text-[#8a9099]">公称尺寸</span>
          {sizeOptions.map((opt) => {
            const active = activeSize === opt.value;
            return (
              <Link
                key={opt.value}
                href={makeHref({ pressureRating: activePressure || undefined, nominalSize: active ? undefined : opt.value })}
                scroll={false}
                aria-current={active ? "true" : undefined}
                title={active ? "再次点击取消公称尺寸筛选" : `筛选公称尺寸 ${opt.value}`}
                className={pill(active)}
              >
                {opt.value} <span className={`ml-1 ${active ? "text-white/80" : "text-[#9ca3af]"}`}>{active ? "✓" : opt.count}</span>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function Pagination({
  page,
  totalPages,
  makeHref,
  label = "分页导航",
}: {
  page: number;
  totalPages: number;
  makeHref: (page: number) => string;
  label?: string;
}) {
  if (totalPages <= 1) return null;
  const pageNums = Array.from({ length: totalPages }, (_, i) => i + 1).filter(
    (p) => p === 1 || p === totalPages || Math.abs(p - page) <= 2,
  );
  const linkCls =
    "inline-flex h-9 min-w-9 items-center justify-center rounded-xl border border-[#e8eaee] bg-white px-3 text-sm text-[#4b5563] transition hover:border-brand/40 hover:text-brand";

  return (
    <nav aria-label={label} className="flex flex-wrap items-center justify-center gap-2 pt-6 text-sm">
      {page > 1 ? (
        <Link rel="prev" href={makeHref(page - 1)} className={linkCls}>上一页</Link>
      ) : (
        <span className="inline-flex h-9 items-center rounded-xl border border-[#f3f4f6] px-3 text-slate-300">上一页</span>
      )}
      {pageNums.map((p, idx) => {
        const prev = pageNums[idx - 1];
        return (
          <span key={p} className="flex items-center gap-2">
            {prev !== undefined && p - prev > 1 && <span className="text-slate-400">…</span>}
            {p === page ? (
              <span aria-current="page" className="inline-flex h-9 min-w-9 items-center justify-center rounded-xl bg-ink px-3 text-white">{p}</span>
            ) : (
              <Link href={makeHref(p)} className={linkCls}>{p}</Link>
            )}
          </span>
        );
      })}
      {page < totalPages ? (
        <Link rel="next" href={makeHref(page + 1)} className={linkCls}>下一页</Link>
      ) : (
        <span className="inline-flex h-9 items-center rounded-xl border border-[#f3f4f6] px-3 text-slate-300">下一页</span>
      )}
    </nav>
  );
}
