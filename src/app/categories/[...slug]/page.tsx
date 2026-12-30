import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { queryPublicAssets } from "@/lib/search";
import { loadCategoryNavTree, loadPublishedFormatCounts, type CategoryNavNode } from "@/lib/category-browse";
import { categoryBrowseHref } from "@/lib/browse-url";
import { computeSpecFacets, parseNominalSizeParam, parsePressureRatingParam } from "@/lib/spec-facets";
import { shortCategoryName, CATEGORY_TAGLINES } from "@/lib/category-meta";
import { AssetCard, firstPreviewImageUrl } from "@/components/asset-card";
import { FormatPills, Pagination, SpecFacetBar } from "@/components/browse-filters";
import { CategoryIcon, IconChevronRight, IconCube, IconSearch } from "@/components/icons";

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
    robots: hasFilter || !category.isVisible ? { index: false, follow: true } : { index: true, follow: true },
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
  const pressureRating = parsePressureRatingParam(filters.pn);
  const nominalSize = parseNominalSizeParam(filters.size);
  const q = typeof filters.q === "string" ? filters.q.trim().slice(0, 100) : "";

  const categorySubtreeWhere = {
    status: "published",
    ...(format ? { files: { some: { format } } } : {}),
    categories: { some: { category: { OR: [{ slug: parsed.slugPath }, { slug: { startsWith: `${parsed.slugPath}/` } }] } } },
  };

  const [{ items: assets, total }, navTree, formatCounts, facetMetaRows] = await Promise.all([
    queryPublicAssets({
      q,
      format,
      categorySlug: parsed.slugPath,
      pressureRating,
      nominalSize,
      take: PAGE_SIZE,
      skip: (parsed.page - 1) * PAGE_SIZE,
    }),
    loadCategoryNavTree(),
    loadPublishedFormatCounts(),
    // 规格 facet 候选集按「当前分类（含子树）+ 格式」基础供给聚合，交叉计数在内存纯函数中完成
    prisma.asset.findMany({ where: categorySubtreeWhere, select: { meta: true } }),
  ]);

  const facets = computeSpecFacets(facetMetaRows, { pressureRating, nominalSize });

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
  const hasActiveFilter = Boolean(format || q || pressureRating || nominalSize);

  return (
    <div className="space-y-6">
      <div className="space-y-4">
        <nav aria-label="面包屑" className="flex flex-wrap items-center gap-1 text-xs text-[#8a9099]">
          <a href="/" className="hover:text-brand">首页</a>
          <IconChevronRight className="h-3 w-3" />
          {category.parent && (
            <>
              <a href={`/categories/${category.parent.slug}/`} className="hover:text-brand">{category.parent.name}</a>
              <IconChevronRight className="h-3 w-3" />
            </>
          )}
          <span className="text-[#3c4048]">{category.name}</span>
        </nav>

        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <span className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-brand-soft text-brand">
              <CategoryIcon slug={parsed.slugPath} className="h-6 w-6" />
            </span>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-ink">{category.name}</h1>
              <p className="mt-1 text-xs text-[#8a9099]">
                {CATEGORY_TAGLINES[parsed.slugPath] ? `${CATEGORY_TAGLINES[parsed.slugPath]} · ` : ""}
                共 {total} 个已上架资源{totalPages > 1 ? ` · 第 ${parsed.page}/${totalPages} 页` : ""}
                {category.parent ? "" : "（含下属子分类）"}
              </p>
            </div>
          </div>

          <form action={`/categories/${parsed.slugPath}/`} method="get" className="w-full max-w-xs">
            {format && <input type="hidden" name="format" value={format} />}
            {pressureRating && <input type="hidden" name="pn" value={pressureRating} />}
            {nominalSize && <input type="hidden" name="size" value={nominalSize} />}
            <div className="flex items-center gap-2 rounded-full bg-[#f3f4f6] px-3.5 py-2 transition focus-within:bg-white focus-within:ring-2 focus-within:ring-brand/40">
              <IconSearch className="h-3.5 w-3.5 shrink-0 text-[#8a9099]" />
              <input
                type="search"
                name="q"
                defaultValue={q}
                placeholder={`在「${category.name}」内搜索…`}
                className="min-w-0 flex-1 bg-transparent text-xs text-ink outline-none placeholder:text-[#9ca3af]"
              />
              <button type="submit" className="shrink-0 text-xs font-medium text-brand hover:underline">搜索</button>
            </div>
          </form>
        </div>

        {/* 横向分类胶囊流：父级展示子分类；子级展示「父类全部 + 同级切换」 */}
        {childNavs.length > 0 && (
          <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-1" aria-label="子分类导航">
            <span className="mr-1 shrink-0 text-xs text-[#9ca3af]">子分类</span>
            {childNavs.map((c) => (
              <a
                key={c.slug}
                href={`/categories/${c.slug}/`}
                title={c.name}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs transition ${
                  c.count > 0
                    ? "bg-[#f3f4f6] text-[#3c4048] hover:bg-[#e7e9ed] hover:text-ink"
                    : "bg-[#f7f8f9] text-[#a5abb5] hover:bg-[#eef0f3]"
                }`}
              >
                <CategoryIcon slug={c.slug} className="h-3.5 w-3.5 opacity-70" />
                <span>{shortCategoryName(c.slug, c.name)}</span>
                <span className="text-[#9ca3af]">{c.count}</span>
              </a>
            ))}
          </div>
        )}

        {category.parent && siblingNodes.length > 1 && (
          <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-1 text-xs">
            <a
              href={`/categories/${category.parent.slug}/`}
              className="inline-flex shrink-0 items-center rounded-full bg-[#f3f4f6] px-3.5 py-1.5 font-medium text-[#3c4048] transition hover:bg-[#e7e9ed]"
            >
              {category.parent.name}（全部）
            </a>
            {siblingNodes.map((sib) => {
              const active = sib.slug === parsed.slugPath;
              return (
                <a
                  key={sib.slug}
                  href={`/categories/${sib.slug}/`}
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3.5 py-1.5 transition ${
                    active
                      ? "bg-ink font-medium text-white"
                      : "bg-[#f3f4f6] text-[#3c4048] hover:bg-[#e7e9ed]"
                  }`}
                >
                  <span>{sib.name}</span>
                  <span className={active ? "text-white/65" : "text-[#9ca3af]"}>{sib.count}</span>
                </a>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#fafbfc] px-4 py-3">
          <FormatPills
            options={formatCounts}
            activeFormat={format}
            makeHref={(f) => categoryBrowseHref(parsed.slugPath, { format: f, q, pressureRating, nominalSize })}
          />
          {hasActiveFilter && (
            <a href={`/categories/${parsed.slugPath}/`} className="text-xs font-medium text-brand hover:underline">
              清除筛选
            </a>
          )}
          <SpecFacetBar
            {...facets}
            activePressure={pressureRating}
            activeSize={nominalSize}
            makeHref={(next) =>
              categoryBrowseHref(parsed.slugPath, {
                format,
                q,
                pressureRating: next.pressureRating,
                nominalSize: next.nominalSize,
              })
            }
          />
        </div>
      </div>

      {assets.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#dfe2e7] bg-[#fafbfc] p-12 text-center">
          <IconCube className="mx-auto h-10 w-10 text-slate-300" />
          <p className="mt-3 text-sm font-medium text-[#4b5563]">该分类暂无匹配模型</p>
          <p className="mt-1 text-xs text-[#9ca3af]">
            {hasActiveFilter ? "没有符合当前筛选条件的已上架资源，可尝试清除筛选。" : "该分类暂无已上架资源。"}
          </p>
          {hasActiveFilter && (
            <a href={`/categories/${parsed.slugPath}/`} className="mt-4 inline-block rounded-full bg-brand px-5 py-2 text-xs font-medium text-white hover:bg-brand-hover">
              清除筛选
            </a>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 sm:gap-x-5 lg:grid-cols-4 xl:gap-x-6 2xl:grid-cols-5">
          {assets.map((a) => (
            <AssetCard
              key={a.slug}
              slug={a.slug}
              title={a.title}
              summary={a.summary}
              kind={a.kind}
              thumbUrl={firstPreviewImageUrl(previewById.get(a.id) ?? null)}
              formats={a.formats}
              downloads={a.downloads}
            />
          ))}
        </div>
      )}

      <Pagination
        page={parsed.page}
        totalPages={totalPages}
        makeHref={(p) => categoryBrowseHref(parsed.slugPath, { format, q, pressureRating, nominalSize, page: p })}
      />
    </div>
  );
}
