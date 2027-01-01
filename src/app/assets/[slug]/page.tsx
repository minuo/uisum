import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { prisma, toJsonId } from "@/lib/prisma";
import { env, publicAssetUrl } from "@/lib/env";
import { getAffiliateChannels } from "@/lib/affiliate";
import { DownloadButton } from "@/components/download-button";
import { AdSlot } from "@/components/ad-slot";
import { AssetCard, firstPreviewImageUrl } from "@/components/asset-card";
import { PreviewGallery } from "@/components/preview-gallery";
import { buildSpecSummaryCards, formatDimensionValue, getAssetSpecs } from "@/lib/specs";
import { IconChevronRight, IconDownload, IconShield } from "@/components/icons";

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
    slot: s.slot,
    src: s.url.startsWith("/preview/") ? publicAssetUrl(s.url) : s.url,
    alt: `${asset.title} ${s.slot}`,
    width: s.width,
    height: s.height,
  }));
  const pdfKey = asset.preview?.pdfKey;
  const pdfUrl = pdfKey ? (pdfKey.startsWith("/preview/") ? publicAssetUrl(pdfKey) : publicAssetUrl(`/preview/${pdfKey}`)) : null;
  const meta = asset.meta as Record<string, any>;
  const base = env.PUBLIC_BASE_URL.replace(/\/$/, "");
  const affiliateChannels = getAffiliateChannels();
  const catIds = asset.categories.map((c) => c.categoryId);

  const [relatedAssets, downloadCount] = await Promise.all([
    catIds.length
      ? prisma.asset.findMany({
          where: { status: "published", id: { not: asset.id }, categories: { some: { categoryId: { in: catIds } } } },
          select: {
            id: true,
            slug: true,
            title: true,
            summary: true,
            kind: true,
            preview: { select: { sheets: true } },
            files: { select: { format: true } },
          },
          orderBy: { publishedAt: "desc" },
          take: 5,
        })
      : Promise.resolve([]),
    prisma.downloadLog.count({ where: { assetId: asset.id } }),
  ]);

  const relatedIds = relatedAssets.map((r) => r.id);
  const relatedDlGroups = relatedIds.length
    ? await prisma.downloadLog.groupBy({ by: ["assetId"], where: { assetId: { in: relatedIds } }, _count: { _all: true } })
    : [];
  const relatedDlMap = new Map(relatedDlGroups.map((g) => [g.assetId.toString(), g._count._all]));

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

  const firstFile = asset.files[0];
  const assetSpecs = getAssetSpecs(meta);
  const specSummaryCards = assetSpecs ? buildSpecSummaryCards(assetSpecs) : [];
  const geometrySpecs: Array<{ label: string; value: string }> = [
    { label: "模型单位", value: String(firstFile?.unit ?? meta?.units ?? "—") },
    { label: "网格面数", value: firstFile?.polyCount ? firstFile.polyCount.toLocaleString() : (meta?.geometry?.poly_count ? Number(meta.geometry.poly_count).toLocaleString() : "—") },
    { label: "包围盒尺寸", value: Array.isArray(meta?.geometry?.bbox) ? meta.geometry.bbox.join(" × ") : "—" },
    { label: "水密性检查", value: firstFile?.isWatertight == null ? "—" : firstFile.isWatertight ? "通过（闭合实体）" : "非水密" },
    { label: "3D 打印适用性", value: firstFile?.isPrintable == null ? "—" : firstFile.isPrintable ? "适合打印" : "需检查修复" },
    { label: "导出格式", value: asset.files.map((f) => f.format.toUpperCase()).join(" / ") || "—" },
  ];

  return (
    <article className="space-y-10">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumb) }} />

      <nav aria-label="面包屑" className="flex flex-wrap items-center gap-1 text-xs text-[#8a9099]">
        <a href="/" className="hover:text-brand">首页</a>
        {asset.categories.map((c) => (
          <span key={c.categoryId.toString()} className="flex items-center gap-1">
            <IconChevronRight className="h-3 w-3" />
            <a href={`/categories/${c.category.slug}/`} className="hover:text-brand">{c.category.name}</a>
          </span>
        ))}
        <IconChevronRight className="h-3 w-3" />
        <span className="line-clamp-1 max-w-xs text-[#3c4048]">{asset.title}</span>
      </nav>

      <div className="grid gap-8 lg:grid-cols-12 lg:gap-9">
        {/* 左栏：大图画廊 + 描述 + 技术规格 */}
        <div className="min-w-0 space-y-8 lg:col-span-7 xl:col-span-8">
          <PreviewGallery images={sheets} pdfUrl={pdfUrl} kind={asset.kind} />

          <section className="space-y-4 rounded-2xl border border-[#f0f1f3] bg-[#fafbfc] p-5 sm:p-6">
            <h2 className="text-base font-semibold text-ink">模型说明</h2>
            <p className="text-sm leading-relaxed text-[#4b5563]">{asset.summary || "暂无详细说明。"}</p>
            {asset.tags.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {asset.tags.map((tag) => (
                  <a
                    key={tag}
                    href={`/?q=${encodeURIComponent(tag)}`}
                    className="rounded-full bg-white px-3 py-1 text-xs text-[#6b7280] ring-1 ring-[#eceef0] transition hover:text-brand hover:ring-brand/30"
                  >
                    #{tag}
                  </a>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-ink">技术参数</h2>
              {assetSpecs && <span className="rounded-md bg-brand-soft px-2.5 py-1 text-xs font-medium text-brand">{assetSpecs.standard_code}</span>}
            </div>

            {assetSpecs && (
              <div className="space-y-4" data-testid="engineering-specs">
                {specSummaryCards.length > 0 && (
                  <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3" data-testid="engineering-spec-cards">
                    {specSummaryCards.map((s) => (
                      <div key={s.label} className="rounded-xl bg-[#f2f8f4] p-3.5 ring-1 ring-[#e2efe6]">
                        <dt className="text-xs text-[#6b7c72]">{s.label}</dt>
                        <dd className="mt-1 text-sm font-semibold text-ink break-all">{s.value}</dd>
                      </div>
                    ))}
                  </dl>
                )}
                {assetSpecs.dimensions && assetSpecs.dimensions.length > 0 && (
                  <div className="w-full min-w-0 overflow-x-auto rounded-xl border border-[#eceef0]">
                    <table className="w-full table-fixed text-left text-sm" data-testid="dimension-table">
                      <thead className="bg-[#f7f8f9] text-xs text-[#6b7280]">
                        <tr>
                          <th scope="col" className="w-[22%] px-3 py-2.5 font-medium sm:px-4">符号</th>
                          <th scope="col" className="w-[46%] px-3 py-2.5 font-medium sm:px-4">参数名称</th>
                          <th scope="col" className="w-[32%] px-3 py-2.5 font-medium sm:px-4">数值</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#f0f1f3] bg-white">
                        {assetSpecs.dimensions.map((d) => (
                          <tr key={d.symbol} className="hover:bg-[#fafcfb]">
                            <td className="truncate px-3 py-2.5 font-mono font-semibold text-brand sm:px-4" title={d.symbol}>{d.symbol}</td>
                            <td className="px-3 py-2.5 text-[#4b5563] sm:px-4">{d.label}</td>
                            <td className="break-all px-3 py-2.5 font-medium tabular-nums text-ink sm:px-4">{formatDimensionValue(d)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {assetSpecs.notes && <p className="text-xs leading-relaxed text-[#8a9099]" data-testid="spec-notes">{assetSpecs.notes}</p>}
              </div>
            )}

            <div className="space-y-2.5">
              <h3 className="text-xs font-medium text-[#6b7280]">几何与文件参数</h3>
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3" data-testid="geometry-specs">
                {geometrySpecs.map((s) => (
                  <div key={s.label} className="rounded-xl bg-[#f7f8f9] p-3.5">
                    <dt className="text-xs text-[#8a9099]">{s.label}</dt>
                    <dd className="mt-1 text-sm font-medium text-ink break-all">{s.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </section>
        </div>

        {/* 右栏：吸顶下载面板 */}
        <aside className="lg:col-span-5 xl:col-span-4">
          <div className="space-y-4 lg:sticky lg:top-24">
            <div className="space-y-4 rounded-2xl border border-[#eceef0] bg-white p-5 shadow-[0_6px_24px_rgba(24,25,28,0.04)] sm:p-6">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs">
                <span className="rounded-md bg-brand-soft px-2 py-0.5 font-medium text-brand">
                  {asset.kind === "3d" ? "3D 模型" : "2D 图纸"}
                </span>
                <span className="rounded-md bg-[#f3f4f6] px-2 py-0.5 text-[#6b7280]">免费 · 免登录</span>
                <a
                  href={`/legal/takedown/?target=${encodeURIComponent(`/assets/${asset.slug}/`)}`}
                  className="ml-auto shrink-0 text-[11px] text-[#9ca3af] transition hover:text-[#6b7280] hover:underline"
                >
                  侵权投诉 / 权利异议
                </a>
              </div>

              <h1 className="text-xl font-bold leading-snug text-ink">{asset.title}</h1>

              <div className="flex items-center justify-between border-y border-[#f3f4f6] py-3 text-xs text-[#6b7280]">
                <span className="inline-flex items-center gap-1.5">
                  <IconDownload className="h-3.5 w-3.5 text-[#9ca3af]" />
                  累计下载 <strong className="font-semibold text-ink tabular-nums">{downloadCount}</strong> 次
                </span>
                <span className="inline-flex items-center gap-1 text-brand">
                  <IconShield className="h-3.5 w-3.5" /> 已审核上架
                </span>
              </div>

              <div className="space-y-2.5">
                <h2 className="text-sm font-semibold text-ink">选择格式下载</h2>
                {asset.files.map((file, idx) => {
                  const bytes = Number(file.blob.byteSize);
                  const sizeLabel = bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(2)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
                  return (
                    <DownloadButton
                      key={file.id.toString()}
                      assetId={toJsonId(asset.id)}
                      variantName={file.variantName}
                      format={file.format}
                      sizeLabel={sizeLabel}
                      primary={idx === 0}
                    />
                  );
                })}
                <p className="pt-0.5 text-[11px] leading-relaxed text-[#9ca3af]">
                  点击后由服务端签发 10 分钟有效的私有下载链接，文件自动命名为规范型号。
                </p>
              </div>
            </div>

            <section aria-label="来源与授权" className="space-y-1.5 rounded-2xl border border-[#f0f1f3] bg-[#fafbfc] px-4 py-3.5 text-xs leading-relaxed text-[#6b7280]">
              <div className="flex items-center justify-between">
                <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                  <IconShield className="h-3.5 w-3.5 text-brand" /> 来源与授权
                </h2>
                {asset.sourceUrl && (
                  <a href={asset.sourceUrl} rel="nofollow noopener" target="_blank" className="text-[11px] text-brand hover:underline">
                    原始出处 ↗
                  </a>
                )}
              </div>
              <p><span className="text-[#9ca3af]">来源：</span>{asset.sourceStatement || "未填写"}</p>
              <p><span className="text-[#9ca3af]">授权：</span><span className="font-medium text-[#3c4048]">{asset.licenseStatement || "未填写"}</span></p>
            </section>

            {affiliateChannels.length > 0 && (
              <div className="space-y-2.5 rounded-2xl border border-[#f0f1f3] bg-white p-4">
                <h2 className="text-xs font-semibold text-[#6b7280]">相关工具与配件</h2>
                {affiliateChannels.map((ch) => (
                  <a
                    key={ch.id}
                    href={`/go/${ch.id}/`}
                    rel="sponsored nofollow"
                    target="_blank"
                    className="block rounded-xl bg-[#f7f8f9] px-3.5 py-2.5 transition hover:bg-brand-soft"
                  >
                    <span className="text-xs font-medium text-ink">{ch.title} ↗</span>
                    {ch.desc && <span className="mt-0.5 block text-[11px] text-[#8a9099]">{ch.desc}</span>}
                  </a>
                ))}
              </div>
            )}

            <AdSlot slot="detail-sidebar" />
          </div>
        </aside>
      </div>

      {relatedAssets.length > 0 && (
        <section aria-label="相关资源" className="space-y-5 border-t border-[#f0f1f3] pt-8">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-lg font-semibold text-ink">相关资源</h2>
            {asset.categories[0] && (
              <a href={`/categories/${asset.categories[0].category.slug}/`} className="text-xs font-medium text-brand hover:underline">
                查看更多{asset.categories[0].category.name} →
              </a>
            )}
          </div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 sm:gap-x-5 lg:grid-cols-4 xl:gap-x-6 2xl:grid-cols-5">
            {relatedAssets.map((r) => (
              <AssetCard
                key={r.slug}
                slug={r.slug}
                title={r.title}
                summary={r.summary}
                kind={r.kind}
                thumbUrl={firstPreviewImageUrl(r.preview)}
                formats={[...new Set(r.files.map((f) => f.format.toLowerCase()))].sort()}
                downloads={relatedDlMap.get(r.id.toString()) ?? 0}
              />
            ))}
          </div>
        </section>
      )}
    </article>
  );
}
