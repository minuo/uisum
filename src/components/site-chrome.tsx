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
        <nav className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-3 sm:px-6 sm:py-4">
          <div className="flex items-center gap-4 sm:gap-6">
            <a href="/" className="text-lg font-semibold tracking-tight">UISUM</a>
            <span className="hidden text-sm text-slate-500 sm:inline">工业图纸 · 3D 模型 · 免费下载</span>
            <div className="hidden items-center gap-3 text-sm text-slate-600 md:flex">
              <a href="/categories/mechanical/" className="hover:text-slate-900 hover:underline">分类</a>
              <a href="/formats/stl/" className="hover:text-slate-900 hover:underline">STL</a>
              <a href="/formats/step/" className="hover:text-slate-900 hover:underline">STEP</a>
              <a href="/formats/dxf/" className="hover:text-slate-900 hover:underline">DXF</a>
            </div>
          </div>
          <form action="/" method="get" className="flex min-w-0 flex-1 items-center gap-1 sm:flex-none">
            <input
              type="search"
              name="q"
              placeholder="搜索图纸/型号"
              className="min-w-0 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs sm:w-44"
            />
            <button type="submit" className="shrink-0 rounded border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs hover:bg-slate-100">搜索</button>
          </form>
        </nav>
        <div className="flex items-center gap-4 border-t border-slate-100 px-4 py-2 text-xs text-slate-600 md:hidden">
          <a href="/categories/mechanical/" className="font-medium text-slate-800">全部分类</a>
          <a href="/formats/stl/">STL</a>
          <a href="/formats/step/">STEP</a>
          <a href="/formats/dxf/">DXF</a>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">{children}</main>
      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-6 text-xs text-slate-500 sm:px-6">
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            <a href="/legal/license/" className="hover:text-slate-900 hover:underline">授权声明</a>
            <a href="/legal/terms/" className="hover:text-slate-900 hover:underline">投稿者协议</a>
            <a href="/legal/takedown/" className="hover:text-slate-900 hover:underline">侵权投诉与下架</a>
            <a href="/privacy/" className="hover:text-slate-900 hover:underline">隐私政策与 Cookie</a>
          </div>
          <span>工业图纸与 3D 模型资料库 · 下载前请核对来源与授权声明</span>
        </div>
      </footer>
    </>
  );
}
