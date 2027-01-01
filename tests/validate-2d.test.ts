import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { validateMetaJson, type MetaJson } from "../src/lib/meta-schema";
import { validateBundle } from "../src/lib/validate";

// 800×565 的 VP8L 头（2D 预览页允许宽 ≤800、字节 ≤150KB），仅供尺寸与 magic 校验
function makeWebp(width: number, height: number): Buffer {
  const vp8l = Buffer.alloc(5);
  vp8l[0] = 0x2f;
  vp8l.writeUInt32LE((width - 1) | ((height - 1) << 14), 1);
  const header = Buffer.alloc(20);
  header.write("RIFF", 0);
  header.writeUInt32LE(4 + 8 + vp8l.length, 4);
  header.write("WEBP", 8);
  header.write("VP8L", 12);
  header.writeUInt32LE(vp8l.length, 16);
  return Buffer.concat([header, vp8l]);
}

const pageWebp = makeWebp(800, 565);

function meta2d(overrides: Partial<MetaJson> = {}): MetaJson {
  return {
    schema_version: 1,
    title: "套管换热器 图纸",
    kind: "2d",
    source: { statement: "自产图纸", origin: "self" },
    license: { statement: "CC0-1.0" },
    formats: [{ format: "dwg", file: "sources/heat-exchanger.dwg", software: "AutoCAD", software_version: "2024" }],
    units: "mm",
    geometry: null,
    classification: { categories: ["mechanical"], tags: ["换热器"] },
    previews: {
      pages: [{ file: "previews/page_1.webp", width: 800, height: 565, bytes: pageWebp.length }],
    },
    ...overrides,
  };
}

function make2dBundle(meta: MetaJson, files: Record<string, Buffer>): Buffer {
  const dir = mkdtempSync(path.join(tmpdir(), "uisum-2d-"));
  try {
    mkdirSync(path.join(dir, "sources"), { recursive: true });
    mkdirSync(path.join(dir, "previews"), { recursive: true });
    writeFileSync(path.join(dir, "meta.json"), JSON.stringify(meta));
    for (const [name, data] of Object.entries(files)) writeFileSync(path.join(dir, name), data);
    const out = `${dir}.zip`;
    execFileSync("zip", ["-q", "-r", "-y", out, "."], { cwd: dir });
    return readFileSync(out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("2D 契约 v2（pages 必填、pdf 可选、下载变体仅 DWG）", () => {
  const dwg = Buffer.concat([Buffer.from("AC1027", "ascii"), Buffer.alloc(32)]);

  it("单 DWG + 单页预览（无 PDF 源变体）通过校验", async () => {
    const meta = meta2d();
    const result = await validateBundle(
      make2dBundle(meta, { "sources/heat-exchanger.dwg": dwg, "previews/page_1.webp": pageWebp }),
    );
    expect(result.failReasons).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.pdfKey).toBeUndefined();
    expect(result.sheets).toHaveLength(1);
    expect(result.sheets[0]).toMatchObject({ slot: "page_1", url: "previews/page_1.webp", width: 800, height: 565 });
    expect(result.entries.filter((e) => e.role === "source").map((e) => e.format)).toEqual(["dwg"]);
  });

  it("带 previews.pdf 时接受并回填 pdfKey（页面展示「打开 PDF 图纸」）", async () => {
    const meta = meta2d({
      previews: {
        pages: [{ file: "previews/page_1.webp", width: 800, height: 565, bytes: pageWebp.length }],
        pdf: "previews/drawing.pdf",
      },
    });
    const result = await validateBundle(
      make2dBundle(meta, {
        "sources/heat-exchanger.dwg": dwg,
        "previews/page_1.webp": pageWebp,
        "previews/drawing.pdf": Buffer.from("%PDF-1.4\n%%EOF\n", "latin1"),
      }),
    );
    expect(result.failReasons).toEqual([]);
    expect(result.pdfKey).toBe("previews/drawing.pdf");
  });

  it("声明了 pages 但文件缺失 → MISSING_REQUIRED_PREVIEW", async () => {
    const meta = meta2d();
    const result = await validateBundle(make2dBundle(meta, { "sources/heat-exchanger.dwg": dwg }));
    expect(result.ok).toBe(false);
    expect(result.failReasons).toContain("MISSING_REQUIRED_PREVIEW");
  });

  it("旧版 first_page 契约被拒（schema 不再接受）", () => {
    const legacy = {
      ...meta2d(),
      previews: {
        pdf: "previews/drawing.pdf",
        first_page: { file: "previews/first_page.webp", width: 800, height: 565, bytes: pageWebp.length },
      },
    };
    expect(validateMetaJson(legacy).ok).toBe(false);
  });

  it("pages 尺寸与实文件不一致 → META_MISMATCH", async () => {
    const meta = meta2d({
      previews: { pages: [{ file: "previews/page_1.webp", width: 800, height: 565, bytes: pageWebp.length + 1 }] },
    });
    const result = await validateBundle(
      make2dBundle(meta, { "sources/heat-exchanger.dwg": dwg, "previews/page_1.webp": pageWebp }),
    );
    expect(result.failReasons).toContain("META_MISMATCH");
  });

  it("ZIP 图纸包作为唯一下载变体 + 多页预览通过校验（Step 2）", async () => {
    const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.alloc(32)]);
    const pages = [1, 2].map((n) => ({
      file: `previews/page_${n}.webp`,
      width: 800,
      height: 565,
      bytes: pageWebp.length,
    }));
    const meta = meta2d({
      formats: [{ format: "zip", file: "sources/heat-exchanger.zip", software: "AutoCAD", software_version: "2024" }],
      previews: { pages },
    });
    const result = await validateBundle(
      make2dBundle(meta, {
        "sources/heat-exchanger.zip": zip,
        "previews/page_1.webp": pageWebp,
        "previews/page_2.webp": pageWebp,
      }),
    );
    expect(result.failReasons).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.entries.filter((e) => e.role === "source")).toMatchObject([
      { format: "zip", mimeType: "application/zip", bucketKind: "private", variantName: "heat-exchanger.zip" },
    ]);
    expect(result.sheets.map((s) => s.slot)).toEqual(["page_1", "page_2"]);
  });

  it("预览页数上限 40：40 页可接受，41 页被 schema 拒绝", () => {
    const pages = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        file: `previews/page_${i + 1}.webp`,
        width: 800,
        height: 565,
        bytes: pageWebp.length,
      }));
    expect(validateMetaJson(meta2d({ previews: { pages: pages(40) } })).ok).toBe(true);
    expect(validateMetaJson(meta2d({ previews: { pages: pages(41) } })).ok).toBe(false);
  });
});
