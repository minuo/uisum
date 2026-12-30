import type { Metadata } from "next";
import { SiteChrome, type SidebarCategory } from "@/components/site-chrome";
import { loadCategoryNavTree, loadPublishedFormatCounts } from "@/lib/category-browse";
import { activeLandingFormats } from "@/lib/search-tokens";
import whitelist from "../../config/facet-whitelist.json";
import "./globals.css";

const LANDING_FORMATS = whitelist.landing_pages.map((lp) => lp.filter.replace("formats = ", "").trim());

const base = process.env.PUBLIC_BASE_URL ?? "http://localhost:3000";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  metadataBase: new URL(base),
  title: { default: "UISUM · 工业图纸与 3D 模型免费下载", template: "%s | UISUM" },
  description: "面向工程师与创客的工业图纸、3D 模型与技术参数资料库，免费免登录下载。",
  robots: { index: true, follow: true },
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  let navTree: SidebarCategory[] = [];
  let formatCounts: Array<{ format: string; count: number }> = [];
  try {
    const [tree, formats] = await Promise.all([loadCategoryNavTree(), loadPublishedFormatCounts()]);
    navTree = tree.map((r) => ({
      slug: r.slug,
      name: r.name,
      count: r.count,
      children: r.children.map((c) => ({ slug: c.slug, name: c.name, count: c.count })),
    }));
    const activeFormats = new Set(activeLandingFormats(formats, LANDING_FORMATS));
    formatCounts = formats.filter((f) => activeFormats.has(f.format));
  } catch {
    // 侧边导航数据读取失败时降级为不含分类树的外壳，不阻塞页面主体渲染。
  }

  return (
    <html lang="zh-CN">
      <body className="bg-white text-slate-900 antialiased">
        <SiteChrome navTree={navTree} formatCounts={formatCounts}>{children}</SiteChrome>
      </body>
    </html>
  );
}
