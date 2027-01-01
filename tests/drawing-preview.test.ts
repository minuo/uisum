import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  DRAWING_PREVIEW,
  renderPdfFirstPageToPreview,
  renderPdfPagesToPreviews,
  resolveDrawingPreviewOptions,
  screenshotToPreview,
} from "../src/lib/drawing-preview";

// 最小可用 PDF（默认 1 页，A4 595×842pt，页面上一条斜线）：用于验证「真实打印 PDF → 800 宽预览」
function minimalPdf(pageCount = 1): Buffer {
  const content = "0 0 0 RG 8 w 40 40 m 555 802 l S\n";
  const kids = Array.from({ length: pageCount }, (_, i) => `${3 + i * 2} 0 R`).join(" ");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${kids}] /Count ${pageCount} >>`,
  ];
  for (let i = 0; i < pageCount; i++) {
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${4 + i * 2} 0 R >>`);
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}endstream`);
  }
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) pdf += `${String(off).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

function hasCwebp(): boolean {
  try {
    execFileSync("cwebp", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

async function renderPdfToPng(pdf: Buffer, width: number): Promise<Buffer> {
  const mupdf = await import("mupdf");
  const doc = mupdf.Document.openDocument(pdf, "application/pdf");
  const page = doc.loadPage(0);
  const bounds = page.getBounds();
  const zoom = width / (bounds[2] - bounds[0]);
  const pix = page.toPixmap([zoom, 0, 0, zoom, 0, 0], mupdf.ColorSpace.DeviceRGB, false);
  return Buffer.from(pix.asPNG());
}

describe.skipIf(!hasCwebp())("2D 图纸预览派生（800 宽 / WebP / ≤150KB）", () => {
  it("真实打印 PDF 第 1 页 → 800 宽等比 WebP，满足字节上限", async () => {
    const preview = await renderPdfFirstPageToPreview(minimalPdf());
    expect(preview.width).toBe(DRAWING_PREVIEW.width);
    // A4 595×842 → 800×1132（±2px 取整误差）
    expect(Math.abs(preview.height - Math.round((842 / 595) * 800))).toBeLessThanOrEqual(2);
    expect(preview.bytes).toBeLessThanOrEqual(DRAWING_PREVIEW.maxBytes);
    expect(preview.webp.length).toBe(preview.bytes);
    // RIFF....WEBP
    expect(preview.webp.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(preview.webp.subarray(8, 12).toString("ascii")).toBe("WEBP");
    expect(DRAWING_PREVIEW.qualityLadder).toContain(preview.quality);
  });

  it("整张图纸截图（宽 ≥800）→ 同样规范为 800 宽 WebP", async () => {
    const png = await renderPdfToPng(minimalPdf(), 1200);
    const preview = await screenshotToPreview(png, "image/png");
    expect(preview.width).toBe(800);
    expect(Math.abs(preview.height - 1132)).toBeLessThanOrEqual(2);
    expect(preview.bytes).toBeLessThanOrEqual(DRAWING_PREVIEW.maxBytes);
    expect(preview.webp.subarray(8, 12).toString("ascii")).toBe("WEBP");
  });

  it("截图宽度不足 800 直接拒绝（放大必糊）", async () => {
    const png = await renderPdfToPng(minimalPdf(), 600);
    await expect(screenshotToPreview(png, "image/png")).rejects.toThrow(/宽度不足 800px/);
  });

  it("多页 PDF（一页一图框）→ 逐页派生同宽 WebP，页数保持一致", async () => {
    const previews = await renderPdfPagesToPreviews(minimalPdf(3));
    expect(previews).toHaveLength(3);
    for (const preview of previews) {
      expect(preview.width).toBe(DRAWING_PREVIEW.width);
      expect(preview.bytes).toBeLessThanOrEqual(DRAWING_PREVIEW.maxBytes);
      expect(preview.webp.subarray(8, 12).toString("ascii")).toBe("WEBP");
    }
  });

  it("超过单资源页数上限（40 页）直接拒绝", async () => {
    await expect(renderPdfPagesToPreviews(minimalPdf(DRAWING_PREVIEW.maxPages + 1))).rejects.toThrow(/上限 40/);
  });

  it("系统设置参数只在契约上限内收紧，越界值被夹回契约范围", () => {
    expect(resolveDrawingPreviewOptions({ width: 600, maxBytes: 100000, maxPages: 12, qualityLadder: [78, 60] })).toEqual({
      width: 600,
      maxBytes: 100000,
      maxPages: 12,
      qualityLadder: [78, 60],
    });
    const clamped = resolveDrawingPreviewOptions({ width: 9999, maxBytes: 999999, maxPages: 999, qualityLadder: [95, 90, 92] });
    expect(clamped.width).toBe(800);
    expect(clamped.maxBytes).toBe(DRAWING_PREVIEW.maxBytes);
    expect(clamped.maxPages).toBe(40);
    // 非递减项被过滤后保留严格递减的 [95, 90]
    expect(clamped.qualityLadder).toEqual([95, 90]);
  });

  it("系统设置收紧页数后按新上限拒绝", async () => {
    await expect(renderPdfPagesToPreviews(minimalPdf(3), { maxPages: 2 })).rejects.toThrow(/上限 2/);
  });
});
