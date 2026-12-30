import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { queryPublicAssets } from "@/lib/search";
import { loadCategoryNavTree, loadPublishedFormatCounts } from "@/lib/category-browse";
import { homeBrowseHref, parsePageParam } from "@/lib/browse-url";
import { AssetCard, firstPreviewImageUrl } from "@/components/asset-card";
import { FormatPills, Pagination } from "@/components/browse-filters";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 24;

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata({ searchParams }: PageProps): Promise<Metadata> {
  const params = await searchParams;
  // 文档 §7：?q=、?format=、?page= 等搜索/筛选参数 noindex，canonical 回基础页。
  const hasQuery = Object.keys(params).some((k) => ["q", "format", "page"].includes(k)) && Object.keys(params).length > 0;
  return hasQuery
    ? { alternates: { canonical: "/" }, robots: { index: false, follow: true } }
    : { alternates: { canonical: "/" }, robots: { index: true, follow: true } };
}

export default async function HomePage({ searchParams }: PageProps) {
  const params = await searchParams;
  const q = typeof params.q === "string" ? params.q.trim().slice(0, 100) : "";
  const rawFormat = typeof params.format === "string" ? params.format.trim().toLowerCase() : "";
  const format = /^[a-z0-9]{1,12}$/.test(rawFormat) ? rawFormat : "";
  const page = parsePageParam(params.page);
  const isFiltering = Boolean(q || format);

  const [{ items: assets, total }, navTree, formatCounts] = await Promise.all([
    queryPublicAssets({ q, format, take: PAGE_SIZE, skip: (page - 1) * PAGE_SIZE }),
    loadCategoryNavTree(),
    loadPublishedFormatCounts(),
  ]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (page > totalPages) notFound();

  // 卡片缩略图批量获取
  const ids = assets.map((a) => BigInt(a.id));
  const previewRows = ids.length
    ? await prisma.assetPreview.findMany({ where: { assetId: { in: ids } }, select: { assetId: true, sheets: true } })
    : [];
  const previewById = new Map(previewRows.map((p) => [p.assetId.toString(), p]));

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">工业图纸与 3D 模型资料库</h1>
        <p className="mt-2 text-sm text-slate-600">全部免费、免登录下载；每个资源附格式、单位与几何参数，先看预览再决定。</p>
        <form action="/" method="get" className="mt-4 flex max-w-xl gap-2">
          {format && <input type="hidden" name="format" value={format} />}
          <input
            type="search"
            name="q"
            defaultValue={q}
            placeholder="搜索型号或标准，如 DN65、PN10、法兰、轴承座…"
            className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-500"
          />
          <button type="submit" className="shrink-0 rounded-lg bg-slate-900 px-4 py-2 text-sm text-white hover:bg-slate-700">搜索</button>
          {(isFiltering || page > 1) && <a href="/" className="self-center text-xs text-slate-500 hover:text-slate-900 hover:underline">清除</a>}
        </form>
        <div className="mt-3">
          <FormatPills options={formatCounts} activeFormat={format} makeHref={(f) => homeBrowseHref({ q, format: f })} />
        </div>
      </div>

      {!isFiltering && navTree.length > 0 && (
        <section aria-label="按分类浏览" className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
          {navTree.map((root) => (
            <div key={root.slug}>
              <div className="flex flex-wrap items-center gap-3">
                <a href={`/categories/${root.slug}/`} className="text-sm font-semibold text-slate-900 hover:text-blue-700 hover:underline">
                  {root.name} <span className="font-normal text-slate-500">({root.count})</span> →
                </a>
              </div>
              {root.children.length > 0 && (
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {root.children.map((child) => (
                    <a
                      key={child.slug}
                      href={`/categories/${child.slug}/`}
                      className={`rounded-md border px-2.5 py-1 text-xs transition ${
                        child.count > 0
                          ? "border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-400 hover:bg-white"
                          : "border-slate-100 bg-white text-slate-400 hover:border-slate-200"
                      }`}
                    >
                      {child.name} <span className="ml-0.5 text-slate-400">{child.count}</span>
                    </a>
                  ))}
                </div>
              )}
            </div>
          ))}
        </section>
      )}

      <section className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold text-slate-900">
            {isFiltering ? "筛选结果" : "最新上架"}
            <span className="ml-2 text-xs font-normal text-slate-500">共 {total} 个已上架资源{totalPages > 1 ? ` · 第 ${page}/${totalPages} 页` : ""}</span>
          </h2>
          {isFiltering && (
            <p className="text-xs text-slate-500">
              {q ? <>关键词「{q}」 </> : null}
              {format ? <>格式 {format.toUpperCase()}</> : null}
            </p>
          )}
        </div>

        {assets.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
            {isFiltering ? "没有匹配的资源，试试标准号（如 HG/T 20592）或型号，或清除筛选条件。" : "暂无已上架资源。完成本地预处理与 Admin 审核后即可显示。"}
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
                thumbUrl={firstPreviewImageUrl(previewById.get(asset.id) ?? null)}
                formats={asset.formats}
              />
            ))}
          </div>
        )}

        <Pagination page={page} totalPages={totalPages} makeHref={(p) => homeBrowseHref({ q, format, page: p })} />
      </section>
    </div>
  );
}
