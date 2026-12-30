import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { queryPublicAssets } from "@/lib/search";
import { loadCategoryNavTree, loadPublishedFormatCounts, type CategoryNavNode } from "@/lib/category-browse";
import { homeBrowseHref, parsePageParam } from "@/lib/browse-url";
import { shortCategoryName } from "@/lib/category-meta";
import { AssetCard, firstPreviewImageUrl } from "@/components/asset-card";
import { FormatPills, Pagination } from "@/components/browse-filters";
import { CategoryIcon, IconCube, IconDownload, IconShield } from "@/components/icons";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 24;
const CATEGORY_PARAM_PATTERN = /^[a-z0-9-]+(?:\/[a-z0-9-]+)?$/;

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function findNavNode(nodes: CategoryNavNode[], slug: string): CategoryNavNode | null {
  for (const n of nodes) {
    if (n.slug === slug) return n;
    const hit = findNavNode(n.children, slug);
    if (hit) return hit;
  }
  return null;
}

export async function generateMetadata({ searchParams }: PageProps): Promise<Metadata> {
  const params = await searchParams;
  // 文档 §7：?category=、?q=、?format=、?page= 等筛选参数 noindex，canonical 回基础页；正式落地页用 /categories/<slug>/。
  const hasQuery =
    Object.keys(params).some((k) => ["category", "q", "format", "page"].includes(k)) && Object.keys(params).length > 0;
  return hasQuery
    ? { alternates: { canonical: "/" }, robots: { index: false, follow: true } }
    : { alternates: { canonical: "/" }, robots: { index: true, follow: true } };
}

export default async function HomePage({ searchParams }: PageProps) {
  const params = await searchParams;
  const q = typeof params.q === "string" ? params.q.trim().slice(0, 100) : "";
  const rawFormat = typeof params.format === "string" ? params.format.trim().toLowerCase() : "";
  const format = /^[a-z0-9]{1,12}$/.test(rawFormat) ? rawFormat : "";
  const rawCategory = typeof params.category === "string" ? params.category.trim().slice(0, 120) : "";
  const requestedCategory = CATEGORY_PARAM_PATTERN.test(rawCategory) ? rawCategory : "";
  const page = parsePageParam(params.page);

  const [{ items: assets, total }, navTree, formatCounts, globalTotal] = await Promise.all([
    queryPublicAssets({
      q,
      format,
      categorySlug: requestedCategory,
      take: PAGE_SIZE,
      skip: (page - 1) * PAGE_SIZE,
    }),
    loadCategoryNavTree(),
    loadPublishedFormatCounts(),
    prisma.asset.count({ where: { status: "published" } }),
  ]);

  const activeCategory = requestedCategory ? findNavNode(navTree, requestedCategory) : null;
  // 指定了分类但不存在或不可见时返回 404（与超范围分页一致，避免把 0 结果误当正常筛选）。
  if (requestedCategory && !activeCategory) notFound();
  const activeCategorySlug = activeCategory?.slug ?? "";
  const isFiltering = Boolean(q || format || activeCategorySlug);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (page > totalPages) notFound();

  // 卡片缩略图批量获取
  const ids = assets.map((a) => BigInt(a.id));
  const previewRows = ids.length
    ? await prisma.assetPreview.findMany({ where: { assetId: { in: ids } }, select: { assetId: true, sheets: true } })
    : [];
  const previewById = new Map(previewRows.map((p) => [p.assetId.toString(), p]));

  // Hero 在首页所有筛选/翻页下常驻，消除切换时的大块布局跳动；统计数字固定用全局已上架数而非筛选结果数。
  const allCategories = navTree.flatMap((r) => r.children);
  const rootSlug = navTree[0]?.slug ?? "mechanical";
  const hotKeywords = ["DN65", "PN10", "法兰", "螺母", "弯头"];
  const headingText = q
    ? `搜索「${q}」`
    : activeCategory
      ? activeCategory.name
      : isFiltering
        ? "筛选结果"
        : page > 1
          ? "最新上架"
          : "精选模型";

  return (
    <div className="space-y-7">
      <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#15291e] via-[#123a24] to-[#0a6e30] px-6 py-7 text-white sm:px-8 sm:py-9">
        <div
          className="pointer-events-none absolute inset-0 opacity-15"
          style={{
            backgroundImage:
              "radial-gradient(circle at 85% 20%, rgba(255,255,255,0.45), transparent 40%), linear-gradient(rgba(255,255,255,0.08) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.08) 1px, transparent 1px)",
            backgroundSize: "auto, 32px 32px, 32px 32px",
          }}
        />
        <div className="relative flex flex-col justify-between gap-6 lg:flex-row lg:items-center">
          <div className="max-w-2xl space-y-3.5">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3 py-1 text-xs font-medium text-[#b9f6ca] ring-1 ring-white/15">
              <IconShield className="h-3.5 w-3.5" />
              标准建模 · 免费免登录下载
            </span>
            <h1 className="text-2xl font-bold leading-tight tracking-tight sm:text-3xl">工业标准件与 3D 模型资料库</h1>
            <p className="text-sm leading-relaxed text-white/75">
              HG/T 20592 法兰 · GB/T 6170 螺母 · GB/T 12459 弯头，真实尺寸建模并附几何与水密性参数。
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
              <span className="mr-1 text-white/60">热门搜索</span>
              {hotKeywords.map((kw) => {
                const active = q === kw;
                return (
                  <Link
                    key={kw}
                    href={`/?q=${encodeURIComponent(kw)}`}
                    scroll={false}
                    aria-current={active ? "true" : undefined}
                    className={`rounded-full px-3 py-1 ring-1 transition ${
                      active
                        ? "bg-white font-semibold text-[#0a5c29] ring-white"
                        : "bg-white/12 text-white/90 ring-white/10 hover:bg-white/22"
                    }`}
                  >
                    {kw}
                  </Link>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 lg:min-w-[330px] lg:grid-cols-1 lg:gap-2.5 xl:grid-cols-3">
            <div className="rounded-2xl bg-white/10 p-3.5 ring-1 ring-white/12 backdrop-blur-sm lg:col-span-1">
              <div className="text-2xl font-bold tabular-nums" data-testid="hero-total-models">
                {globalTotal}
              </div>
              <div className="mt-0.5 text-xs text-white/70">已上架模型</div>
            </div>
            <div className="rounded-2xl bg-white/10 p-3.5 ring-1 ring-white/12 backdrop-blur-sm">
              <div className="text-2xl font-bold tabular-nums">{allCategories.length}</div>
              <div className="mt-0.5 text-xs text-white/70">细分类目</div>
            </div>
            <div className="rounded-2xl bg-white/10 p-3.5 ring-1 ring-white/12 backdrop-blur-sm">
              <div className="text-2xl font-bold text-[#7bf0a4]">100%</div>
              <div className="mt-0.5 text-xs text-white/70">免费直链</div>
            </div>
          </div>
        </div>
      </section>

      {allCategories.length > 0 && (
        <section aria-label="按分类浏览" className="space-y-3.5">
          <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-0.5">
            <Link
              href={homeBrowseHref({ q, format })}
              scroll={false}
              aria-current={!activeCategorySlug ? "true" : undefined}
              className={`mr-1 inline-flex shrink-0 items-center rounded-full px-4 py-2 text-sm font-medium transition ${
                !activeCategorySlug
                  ? "bg-ink text-white"
                  : "bg-[#f3f4f6] text-[#3c4048] hover:bg-[#e7e9ed] hover:text-ink"
              }`}
            >
              全部
            </Link>
            {allCategories.map((c) => {
              const active = activeCategorySlug === c.slug;
              return (
                <Link
                  key={c.slug}
                  href={homeBrowseHref({ q, format, category: active ? undefined : c.slug })}
                  scroll={false}
                  title={`${c.name}（${c.count} 个资源）`}
                  aria-current={active ? "true" : undefined}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-4 py-2 text-sm transition ${
                    active
                      ? "bg-ink font-medium text-white"
                      : c.count > 0
                        ? "bg-[#f3f4f6] text-[#3c4048] hover:bg-[#e7e9ed] hover:text-ink"
                        : "bg-[#f7f8f9] text-[#a5abb5] hover:bg-[#eef0f3]"
                  }`}
                >
                  <CategoryIcon
                    slug={c.slug}
                    className={`h-3.5 w-3.5 ${active ? "text-white/85" : "text-[#7d8590]"}`}
                  />
                  <span>{shortCategoryName(c.slug, c.name)}</span>
                  <span className={`text-xs ${active ? "text-white/65" : "text-[#9ca3af]"}`}>{c.count}</span>
                </Link>
              );
            })}
            {activeCategory ? (
              <Link
                href={`/categories/${activeCategory.slug}/`}
                data-testid="enter-category-page"
                className="shrink-0 rounded-full px-3 py-2 text-xs font-medium text-brand transition hover:bg-brand-soft"
              >
                进入「{shortCategoryName(activeCategory.slug, activeCategory.name)}」分类页 →
              </Link>
            ) : (
              <Link
                href={`/categories/${rootSlug}/`}
                className="shrink-0 rounded-full px-3 py-2 text-xs font-medium text-brand transition hover:bg-brand-soft"
              >
                查看全部 →
              </Link>
            )}
          </div>
        </section>
      )}

      <section className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#f3f4f6] pb-3.5">
          <h2 className="text-lg font-semibold text-ink">
            {headingText}
            <span className="ml-2.5 text-xs font-normal text-[#9ca3af]">
              共 {total} 个已上架资源{totalPages > 1 ? ` · 第 ${page}/${totalPages} 页` : ""}
            </span>
            {isFiltering && (
              <Link href="/" scroll={false} className="ml-3 text-xs font-medium text-brand hover:underline">
                清除筛选
              </Link>
            )}
          </h2>
          <div className="flex flex-wrap items-center gap-4">
            <FormatPills
              options={formatCounts}
              activeFormat={format}
              makeHref={(f) => homeBrowseHref({ category: activeCategorySlug, q, format: f })}
            />
            <span className="hidden items-center gap-1 text-xs font-medium text-brand xl:inline-flex">
              <IconDownload className="h-3.5 w-3.5" /> 无需注册登录
            </span>
          </div>
        </div>

        {assets.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#dfe2e7] bg-[#fafbfc] p-12 text-center">
            <IconCube className="mx-auto h-10 w-10 text-slate-300" />
            <p className="mt-3 text-sm font-medium text-[#4b5563]">
              {activeCategory ? `「${activeCategory.name}」下暂无匹配模型` : isFiltering ? "没有匹配的资源" : "暂无已上架资源"}
            </p>
            <p className="mt-1.5 text-xs text-[#9ca3af]">
              {isFiltering
                ? "可切换其他分类或格式，或清除筛选条件浏览全部已上架模型。"
                : "完成本地预处理与 Admin 审核后即可显示。"}
            </p>
            {isFiltering && (
              <Link
                href="/"
                scroll={false}
                className="mt-4 inline-block rounded-full bg-brand px-5 py-2 text-xs font-medium text-white hover:bg-brand-hover"
              >
                清除筛选，浏览全部
              </Link>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 sm:gap-x-5 lg:grid-cols-4 xl:gap-x-6 2xl:grid-cols-5">
            {assets.map((asset) => (
              <AssetCard
                key={asset.slug}
                slug={asset.slug}
                title={asset.title}
                summary={asset.summary}
                kind={asset.kind}
                thumbUrl={firstPreviewImageUrl(previewById.get(asset.id) ?? null)}
                formats={asset.formats}
                downloads={asset.downloads}
              />
            ))}
          </div>
        )}

        <Pagination
          page={page}
          totalPages={totalPages}
          makeHref={(p) => homeBrowseHref({ category: activeCategorySlug, q, format, page: p })}
        />
      </section>
    </div>
  );
}
