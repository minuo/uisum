import { publicAssetUrl } from "@/lib/env";

interface SheetLike {
  url?: string;
  storage_key?: string;
}

export function firstPreviewImageUrl(preview: { sheets: unknown } | null | undefined): string | null {
  if (!preview || !Array.isArray(preview.sheets) || preview.sheets.length === 0) return null;
  const first = preview.sheets[0] as SheetLike;
  if (first.url) {
    return first.url.startsWith("http") ? first.url : publicAssetUrl(first.url);
  }
  if (first.storage_key) return publicAssetUrl(`/preview/${first.storage_key}`);
  return null;
}

export function AssetCard({
  slug,
  title,
  summary,
  kind,
  thumbUrl,
  formats,
}: {
  slug: string;
  title: string;
  summary: string;
  kind: string;
  thumbUrl?: string | null;
  formats?: string[];
}) {
  return (
    <a
      href={`/assets/${slug}/`}
      className="group flex flex-col overflow-hidden rounded-lg border border-slate-200 bg-white transition hover:border-slate-400 hover:shadow-sm"
    >
      <div className="relative aspect-[4/3] w-full overflow-hidden border-b border-slate-100 bg-slate-50">
        {thumbUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={thumbUrl} alt={title} loading="lazy" className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full items-center justify-center text-xs text-slate-400">暂无预览图</div>
        )}
        <span className="absolute left-2 top-2 rounded bg-white/90 px-2 py-0.5 text-[11px] font-medium text-slate-700 shadow-sm">
          {kind === "3d" ? "3D 模型" : "2D 图纸"}
        </span>
      </div>
      <div className="flex flex-1 flex-col p-4">
        <h2 className="line-clamp-2 text-sm font-medium text-slate-900 group-hover:text-blue-700">{title}</h2>
        <p className="mt-1.5 line-clamp-2 text-xs leading-5 text-slate-500">{summary}</p>
        {formats && formats.length > 0 && (
          <div className="mt-auto flex flex-wrap gap-1.5 pt-3">
            {formats.map((f) => (
              <span key={f} className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium uppercase tracking-wide text-slate-600">
                {f}
              </span>
            ))}
            <span className="ml-auto self-center text-[11px] text-slate-400">免费下载</span>
          </div>
        )}
      </div>
    </a>
  );
}
