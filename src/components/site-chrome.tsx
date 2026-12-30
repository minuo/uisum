"use client";

import { usePathname } from "next/navigation";

// /admin 为独立工作台布局，不套前台导航、搜索框、限宽容器与页脚。
export function SiteChrome({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "";
  if (pathname.startsWith("/admin")) {
    return <>{children}</>;
  }

  return (
    <>
      <header className="border-b border-slate-200 bg-white">
        <nav className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div className="flex items-center gap-6">
            <a href="/" className="text-lg font-semibold tracking-tight">UISUM</a>
            <span className="text-sm text-slate-500">工业图纸 · 3D 模型 · 免费下载</span>
            <div className="hidden gap-3 text-sm text-slate-600 md:flex">
              <a href="/formats/stl/" className="hover:underline">STL</a>
              <a href="/formats/step/" className="hover:underline">STEP</a>
              <a href="/formats/dxf/" className="hover:underline">DXF</a>
            </div>
          </div>
          <form action="/" method="get" className="flex items-center gap-1">
            <input type="search" name="q" placeholder="搜索图纸/型号" className="w-40 rounded border border-slate-300 px-2.5 py-1 text-xs" />
            <button type="submit" className="rounded border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs hover:bg-slate-100">搜索</button>
          </form>
        </nav>
      </header>
      <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>
      <footer className="mx-auto max-w-6xl border-t border-slate-200 px-6 py-6 text-xs text-slate-500">
        来源与授权声明见各资源详情页 · 隐私政策与侵权投诉渠道待上线前补齐
      </footer>
    </>
  );
}
