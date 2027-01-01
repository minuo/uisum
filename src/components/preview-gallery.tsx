"use client";

import { useState } from "react";
import { IconCube, IconEye, IconFile } from "@/components/icons";

export interface GalleryImage {
  src: string;
  slot: string;
  alt: string;
  width: number;
  height: number;
}

export function PreviewGallery({
  images,
  pdfUrl,
  kind,
}: {
  images: GalleryImage[];
  pdfUrl?: string | null;
  kind?: string;
}) {
  const [active, setActive] = useState(0);
  const current = images[Math.min(active, Math.max(0, images.length - 1))];
  // 2D 图纸按原始宽高比完整展示（不裁切）；3D 转台图保持正方形裁切观感
  const contain = kind === "2d";

  return (
    <div className="space-y-3">
      <div
        className={`group relative w-full overflow-hidden rounded-2xl bg-[#f3f4f6] ${contain ? "" : "aspect-square"}`}
        style={contain && current ? { aspectRatio: `${current.width} / ${current.height}` } : undefined}
      >
        {current ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              key={current.src}
              src={current.src}
              alt={current.alt}
              width={current.width}
              height={current.height}
              className={`h-full w-full ${contain ? "object-contain" : "object-cover"}`}
            />
            <div className="absolute right-3 top-3 flex items-center gap-2">
              <span className="rounded-full bg-white/90 px-2.5 py-1 text-[11px] font-medium text-[#4b5563] backdrop-blur tabular-nums">
                {active + 1} / {images.length}
              </span>
              <a
                href={current.src}
                target="_blank"
                rel="noopener"
                className="inline-flex items-center gap-1 rounded-full bg-white/95 px-3 py-1.5 text-xs font-medium text-ink shadow-sm transition hover:text-brand"
              >
                <IconEye className="h-3.5 w-3.5" />
                原图
              </a>
            </div>
          </>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-sm text-slate-400">
            <IconCube className="h-12 w-12 text-slate-300" />
            <span>暂无预览图</span>
          </div>
        )}
      </div>

      {images.length > 1 && (
        <div className="grid grid-cols-4 gap-3 sm:grid-cols-6">
          {images.map((img, idx) => {
            const isActive = idx === active;
            return (
              <button
                key={`${img.slot}-${idx}`}
                type="button"
                onClick={() => setActive(idx)}
                aria-label={`查看第 ${idx + 1} 张预览图`}
                aria-pressed={isActive}
                className={`aspect-square overflow-hidden rounded-xl transition ${
                  contain ? "bg-white" : "bg-[#f3f4f6]"
                } ${
                  isActive ? "ring-2 ring-brand ring-offset-1" : "ring-1 ring-transparent hover:ring-slate-300"
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={img.src}
                  alt=""
                  loading="lazy"
                  className={`h-full w-full ${contain ? "object-contain" : "object-cover"}`}
                />
              </button>
            );
          })}
        </div>
      )}

      {pdfUrl && (
        <a
          href={pdfUrl}
          target="_blank"
          rel="noopener"
          className="inline-flex items-center gap-2 rounded-full bg-[#f3f4f6] px-4 py-2 text-xs font-medium text-[#3c4048] transition hover:bg-brand-soft hover:text-brand"
        >
          <IconFile className="h-4 w-4" />
          打开 PDF 图纸放大查看标注
        </a>
      )}
    </div>
  );
}
