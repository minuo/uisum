import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { queryPublicAssets } from "@/lib/search";
import { loadCategoryNavTree, loadPublishedFormatCounts, type CategoryNavNode } from "@/lib/category-browse";
import { categoryBrowseHref } from "@/lib/browse-url";
import { AssetCard, firstPreviewImageUrl } from "@/components/asset-card";
import { FormatPills, Pagination } from "@/components/browse-filters";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 24;

interface PageProps {
  params: Promise<{ slug: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

// 支持 /categories/<slug>/ 与 /categories/<slug>/page/N/（slug 本身最多两段 a/b）。
function parseCategorySegments(segments: string[]): { slugPath: string; page: number } | null {
  let rest = segments;
  let page = 1;
  if (segments.length >= 2 && segments[segments.length - 2] === "page") {
    const numStr = segments[segments.length - 1];
    if (!numStr || !/^\d+$/.test(numStr)) return null;
    page = Number(numStr);
    if (page < 1) return null;
    rest = segments.slice(0, -2);
  }
  if (rest.length === 0 || rest.length > 2 || rest.includes("page")) return null;
  return { slugPath: rest.join("/"), page };
}

function findNavNode(nodes: CategoryNavNode[], slug: string): CategoryNavNode | null {
  for (const n of nodes) {
    if (n.slug === slug) return n;
    const hit = findNavNode(n.children, slug);
    if (hit) return hit;
  }
  return null;
}

async function loadCategory(slugPath: string) {
  return prisma.category.findUnique({
    where: { slug: slugPath },
    include: { parent: true },
  });
}

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const parsed = parseCategorySegments((await params).slug);
  if (!parsed) return { title: "分类不存在", robots: { index: false } };
  const category = await loadCategory(parsed.slugPath);
  if (!category) return { title: "分类不存在", robots: { index: false } };
  const filters = await searchParams;
  const hasFilter = Object.keys(filters).length > 0;
  const canonical = hasFilter || parsed.page === 1
    ? `/categories/${parsed.slugPath}/`
    : `/categories/${parsed.slugPath}/page/${parsed.page}/`;
  return {
    title: parsed.page > 1 ? `${category.name}（第 ${parsed.page} 页）` : category.name,
    description: `${category.name} 分类下的工业图纸与 3D 模型免费下载`,
    alternates: { canonical },
    robots: hasFilter ? { index: false, follow: true } : { index: true, follow: true },
  };
}

export default async function CategoryPage({ params, searchParams }: PageProps) {
  const rawSlug = (await params).slug;
  const parsed = parseCategorySegments(rawSlug);
  if (!parsed) notFound();
  const filters = await searchParams;
  const hasFilter = Object.keys(filters).length > 0;

  // 契约：/page/1/ 统一 308 收敛到基础分类页；筛选参数页 canonical 回基础页。
  if (parsed.page === 1 && !hasFilter && rawSlug.includes("page")) {
    permanentRedirect(`/categories/${parsed.slugPath}/`);
  }

  const category = await loadCategory(parsed.slugPath);
  if (!category) notFound();

  const rawFormat = typeof filters.format === "string" ? filters.format.trim().toLowerCase() : "";
  const format = /^[a-z0-9]{1,12}$/.test(rawFormat) ? rawFormat : "";
  const q = typeof filters.q === "string" ? filters.q.trim().slice(0, 100) : "";

  const [{ items: assets, total }, navTree, formatCounts] = await Promise.all([
    queryPublicAssets({
      q,
      format,
      categorySlug: parsed.slugPath,
      take: PAGE_SIZE,
      skip: (parsed.page - 1) * PAGE_SIZE,
    }),
    loadCategoryNavTree(),
    loadPublishedFormatCounts(),
  ]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (total === 0 ? parsed.page > 1 : parsed.page > totalPages) notFound();

  const ids = assets.map((a) => BigInt(a.id));
  const previewRows = ids.length
    ? await prisma.assetPreview.findMany({ where: { assetId: { in: ids } }, select: { assetId: true, sheets: true } })
    : [];
  const previewById = new Map(previewRows.map((p) => [p.assetId.toString(), p]));

  const currentNav = findNavNode(navTree, parsed.slugPath);
  const siblingNodes = currentNav
    ? (navTree.find((r) => currentNav.slug.startsWith(`${r.slug}/`))?.children ?? [])
    : [];
  const childNavs = currentNav?.children ?? [];
  const hasActiveFilter = Boolean(format || q);

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <nav aria-label="面包屑" className="text-xs text-slate-500">
          <a href="/" className="hover:text-slate-900 hover:underline">首页</a>
          {category.parent && (
            <>
              <span className="mx-1.5">/</span>
              <a href={`/categories/${category.parent.slug}/`} className="hover:text-slate-900 hover:underline">{category.parent.name}</a>
            </>
          )}
          <span className="mx-1.5">/</span>
          <span className="text-slate-700">{category.name}</span>
        </nav>

        <div>
          <h1 className="text-2xl font-semibold">{category.name}</h1>
          <p className="mt-1 text-xs text-slate-500">
            共 {total} 个已上架资源{totalPages > 1 ? ` · 第 ${parsed.page}/${totalPages} 页` : ""}
            {category.parent ? "（当前分类）" : "（含下属子分类）"}
          </p>
        </div>

        {childNavs.length > 0 && (
          <div className="flex flex-wrap items-center gap-2" aria-label="子分类导航">
            <span className="mr-1 text-xs text-slate-500">子分类</span>
            {childNavs.map((c) => (
              <a
                key={c.slug}
                href={`/categories/${c.slug}/`}
                className={`rounded-md border px-2.5 py-1 text-xs transition ${
                  c.count > 0
                    ? "border-slate-200 bg-white text-slate-700 hover:border-slate-400"
                    : "border-slate-100 bg-white text-slate-400"
                }`}
              >
                {c.name} <span className="text-slate-400">{c.count}</span>
              </a>
            ))}
          </div>
        )}

        {category.parent && siblingNodes.length > 1 && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <a
              href={`/categories/${category.parent.slug}/`}
              className="rounded-md border border-slate-300 bg-slate-100 px-2.5 py-1 font-medium text-slate-800 hover:bg-slate-200"
            >
              {category.parent.name}（全部）
            </a>
            {siblingNodes.map((sib) => (
              <a
                key={sib.slug}
                href={`/categories/${sib.slug}/`}
                className={`rounded-md border px-2.5 py-1 transition ${
                  sib.slug === parsed.slugPath
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-200 bg-white text-slate-600 hover:border-slate-400"
                }`}
              >
                {sib.name} <span className={sib.slug === parsed.slugPath ? "text-slate-300" : "text-slate-400"}>{sib.count}</span>
              </a>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-4">
          <FormatPills
            options={formatCounts}
            activeFormat={format}
            makeHref={(f) => categoryBrowseHref(parsed.slugPath, { format: f, q })}
          />
          {hasActiveFilter && (
            <a href={`/categories/${parsed.slugPath}/`} className="text-xs text-slate-500 hover:text-slate-900 hover:underline">清除筛选</a>
          )}
        </div>

        <form action={`/categories/${parsed.slugPath}/`} method="get" className="flex max-w-md gap-2">
          {format && <input type="hidden" name="format" value={format} />}
          <input
            type="search"
            name="q"
            defaultValue={q}
            placeholder={`在「${category.name}」内搜索型号或标准…`}
            className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs outline-none focus:border-slate-500"
          />
          <button type="submit" className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs hover:bg-slate-100">搜索</button>
        </form>
      </div>

      {assets.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
          {hasActiveFilter ? "该分类下没有符合筛选条件的已上架资源，可尝试清除筛选。" : "该分类暂无已上架资源。"}
        </p>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {assets.map((a) => (
            <AssetCard
              key={a.slug}
              slug={a.slug}
              title={a.title}
              summary={a.summary}
              kind={a.kind}
              thumbUrl={firstPreviewImageUrl(previewById.get(a.id) ?? null)}
              formats={a.formats}
            />
          ))}
        </div>
      )}

      <Pagination
        page={parsed.page}
        totalPages={totalPages}
        makeHref={(p) => categoryBrowseHref(parsed.slugPath, { format, q, page: p })}
      />
    </div>
  );
}
