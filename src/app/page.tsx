import type { Metadata } from "next";
import { prisma } from "@/lib/prisma";
import { searchPublishedAssets } from "@/lib/search";
import { AssetCard, firstPreviewImageUrl } from "@/components/asset-card";

export const dynamic = "force-dynamic";

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata({ searchParams }: PageProps): Promise<Metadata> {
  const params = await searchParams;
  const hasQuery = Boolean(params.q || params.format);
  // 文档 §7：?q=、?format= 等搜索/筛选参数 noindex，canonical 回基础页。
  return hasQuery
    ? { alternates: { canonical: "/" }, robots: { index: false, follow: true } }
    : { alternates: { canonical: "/" }, robots: { index: true, follow: true } };
}

export default async function HomePage({ searchParams }: PageProps) {
  const params = await searchParams;
  const q = typeof params.q === "string" ? params.q.trim() : "";
  const format = typeof params.format === "string" ? params.format.trim() : "";
  const isSearching = Boolean(q || format);

  const assets = isSearching
    ? await searchPublishedAssets({ q, format, take: 48 })
    : await prisma.asset.findMany({
        where: { status: "published" },
        select: { id: true, slug: true, title: true, summary: true, kind: true, publishedAt: true, preview: { select: { sheets: true } } },
        orderBy: { publishedAt: "desc" },
        take: 48,
      }).then((rows) => rows.map((r) => ({ ...r, id: r.id.toString() })));

  const slugs = assets.map((a) => a.slug);
  const thumbRows = await prisma.assetPreview.findMany({
    where: { asset: { slug: { in: slugs } } },
    select: { sheets: true, asset: { select: { slug: true } } },
  });
  const thumbBySlug = new Map(thumbRows.map((r) => [r.asset.slug, firstPreviewImageUrl(r)]));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">工业图纸与 3D 模型资料库</h1>
        <p className="mt-2 text-sm text-slate-600">全部免费、免登录下载；每个资源附格式、单位与几何参数，先看预览再决定。</p>
        <form action="/" method="get" className="mt-4 flex max-w-xl gap-2">
          <input
            type="search"
            name="q"
            defaultValue={q}
            placeholder="搜索型号或标准，如 DN65、PN10、法兰、轴承座…"
            className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-500"
          />
          <button type="submit" className="rounded-lg bg-slate-900 px-4 py-2 text-sm text-white hover:bg-slate-700">搜索</button>
          {isSearching && <a href="/" className="self-center text-xs text-slate-500 underline">清除</a>}
        </form>
      </div>

      {isSearching && (
        <p className="text-sm text-slate-600">
          {q ? <>关键词「{q}」</> : null}
          {format ? <> 格式 {format.toUpperCase()}</> : null} 共找到 {assets.length} 个已上架资源。
        </p>
      )}

      {assets.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
          {isSearching ? "没有匹配的资源，试试标准号（如 HG/T 20592）或型号。" : "暂无已上架资源。完成本地预处理与 Admin 审核后即可显示。"}
        </p>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {assets.map((asset) => (
            <AssetCard
              key={asset.slug}
              slug={asset.slug}
              title={asset.title}
              summary={asset.summary}
              kind={asset.kind}
              thumbUrl={thumbBySlug.get(asset.slug) ?? null}
            />
          ))}
        </div>
      )}
    </div>
  );
}
