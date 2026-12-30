"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import {
  CategoryIcon,
  IconChevronRight,
  IconCompass,
  IconCube,
  IconFile,
  IconGrid,
  IconMenu,
  IconSearch,
  IconClose,
  IconSidebarCollapse,
  IconSidebarExpand,
} from "@/components/icons";

export interface SidebarCategory {
  slug: string;
  name: string;
  count: number;
  children: Array<{ slug: string; name: string; count: number }>;
}

interface SiteChromeProps {
  children: React.ReactNode;
  navTree?: SidebarCategory[];
  formatCounts?: Array<{ format: string; count: number }>;
}

const SIDEBAR_COLLAPSED_KEY = "uisum-front-sidebar-collapsed";

function LogoMark() {
  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand text-white shadow-sm shadow-brand/20">
      <IconCube className="h-5 w-5" />
    </span>
  );
}

export function SiteChrome({ children, navTree = [], formatCounts = [] }: SiteChromeProps) {
  const pathname = usePathname() || "";
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [railHover, setRailHover] = useState(false);
  const [railFocus, setRailFocus] = useState(false);

  // 挂载后从 localStorage 恢复折叠状态，避免 SSR 首屏水合不一致。
  useEffect(() => {
    try {
      if (window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1") setCollapsed(true);
    } catch {
      // 隐私模式禁用 localStorage 时仅使用内存状态
    }
  }, []);

  const setSidebarCollapsed = (next: boolean) => {
    setCollapsed(next);
    setRailHover(false);
    setRailFocus(false);
    try {
      window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  };

  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [drawerOpen]);

  // /admin 为独立工作台布局，不套前台侧边栏、搜索顶栏与页脚。
  if (pathname.startsWith("/admin")) {
    return <>{children}</>;
  }

  const fmtCountMap = new Map(formatCounts.map((f) => [f.format, f.count]));
  const knownFormats = ["stl", "step", "dxf"];
  const sidebarFormats = [
    ...knownFormats,
    ...formatCounts.map((f) => f.format).filter((f) => !knownFormats.includes(f)),
  ];

  const isCategoryActive = (slug: string) =>
    pathname === `/categories/${slug}/` || pathname.startsWith(`/categories/${slug}/page/`);
  const isFormatActive = (fmt: string) => pathname === `/formats/${fmt}/` || pathname.startsWith(`/formats/${fmt}/`);

  const renderSidebar = (desktop: boolean) => {
    const rail = desktop && collapsed;
    const showRailExpand = rail && (railHover || railFocus);
    const navItemCls = (active: boolean) =>
      `flex items-center rounded-xl text-sm transition ${
        rail ? "justify-center px-0 py-2.5" : "gap-2.5 px-3 py-2"
      } ${
        active ? "bg-brand-soft font-medium text-brand" : "text-[#3c4048] hover:bg-[#f4f5f7] hover:text-ink"
      }`;
    const iconCls = rail ? "h-[18px] w-[18px] shrink-0" : "h-4 w-4 shrink-0";

    return (
      <div className="flex h-full flex-col bg-white">
        {rail ? (
          <div
            className="flex h-16 shrink-0 items-center justify-center"
            onFocus={() => setRailFocus(true)}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setRailFocus(false);
            }}
          >
            {showRailExpand ? (
              <button
                type="button"
                onClick={() => setSidebarCollapsed(false)}
                aria-label="展开侧边栏"
                title="展开侧边栏"
                className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-soft text-brand transition hover:bg-brand hover:text-white"
              >
                <IconSidebarExpand className="h-5 w-5" />
              </button>
            ) : (
              <a
                href="/"
                aria-label="UISUM 首页"
                title="UISUM 工业图纸与模型库"
                className="flex h-9 w-9 items-center justify-center rounded-xl"
              >
                <LogoMark />
              </a>
            )}
          </div>
        ) : (
          <div className="flex h-16 shrink-0 items-center justify-between px-5">
            <a href="/" className="flex items-center gap-2.5">
              <LogoMark />
              <span className="leading-tight">
                <span className="block text-lg font-bold tracking-tight text-ink">UISUM</span>
                <span className="block text-[11px] text-[#8a9099]">工业图纸与模型库</span>
              </span>
            </a>
            {desktop ? (
              <button
                type="button"
                onClick={() => setSidebarCollapsed(true)}
                aria-label="收起侧边栏"
                title="收起侧边栏"
                className="rounded-lg p-1.5 text-[#6b7280] transition hover:bg-slate-100 hover:text-ink"
              >
                <IconSidebarCollapse className="h-[18px] w-[18px]" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="rounded-lg p-1.5 text-[#6b7280] hover:bg-slate-100"
                aria-label="关闭导航菜单"
              >
                <IconClose className="h-5 w-5" />
              </button>
            )}
          </div>
        )}

        <div className={`no-scrollbar flex-1 overflow-y-auto pb-4 ${rail ? "space-y-3 px-2.5" : "space-y-5 px-3"}`}>
          <div className="space-y-0.5">
            <a
              href="/"
              title={rail ? "发现精选" : undefined}
              aria-label={rail ? "发现精选" : undefined}
              className={navItemCls(pathname === "/" && !pathname.startsWith("/admin"))}
            >
              <IconCompass className={iconCls} />
              {!rail && <span>发现精选</span>}
            </a>
            <a
              href="/categories/mechanical/"
              title={rail ? "全部分类" : undefined}
              aria-label={rail ? "全部分类" : undefined}
              className={navItemCls(false)}
            >
              <IconGrid className={iconCls} />
              {!rail && (
                <>
                  <span className="flex-1">全部分类</span>
                  <IconChevronRight className="h-3.5 w-3.5 text-slate-300" />
                </>
              )}
            </a>
          </div>

          <div>
            {rail ? (
              <div className="mx-2 mb-2 border-t border-[#eef0f2]" />
            ) : (
              <p className="px-3 pb-1.5 text-[11px] font-medium tracking-wider text-[#9ca3af]">文件格式</p>
            )}
            <div className="space-y-0.5">
              {sidebarFormats.map((fmt) => {
                const cnt = fmtCountMap.get(fmt) ?? 0;
                const label = fmt.toUpperCase();
                return (
                  <a
                    key={fmt}
                    href={`/formats/${fmt}/`}
                    title={rail ? `${label}${cnt > 0 ? `（${cnt}）` : ""}` : undefined}
                    aria-label={rail ? `格式 ${label}` : undefined}
                    className={navItemCls(isFormatActive(fmt))}
                  >
                    {fmt === "stl" ? <IconCube className={iconCls} /> : <IconFile className={iconCls} />}
                    {!rail && (
                      <>
                        <span className="flex-1 uppercase">{fmt}</span>
                        {cnt > 0 && <span className="text-xs font-normal text-[#9ca3af]">{cnt}</span>}
                      </>
                    )}
                  </a>
                );
              })}
            </div>
          </div>

          {navTree.length > 0 && (
            <nav aria-label={rail ? undefined : "侧边分类导航"} className={rail ? "space-y-0.5" : "space-y-2.5"}>
              {rail && <div className="mx-2 mb-2 border-t border-[#eef0f2]" />}
              {navTree.map((root) => (
                <div key={root.slug}>
                  {!rail && <p className="px-3 pb-1.5 text-[11px] font-medium tracking-wider text-[#9ca3af]">模型分类</p>}
                  <a
                    href={`/categories/${root.slug}/`}
                    title={rail ? `${root.name}（${root.count}）` : undefined}
                    aria-label={rail ? `分类 ${root.name}` : undefined}
                    className={`${navItemCls(isCategoryActive(root.slug))} ${rail ? "" : "font-medium"}`}
                  >
                    <CategoryIcon slug={root.slug} className={iconCls} />
                    {!rail && (
                      <>
                        <span className="flex-1">{root.name}</span>
                        <span className="text-xs font-normal text-[#9ca3af]">{root.count}</span>
                      </>
                    )}
                  </a>
                  {!rail && root.children.length > 0 && (
                    <div className="mt-0.5 space-y-0.5">
                      {root.children.map((child) => {
                        const active = isCategoryActive(child.slug);
                        return (
                          <a
                            key={child.slug}
                            href={`/categories/${child.slug}/`}
                            className={`flex items-center gap-2.5 rounded-xl py-1.5 pl-6 pr-3 text-[13px] transition ${
                              active
                                ? "bg-brand-soft font-medium text-brand"
                                : child.count > 0
                                  ? "text-[#4b5563] hover:bg-[#f4f5f7] hover:text-ink"
                                  : "text-[#9ca3af] hover:bg-[#f4f5f7] hover:text-[#4b5563]"
                            }`}
                          >
                            <CategoryIcon slug={child.slug} className="h-3.5 w-3.5 shrink-0 opacity-80" />
                            <span className="flex-1 truncate" title={child.name}>{child.name}</span>
                            <span className={`text-xs ${active ? "text-brand/80" : "text-[#a5abb5]"}`}>{child.count}</span>
                          </a>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </nav>
          )}
        </div>

        {!rail && (
          <div className="shrink-0 border-t border-[#f0f1f3] px-5 py-3 text-xs text-[#6b7280]">
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              <a href="/legal/license/" className="hover:text-brand">授权声明</a>
              <a href="/legal/takedown/" className="hover:text-brand">侵权投诉</a>
              <a href="/admin/" className="hover:text-brand">管理后台</a>
            </div>
            <p className="mt-2 text-[11px] text-[#a5abb5]">免费 · 免登录 · 工程师友好</p>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-white text-ink">
      {/* 桌面固定左侧栏（支持折叠为 72px 图标栏） */}
      <aside
        data-collapsed={collapsed ? "true" : "false"}
        aria-label="桌面左侧导航栏"
        onMouseEnter={() => { if (collapsed) setRailHover(true); }}
        onMouseLeave={() => setRailHover(false)}
        className={`fixed inset-y-0 left-0 z-40 hidden border-r border-[#eceef0] transition-[width] duration-200 ease-out lg:block ${
          collapsed ? "w-[72px]" : "w-[228px]"
        }`}
      >
        {renderSidebar(true)}
      </aside>

      {/* 移动端抽屉菜单（始终保持完整展开形态，不受桌面折叠影响） */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="移动端导航菜单">
          <div className="absolute inset-0 bg-black/35 backdrop-blur-[1px]" onClick={() => setDrawerOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-[280px] max-w-[85vw] shadow-2xl">{renderSidebar(false)}</div>
        </div>
      )}

      <div className={`flex min-h-screen flex-col transition-[padding] duration-200 ease-out ${collapsed ? "lg:pl-[72px]" : "lg:pl-[228px]"}`}>
        <header className="sticky top-0 z-30 border-b border-[#f0f1f3] bg-white/92 backdrop-blur-md">
          <div className="flex h-16 items-center gap-3 px-4 sm:px-6 lg:px-8">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="shrink-0 rounded-xl border border-[#eceef0] p-2 text-[#3c4048] hover:bg-slate-50 lg:hidden"
              aria-label="打开导航菜单"
            >
              <IconMenu className="h-5 w-5" />
            </button>
            <a href="/" className="flex shrink-0 items-center gap-2 sm:hidden">
              <LogoMark />
            </a>

            <form key={pathname} action="/" method="get" role="search" className="min-w-0 flex-1 max-w-xl">
              <div className="flex items-center gap-2 rounded-full bg-[#f3f4f6] px-4 py-2 transition focus-within:bg-white focus-within:ring-2 focus-within:ring-brand/45">
                <IconSearch className="h-4 w-4 shrink-0 text-[#8a9099]" />
                <input
                  type="search"
                  name="q"
                  placeholder="搜索型号或标准，如 DN65、HG/T、法兰…"
                  className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-[#9ca3af]"
                  aria-label="全站搜索关键词"
                />
                <button
                  type="submit"
                  className="shrink-0 rounded-full bg-brand px-3 py-1 text-xs font-medium text-white transition hover:bg-brand-hover sm:px-3.5"
                >
                  搜索
                </button>
              </div>
            </form>

            <div className="hidden shrink-0 items-center gap-5 text-sm text-[#4b5563] xl:flex">
              <a href="/formats/stl/" className="hover:text-brand">STL</a>
              <a href="/formats/step/" className="hover:text-brand">STEP</a>
              <a href="/formats/dxf/" className="hover:text-brand">DXF</a>
            </div>
            <span className="hidden shrink-0 items-center gap-1.5 rounded-full bg-brand-soft px-3 py-1 text-xs font-medium text-brand sm:inline-flex">
              <span className="h-1.5 w-1.5 rounded-full bg-brand" />
              免费 · 免登录
            </span>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1560px] flex-1 px-4 py-5 sm:px-6 lg:px-8 lg:py-6">{children}</main>

        <footer className="mt-10 border-t border-[#eceef0] bg-[#fafbfc]">
          <div className="mx-auto max-w-[1560px] space-y-3 px-4 py-7 text-xs text-[#6b7280] sm:px-6 lg:px-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 font-semibold text-sm text-ink">
                <LogoMark />
                <span>UISUM · 工业图纸与 3D 模型资料库</span>
              </div>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                <a href="/legal/license/" className="hover:text-brand">授权声明</a>
                <a href="/legal/terms/" className="hover:text-brand">投稿者协议</a>
                <a href="/legal/takedown/" className="hover:text-brand">侵权投诉与下架</a>
                <a href="/privacy/" className="hover:text-brand">隐私政策与 Cookie</a>
              </div>
            </div>
            <p className="text-[#9ca3af]">模型与图纸仅供学习、设计与选型参考；加工生产前请核对标准原文、公差与材料要求。</p>
          </div>
        </footer>
      </div>
    </div>
  );
}
