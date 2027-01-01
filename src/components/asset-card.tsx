import { publicAssetUrl } from "@/lib/env";
import { IconCube, IconDownload } from "@/components/icons";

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

function compactCount(n: number): string {
  if (n >= 10000) return `${(n / 10000).toFixed(1)}w`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

export function AssetCard({
  slug,
  title,
  summary,
  kind,
  thumbUrl,
  formats,
  downloads = 0,
}: {
  slug: string;
  title: string;
  summary: string;
  kind: string;
  thumbUrl?: string | null;
  formats?: string[];
  downloads?: number;
}) {
  return (
    <a href={`/assets/${slug}/`} className="group flex flex-col" title={summary ? `${title} — ${summary}` : title}>
      <div
        className={`relative aspect-square w-full overflow-hidden rounded-2xl transition-all duration-300 group-hover:shadow-[0_12px_30px_rgba(24,25,28,0.10)] group-hover:-translate-y-0.5 ${
          kind === "3d" ? "bg-[#f3f4f6]" : "bg-white ring-1 ring-slate-100"
        }`}
      >
        {thumbUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={thumbUrl}
            alt={title}
            loading="lazy"
            className={`h-full w-full transition-transform duration-300 ease-out group-hover:scale-[1.06] ${
              kind === "3d" ? "object-cover" : "object-contain"
            }`}
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-slate-400">
            <IconCube className="h-8 w-8 text-slate-300" />
            <span>暂无预览图</span>
          </div>
        )}

        <span className="absolute left-2.5 top-2.5 rounded-md bg-white/90 px-1.5 py-0.5 text-[11px] font-medium text-[#4b5563] backdrop-blur">
          {kind === "3d" ? "3D" : "2D"}
        </span>

        {formats && formats.length > 0 && (
          <div className="absolute bottom-2.5 right-2.5 flex items-center gap-1">
            {formats.slice(0, 2).map((f) => (
              <span
                key={f}
                className="rounded-md bg-ink/75 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white backdrop-blur"
              >
                {f}
              </span>
            ))}
          </div>
        )}

        <span className="pointer-events-none absolute bottom-2.5 left-2.5 inline-flex items-center gap-1 rounded-full bg-white/95 px-2.5 py-1 text-[11px] font-medium text-brand opacity-0 shadow-sm transition-opacity duration-200 group-hover:opacity-100">
          <IconDownload className="h-3 w-3" />
          免费下载
        </span>
      </div>

      <div className="px-0.5 pt-2.5">
        <h2 className="truncate text-[14px] font-medium leading-snug text-ink transition group-hover:text-brand sm:text-[15px]">
          {title}
        </h2>
        <div className="mt-1.5 flex items-center justify-between gap-2 text-xs text-[#8a9099]">
          <span className="flex min-w-0 items-center gap-1">
            <IconCube className="h-3.5 w-3.5 shrink-0 text-[#b3b8c2]" />
            <span className="truncate">{kind === "3d" ? "工业标准模型" : "工程图纸"}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1 tabular-nums text-[#6b7280]" title={`累计下载 ${downloads} 次`}>
            <IconDownload className="h-3.5 w-3.5" />
            <span>{compactCount(downloads)}</span>
          </span>
        </div>
      </div>
    </a>
  );
}
