import type { Metadata } from "next";
import { AssetCard, firstPreviewImageUrl } from "@/components/asset-card";
import { notFound, permanentRedirect } from "next/navigation";
import { prisma } from "@/lib/prisma";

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

async function loadCategory(slugPath: string) {
  return prisma.category.findUnique({ where: { slug: slugPath } });
}

// 父级分类聚合自身 + 所有子分类下的已上架资源。
function categoryAssetWhere(slugPath: string) {
  return {
    status: "published",
    categories: {
      some: {
        category: {
          OR: [{ slug: slugPath }, { slug: { startsWith: `${slugPath}/` } }],
        },
      },
    },
  };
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
  const parsed = parseCategorySegments((await params).slug);
  if (!parsed) notFound();
  const filters = await searchParams;
  const hasFilter = Object.keys(filters).length > 0;

  // 契约：/page/1/ 统一 308 收敛到基础分类页；筛选参数页 canonical 回基础页。
  if (parsed.page === 1 && !hasFilter && (await params).slug.includes("page")) {
    permanentRedirect(`/categories/${parsed.slugPath}/`);
  }

  const category = await loadCategory(parsed.slugPath);
  if (!category) notFound();

  const where = categoryAssetWhere(parsed.slugPath);
  const total = await prisma.asset.count({ where });
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (total === 0 ? parsed.page > 1 : parsed.page > totalPages) notFound();

  const assets = await prisma.asset.findMany({
    where,
    select: { id: true, slug: true, title: true, summary: true, kind: true, preview: { select: { sheets: true } } },
    orderBy: { publishedAt: "desc" },
    skip: (parsed.page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
  });

  const pageHref = (p: number) => (p <= 1 ? `/categories/${parsed.slugPath}/` : `/categories/${parsed.slugPath}/page/${p}/`);
  const pageNums = Array.from({ length: totalPages }, (_, i) => i + 1).filter(
    (p) => p === 1 || p === totalPages || Math.abs(p - parsed.page) <= 2,
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">{category.name}</h1>
        {total > 0 && <p className="mt-1 text-xs text-slate-500">共 {total} 个已上架资源{totalPages > 1 ? ` · 第 ${parsed.page}/${totalPages} 页` : ""}</p>}
      </div>
      {assets.length === 0 ? (
        <p className="text-sm text-slate-500">该分类暂无已上架资源。</p>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {assets.map((a) => (
            <AssetCard
              key={a.slug}
              slug={a.slug}
              title={a.title}
              summary={a.summary}
              kind={a.kind}
              thumbUrl={firstPreviewImageUrl(a.preview)}
            />
          ))}
        </div>
      )}

      {totalPages > 1 && (
        <nav aria-label="分页导航" className="flex flex-wrap items-center gap-2 text-sm">
          {parsed.page > 1 && <a href={pageHref(parsed.page - 1)} className="rounded border border-slate-300 bg-white px-3 py-1">上一页</a>}
          {pageNums.map((p, idx) => {
            const prev = pageNums[idx - 1];
            return (
              <span key={p} className="flex items-center gap-2">
                {prev !== undefined && p - prev > 1 && <span className="text-slate-400">…</span>}
                {p === parsed.page ? (
                  <span aria-current="page" className="rounded bg-slate-900 px-3 py-1 text-white">{p}</span>
                ) : (
                  <a href={pageHref(p)} className="rounded border border-slate-300 bg-white px-3 py-1 hover:bg-slate-50">{p}</a>
                )}
              </span>
            );
          })}
          {parsed.page < totalPages && <a href={pageHref(parsed.page + 1)} className="rounded border border-slate-300 bg-white px-3 py-1">下一页</a>}
        </nav>
      )}
    </div>
  );
}
