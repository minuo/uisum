import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { queryPublicAssets } from "@/lib/search";
import { formatBrowseHref, parsePageParam } from "@/lib/browse-url";
import { AssetCard, firstPreviewImageUrl } from "@/components/asset-card";
import { Pagination } from "@/components/browse-filters";
import whitelist from "../../../../config/facet-whitelist.json";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 24;

const FORMAT_DESCRIPTIONS: Record<string, string> = {
  stl: "STL 三角网格模型，适合 3D 打印切片与快速几何预览。下载后请核对模型单位（如 mm）与水密性参数。",
  step: "STEP 参数化实体模型，适合 SolidWorks、Fusion 360、FreeCAD 等 CAD 软件直接编辑与装配。",
  dxf: "DXF 二维工程图纸，适合 AutoCAD、激光切割与钣金展开加工，使用前请核对标注与公差。",
};

interface PageProps {
  params: Promise<{ format: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function isWhitelisted(format: string): boolean {
  return whitelist.landing_pages.some((lp) => lp.filter === `formats = ${format}`);
}

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const { format } = await params;
  const filters = await searchParams;
  const hasFilter = Object.keys(filters).length > 0;
  const indexable = isWhitelisted(format);
  return {
    title: `${format.toUpperCase()} 格式图纸与模型`,
    description: FORMAT_DESCRIPTIONS[format] ?? `${format.toUpperCase()} 格式工业图纸与 3D 模型免费下载`,
    alternates: { canonical: `/formats/${format}/` },
    robots: indexable && !hasFilter ? { index: true, follow: true } : { index: false, follow: true },
  };
}

export default async function FormatLandingPage({ params, searchParams }: PageProps) {
  const { format } = await params;
  if (!isWhitelisted(format)) notFound();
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

  const formats = whitelist.landing_pages.map((lp) => lp.filter.replace("formats = ", "").trim());

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <nav aria-label="面包屑" className="text-xs text-slate-500">
          <a href="/" className="hover:text-slate-900 hover:underline">首页</a>
          <span className="mx-1.5">/</span>
          <span className="text-slate-700">{format.toUpperCase()} 格式</span>
        </nav>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="格式落地页切换">
          {formats.map((f) => (
            <a
              key={f}
              href={`/formats/${f}/`}
              className={`rounded-full px-3.5 py-1 text-xs font-medium ${
                f === format
                  ? "bg-slate-900 text-white"
                  : "border border-slate-200 bg-white text-slate-600 hover:border-slate-400"
              }`}
            >
              {f.toUpperCase()}
            </a>
          ))}
        </div>
        <h1 className="text-2xl font-semibold">{format.toUpperCase()} 格式资源</h1>
        {FORMAT_DESCRIPTIONS[format] && <p className="max-w-3xl text-sm text-slate-600">{FORMAT_DESCRIPTIONS[format]}</p>}
        <p className="text-xs text-slate-500">共 {total} 个已上架资源{totalPages > 1 ? ` · 第 ${page}/${totalPages} 页` : ""}</p>

        <form action={`/formats/${format}/`} method="get" className="flex max-w-md gap-2">
          <input
            type="search"
            name="q"
            defaultValue={q}
            placeholder={`在 ${format.toUpperCase()} 资源内搜索…`}
            className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs outline-none focus:border-slate-500"
          />
          <button type="submit" className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs hover:bg-slate-100">搜索</button>
          {q && <a href={`/formats/${format}/`} className="self-center text-xs text-slate-500 hover:underline">清除</a>}
        </form>
      </div>

      {assets.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
          {q ? `没有匹配的 ${format.toUpperCase()} 资源，试试其他关键词。` : `暂无 ${format.toUpperCase()} 格式已上架资源。`}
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

      <Pagination page={page} totalPages={totalPages} makeHref={(p) => formatBrowseHref(format, { q, page: p })} />
    </div>
  );
}
