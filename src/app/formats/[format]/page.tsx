import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { queryPublicAssets } from "@/lib/search";
import { formatBrowseHref, parsePageParam } from "@/lib/browse-url";
import { loadPublishedFormatCounts } from "@/lib/category-browse";
import { activeLandingFormats } from "@/lib/search-tokens";
import { AssetCard, firstPreviewImageUrl } from "@/components/asset-card";
import { Pagination } from "@/components/browse-filters";
import { IconChevronRight, IconCube, IconSearch } from "@/components/icons";
import whitelist from "../../../../config/facet-whitelist.json";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 24;

const FORMAT_DESCRIPTIONS: Record<string, string> = {
  stl: "STL 三角网格模型，适合 3D 打印切片与快速几何预览。下载后请核对模型单位（如 mm）与水密性参数。",
  obj: "OBJ 通用多边形网格模型，适合 Blender、MeshLab、FreeCAD 及三维 CAD 导入查看，常用于多部件装配与外观网格交换。",
  step: "STEP 参数化实体模型，适合 SolidWorks、Fusion 360、FreeCAD 等 CAD 软件直接编辑与装配。",
  dxf: "DXF 二维工程图纸，适合 AutoCAD、激光切割与钣金展开加工，使用前请核对标注与公差。",
};

interface PageProps {
  params: Promise<{ format: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const WHITELIST_FORMATS = whitelist.landing_pages.map((lp) => lp.filter.replace("formats = ", "").trim());

function isWhitelisted(format: string): boolean {
  return WHITELIST_FORMATS.includes(format.toLowerCase());
}

async function loadFormatSupplyCount(format: string): Promise<number> {
  return prisma.asset.count({ where: { status: "published", files: { some: { format: format.toLowerCase() } } } });
}

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const { format: rawFormat } = await params;
  const format = rawFormat.toLowerCase();
  const filters = await searchParams;
  const hasFilter = Object.keys(filters).length > 0;
  const supplyCount = isWhitelisted(format) ? await loadFormatSupplyCount(format) : 0;
  const indexable = isWhitelisted(format) && supplyCount > 0;
  return {
    title: `${format.toUpperCase()} 格式图纸与模型`,
    description: FORMAT_DESCRIPTIONS[format] ?? `${format.toUpperCase()} 格式工业图纸与 3D 模型免费下载`,
    alternates: { canonical: `/formats/${format}/` },
    robots: indexable && !hasFilter ? { index: true, follow: true } : { index: false, follow: true },
  };
}

export default async function FormatLandingPage({ params, searchParams }: PageProps) {
  const { format: rawFormat } = await params;
  const format = rawFormat.toLowerCase();
  if (!isWhitelisted(format)) notFound();
  // 供给与落地页对齐：白名单内但当前 0 供给的格式直接 404（避免软空页与 index 空页），未来上架该格式后自动恢复 200。
  if ((await loadFormatSupplyCount(format)) === 0) notFound();
  const filters = await searchParams;
  const q = typeof filters.q === "string" ? filters.q.trim().slice(0, 100) : "";
  const page = parsePageParam(filters.page);

  const { items: assets, total } = await queryPublicAssets({
    q,
    format,
    take: PAGE_SIZE,
    skip: (page - 1) * PAGE_SIZE,
  });
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (page > totalPages) notFound();

  const ids = assets.map((a) => BigInt(a.id));
  const previewRows = ids.length
    ? await prisma.assetPreview.findMany({ where: { assetId: { in: ids } }, select: { assetId: true, sheets: true } })
    : [];
  const previewById = new Map(previewRows.map((p) => [p.assetId.toString(), p]));

  const formatCounts = await loadPublishedFormatCounts();
  const formats = activeLandingFormats(formatCounts, WHITELIST_FORMATS);

  return (
    <div className="space-y-6">
      <div className="space-y-4">
        <nav aria-label="面包屑" className="flex flex-wrap items-center gap-1 text-xs text-[#8a9099]">
          <a href="/" className="hover:text-brand">首页</a>
          <IconChevronRight className="h-3 w-3" />
          <span className="text-[#3c4048]">{format.toUpperCase()} 格式</span>
        </nav>

        <div className="no-scrollbar flex items-center gap-2 overflow-x-auto" role="group" aria-label="格式落地页切换">
          {formats.map((f) => (
            <a
              key={f}
              href={`/formats/${f}/`}
              className={`shrink-0 rounded-full px-4 py-2 text-sm font-medium transition ${
                f === format
                  ? "bg-ink text-white"
                  : "bg-[#f3f4f6] text-[#4b5563] hover:bg-[#e7e9ed] hover:text-ink"
              }`}
            >
              {f.toUpperCase()}
            </a>
          ))}
        </div>

        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-ink">{format.toUpperCase()} 格式模型</h1>
            {FORMAT_DESCRIPTIONS[format] && (
              <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-[#6b7280]">{FORMAT_DESCRIPTIONS[format]}</p>
            )}
            <p className="mt-2 text-xs text-[#8a9099]">
              共 {total} 个已上架资源{totalPages > 1 ? ` · 第 ${page}/${totalPages} 页` : ""}
            </p>
          </div>

          <form action={`/formats/${format}/`} method="get" className="w-full max-w-xs">
            <div className="flex items-center gap-2 rounded-full bg-[#f3f4f6] px-3.5 py-2 transition focus-within:bg-white focus-within:ring-2 focus-within:ring-brand/40">
              <IconSearch className="h-3.5 w-3.5 shrink-0 text-[#8a9099]" />
              <input
                type="search"
                name="q"
                defaultValue={q}
                placeholder={`在 ${format.toUpperCase()} 资源内搜索…`}
                className="min-w-0 flex-1 bg-transparent text-xs text-ink outline-none placeholder:text-[#9ca3af]"
              />
              <button type="submit" className="shrink-0 text-xs font-medium text-brand hover:underline">搜索</button>
            </div>
          </form>
        </div>

        {q && (
          <p className="text-xs text-[#6b7280]">
            当前搜索：<span className="font-medium text-ink">「{q}」</span>
            <a href={`/formats/${format}/`} className="ml-3 text-brand hover:underline">清除</a>
          </p>
        )}
      </div>

      {assets.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#dfe2e7] bg-[#fafbfc] p-12 text-center">
          <IconCube className="mx-auto h-10 w-10 text-slate-300" />
          <p className="mt-3 text-sm font-medium text-[#4b5563]">
            {q ? `没有匹配的 ${format.toUpperCase()} 资源` : `暂无 ${format.toUpperCase()} 格式已上架资源`}
          </p>
          {q && <p className="mt-1 text-xs text-[#9ca3af]">试试其他型号或标准关键词。</p>}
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

      <Pagination page={page} totalPages={totalPages} makeHref={(p) => formatBrowseHref(format, { q, page: p })} />
    </div>
  );
}
