import type { ReactNode } from "react";

const NAV = [
  { href: "/legal/license/", label: "授权声明" },
  { href: "/legal/terms/", label: "投稿者协议" },
  { href: "/legal/takedown/", label: "侵权投诉与下架" },
  { href: "/privacy/", label: "隐私政策与 Cookie" },
];

export function LegalShell({ current, title, updated, children }: { current: string; title: string; updated: string; children: ReactNode }) {
  return (
    <div className="mx-auto grid max-w-5xl gap-6 md:grid-cols-[220px_minmax(0,1fr)]">
      <aside>
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <div className="px-2 pb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">站点规则与合规</div>
          <ul className="space-y-1 text-sm">
            {NAV.map((item) => (
              <li key={item.href}>
                <a
                  href={item.href}
                  aria-current={item.href === current ? "page" : undefined}
                  className={
                    item.href === current
                      ? "block rounded bg-slate-900 px-3 py-2 font-medium text-white"
                      : "block rounded px-3 py-2 text-slate-700 hover:bg-slate-100"
                  }
                >
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
        </div>
      </aside>
      <article className="rounded-lg border border-slate-200 bg-white p-6 md:p-8">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">{title}</h1>
        <p className="mt-2 border-b border-slate-100 pb-5 text-xs text-slate-500">最近更新：{updated} · 适用于 UISUM 全站公开页面与下载服务</p>
        <div className="mt-5 space-y-5 text-sm leading-7 text-slate-700 [&_h2]:pt-2 [&_h2]:text-base [&_h2]:font-semibold [&_h2]:text-slate-900 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5 [&_a]:text-brand [&_a]:underline">
          {children}
        </div>
      </article>
    </div>
  );
}
