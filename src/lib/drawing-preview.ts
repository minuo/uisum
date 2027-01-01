/**
 * 2D 图纸预览派生（2D 契约 v2）
 *
 * 人工提供「真实 CAD 打印的 PDF」或「整张图纸截图」，程序统一规范成首图：
 * 宽 800（等比）、WebP、≤150KB（质量按阶梯下调）。
 * 只由本地预处理脚本（src/scripts/preprocess.ts）调用，不进入 Next / Worker 运行时。
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { imageSize } from "image-size";

export const DRAWING_PREVIEW = {
  width: 800,
  maxBytes: 150 * 1024,
  // 与 config/meta.schema.json 的 previews.pages.maxItems 保持一致
  maxPages: 40,
  qualityLadder: [82, 78, 74, 70, 65, 60, 55, 50, 45, 40, 35, 30],
} as const;

export interface DrawingPreview {
  webp: Buffer;
  width: number;
  height: number;
  bytes: number;
  quality: number;
}

function renderPage(
  mupdf: typeof import("mupdf"),
  doc: import("mupdf").Document,
  pageIndex: number,
  targetWidth: number,
): { png: Buffer; width: number; height: number } {
  if (doc.countPages() < 1) throw new Error("文件中没有可渲染的页面");
  const page = doc.loadPage(pageIndex);
  const bounds = page.getBounds();
  const sourceWidth = bounds[2] - bounds[0];
  if (!(sourceWidth > 0)) throw new Error("页面尺寸无效");
  let zoom = targetWidth / sourceWidth;
  for (let attempt = 0; attempt < 3; attempt++) {
    const pix = page.toPixmap([zoom, 0, 0, zoom, 0, 0], mupdf.ColorSpace.DeviceRGB, false);
    const width = pix.getWidth();
    const height = pix.getHeight();
    if (width === targetWidth) return { png: Buffer.from(pix.asPNG()), width, height };
    if (width <= 0) break;
    zoom *= targetWidth / width;
  }
  throw new Error(`无法把页面缩放到 ${targetWidth}px 宽`);
}

/** 逐级降低 WebP 质量直至 ≤ maxBytes；返回首个满足上限的产物 */
export function encodeWebpUnderLimit(
  png: Buffer,
  maxBytes: number = DRAWING_PREVIEW.maxBytes,
): { webp: Buffer; quality: number } {
  const dir = mkdtempSync(path.join(tmpdir(), "uisum-2d-preview-"));
  try {
    const input = path.join(dir, "page.png");
    writeFileSync(input, png);
    for (const quality of DRAWING_PREVIEW.qualityLadder) {
      const output = path.join(dir, `q${quality}.webp`);
      try {
        execFileSync("cwebp", ["-quiet", "-q", String(quality), input, "-o", output], { stdio: "ignore" });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          throw new Error("未找到 cwebp，请先安装 WebP 工具（macOS: brew install webp）");
        }
        throw error;
      }
      if (statSync(output).size <= maxBytes) return { webp: readFileSync(output), quality };
    }
    throw new Error(`转 WebP 后仍超过 ${maxBytes} 字节上限（已降到质量 ${DRAWING_PREVIEW.qualityLadder.at(-1)}）`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function toPreview(png: Buffer, fallbackWidth: number, fallbackHeight: number): DrawingPreview {
  const { webp, quality } = encodeWebpUnderLimit(png);
  const dims = imageSize(webp);
  return {
    webp,
    width: dims.width ?? fallbackWidth,
    height: dims.height ?? fallbackHeight,
    bytes: webp.length,
    quality,
  };
}

function openPdf(mupdf: typeof import("mupdf"), pdf: Buffer): import("mupdf").Document {
  try {
    return mupdf.Document.openDocument(pdf, "application/pdf");
  } catch {
    throw new Error("无法解析 PDF（请确认为真实 CAD 打印导出的有效 PDF）");
  }
}

/** 真实打印 PDF 的第 1 页 → 800 宽 WebP */
export async function renderPdfFirstPageToPreview(pdf: Buffer): Promise<DrawingPreview> {
  const mupdf = await import("mupdf");
  const doc = openPdf(mupdf, pdf);
  const rendered = renderPage(mupdf, doc, 0, DRAWING_PREVIEW.width);
  return toPreview(rendered.png, rendered.width, rendered.height);
}

/**
 * 真实打印 PDF 的每一页 → 800 宽 WebP（一页一图框；多页图纸直接按页数出多张预览）。
 * 页数超过上限（默认 40）直接拒绝，避免单资源预览页无限膨胀。
 */
export async function renderPdfPagesToPreviews(
  pdf: Buffer,
  options: { maxPages?: number } = {},
): Promise<DrawingPreview[]> {
  const maxPages = options.maxPages ?? DRAWING_PREVIEW.maxPages;
  const mupdf = await import("mupdf");
  const doc = openPdf(mupdf, pdf);
  const count = doc.countPages();
  if (count < 1) throw new Error("PDF 中没有可渲染的页面");
  if (count > maxPages) {
    throw new Error(`PDF 共 ${count} 页，超过单资源预览页数上限 ${maxPages}；请拆分图纸或精简页数后再试`);
  }
  const previews: DrawingPreview[] = [];
  for (let index = 0; index < count; index++) {
    const rendered = renderPage(mupdf, doc, index, DRAWING_PREVIEW.width);
    previews.push(toPreview(rendered.png, rendered.width, rendered.height));
  }
  return previews;
}

/** 人工截图（PNG/JPEG）→ 800 宽 WebP；原图宽 < 800 直接拒绝（放大必糊） */
export async function screenshotToPreview(
  image: Buffer,
  mime: "image/png" | "image/jpeg",
): Promise<DrawingPreview> {
  const source = imageSize(image);
  if (!source.width || !source.height) {
    throw new Error("截图尺寸无法识别（仅支持 PNG / JPEG）");
  }
  if (source.width < DRAWING_PREVIEW.width) {
    throw new Error(
      `截图宽度不足 ${DRAWING_PREVIEW.width}px（当前 ${source.width}px），请提供整张图纸的更高分辨率截图`,
    );
  }
  const mupdf = await import("mupdf");
  let doc: import("mupdf").Document;
  try {
    doc = mupdf.Document.openDocument(image, mime);
  } catch {
    throw new Error("无法解析截图（仅支持 PNG / JPEG）");
  }
  const rendered = renderPage(mupdf, doc, 0, DRAWING_PREVIEW.width);
  return toPreview(rendered.png, rendered.width, rendered.height);
}
