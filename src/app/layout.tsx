import type { Metadata } from "next";
import "./globals.css";

const base = process.env.PUBLIC_BASE_URL ?? "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(base),
  title: { default: "UISUM · 工业图纸与 3D 模型免费下载", template: "%s | UISUM" },
  description: "面向工程师与创客的工业图纸、3D 模型与技术参数资料库，免费免登录下载。",
  robots: { index: true, follow: true },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">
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
      </body>
    </html>
  );
}
