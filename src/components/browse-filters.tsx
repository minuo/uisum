// 纯服务端链接组件：筛选胶囊与分页链接可直接被爬虫抓取，无 JS 依赖。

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
      ? "rounded-full bg-slate-900 px-3 py-1 text-xs font-medium text-white"
      : "rounded-full border border-slate-200 bg-white px-3 py-1 text-xs text-slate-600 hover:border-slate-400 hover:text-slate-900";

  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="按文件格式筛选">
      <span className="mr-1 text-xs text-slate-500">格式</span>
      <a href={makeHref("")} className={pill(!activeFormat)} aria-current={!activeFormat ? "true" : undefined}>
        全部
      </a>
      {options.map((opt) => {
        const active = activeFormat === opt.format;
        return (
          <a key={opt.format} href={makeHref(opt.format)} className={pill(active)} aria-current={active ? "true" : undefined}>
            {opt.format.toUpperCase()} <span className={active ? "text-slate-300" : "text-slate-400"}>{opt.count}</span>
          </a>
        );
      })}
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
  const linkCls = "rounded border border-slate-300 bg-white px-3 py-1.5 hover:border-slate-500 hover:bg-slate-50";

  return (
    <nav aria-label={label} className="flex flex-wrap items-center gap-2 text-sm">
      {page > 1 ? (
        <a rel="prev" href={makeHref(page - 1)} className={linkCls}>上一页</a>
      ) : (
        <span className="rounded border border-slate-200 px-3 py-1.5 text-slate-300">上一页</span>
      )}
      {pageNums.map((p, idx) => {
        const prev = pageNums[idx - 1];
        return (
          <span key={p} className="flex items-center gap-2">
            {prev !== undefined && p - prev > 1 && <span className="text-slate-400">…</span>}
            {p === page ? (
              <span aria-current="page" className="rounded bg-slate-900 px-3 py-1.5 text-white">{p}</span>
            ) : (
              <a href={makeHref(p)} className={linkCls}>{p}</a>
            )}
          </span>
        );
      })}
      {page < totalPages ? (
        <a rel="next" href={makeHref(page + 1)} className={linkCls}>下一页</a>
      ) : (
        <span className="rounded border border-slate-200 px-3 py-1.5 text-slate-300">下一页</span>
      )}
    </nav>
  );
}
