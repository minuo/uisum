import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { prisma, toJsonId } from "@/lib/prisma";
import { env, publicAssetUrl } from "@/lib/env";

export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ slug: string }>;
}

async function loadAsset(slug: string) {
  return prisma.asset.findFirst({
    where: { slug, status: "published" },
    include: {
      files: { include: { blob: true }, orderBy: { sortOrder: "asc" } },
      preview: true,
      categories: { include: { category: true } },
    },
  });
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const asset = await loadAsset(slug);
  if (!asset) return { title: "资源不存在", robots: { index: false } };
  return {
    title: asset.title,
    description: asset.summary || `${asset.title} 技术参数与免费下载`,
    alternates: { canonical: `/assets/${asset.slug}/` },
    robots: { index: true, follow: true },
  };
}

interface Sheet {
  slot: string;
  url: string;
  width: number;
  height: number;
}

export default async function AssetDetailPage({ params }: PageProps) {
  const { slug } = await params;
  const asset = await loadAsset(slug);
  if (!asset) notFound();

  const sheets = ((asset.preview?.sheets as unknown as Sheet[] | undefined) ?? []).map((s) => ({
    ...s,
    src: s.url.startsWith("/preview/") ? publicAssetUrl(s.url) : s.url,
  }));
  const pdfKey = asset.preview?.pdfKey;
  const pdfUrl = pdfKey ? (pdfKey.startsWith("/preview/") ? publicAssetUrl(pdfKey) : publicAssetUrl(`/preview/${pdfKey}`)) : null;
  const geometry = asset.meta as Record<string, any>;
  const base = env.PUBLIC_BASE_URL.replace(/\/$/, "");
  const breadcrumb = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "首页", item: `${base}/` },
      ...asset.categories.map((c, i) => ({
        "@type": "ListItem",
        position: i + 2,
        name: c.category.name,
        item: `${base}/categories/${c.category.slug}/`,
      })),
      { "@type": "ListItem", position: asset.categories.length + 2, name: asset.title, item: `${base}/assets/${asset.slug}/` },
    ],
  };

  return (
    <article className="space-y-8">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumb) }} />

      <div className="space-y-3">
        <nav className="text-xs text-slate-500">
          <a href="/">首页</a>
          {asset.categories.map((c) => (
            <span key={c.categoryId.toString()}> / <a href={`/categories/${c.category.slug}/`}>{c.category.name}</a></span>
          ))}
        </nav>
        <h1 className="text-2xl font-semibold">{asset.title}</h1>
        {asset.summary && <p className="text-sm text-slate-600">{asset.summary}</p>}
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
          <span>类型：{asset.kind === "3d" ? "3D 模型" : "2D 图纸"}</span>
          <span>免费 · 免登录下载</span>
          {asset.tags.map((tag) => <span key={tag} className="rounded bg-slate-100 px-2 py-0.5">#{tag}</span>)}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <section className="space-y-3">
          {sheets.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2">
              {sheets.map((sheet) => (
                <img
                  key={sheet.slot}
                  src={sheet.src}
                  alt={`${asset.title} ${sheet.slot}`}
                  width={sheet.width}
                  height={sheet.height}
                  className="w-full rounded border border-slate-200 bg-white"
                  loading="lazy"
                />
              ))}
            </div>
          )}
          {pdfUrl && (
            <a href={pdfUrl} target="_blank" rel="noopener" className="inline-block text-sm text-blue-700 underline">
              打开 PDF 图纸放大查看标注
            </a>
          )}
        </section>

        <aside className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
          <div className="space-y-2">
            <h2 className="text-sm font-semibold">下载变体</h2>
            {asset.files.map((file) => (
              <a
                key={file.id.toString()}
                href={`/api/assets/${toJsonId(asset.id)}/download/?variant=${encodeURIComponent(file.variantName)}`}
                className="flex items-center justify-between rounded border border-slate-200 px-3 py-2 text-sm hover:border-slate-400"
              >
                <span className="font-medium uppercase">{file.format}</span>
                <span className="text-xs text-slate-500">{(Number(file.blob.byteSize) / 1024 / 1024).toFixed(2)} MB</span>
              </a>
            ))}
          </div>

          <div className="space-y-2 border-t border-slate-200 pt-4">
            <h2 className="text-sm font-semibold">技术参数</h2>
            <dl className="space-y-1 text-xs text-slate-600">
              <div>单位：{asset.files[0]?.unit ?? geometry?.units ?? "—"}</div>
              <div>面数：{asset.files[0]?.polyCount ?? geometry?.geometry?.poly_count ?? "—"}</div>
              <div>包围盒：{Array.isArray(geometry?.geometry?.bbox) ? geometry.geometry.bbox.join(" × ") : "—"}</div>
              <div>水密性：{asset.files[0]?.isWatertight === null ? "—" : asset.files[0]?.isWatertight ? "是" : "否"}</div>
              <div>可打印性：{asset.files[0]?.isPrintable === null ? "—" : asset.files[0]?.isPrintable ? "是" : "否"}</div>
              {asset.files.map((f) => (
                <div key={f.id.toString()}>{f.format.toUpperCase()}：{f.software ?? "—"} {f.softwareVersion ?? ""}</div>
              ))}
            </dl>
          </div>

          <div className="space-y-2 border-t border-slate-200 pt-4 text-xs text-slate-600">
            <h2 className="text-sm font-semibold text-slate-900">来源与授权</h2>
            <p>来源：{asset.sourceStatement}</p>
            <p>授权：{asset.licenseStatement}</p>
            {asset.sourceUrl && <a href={asset.sourceUrl} rel="sponsored nofollow" target="_blank" className="text-blue-700 underline">原始出处</a>}
          </div>
        </aside>
      </div>
    </article>
  );
}
