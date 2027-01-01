import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readBundleZip, BundleError } from "../src/lib/bundle";
import { checkMagicNumber } from "../src/lib/magic";
import { validateMetaJson, type MetaJson } from "../src/lib/meta-schema";
import { validateBundle } from "../src/lib/validate";
import { canDownload } from "../src/lib/download-gate";
import { signLocalToken, verifyLocalToken } from "../src/lib/storage";

// 构造 400x400 VP8L 头（B4-03 要求预览图宽度 ≥400），仅供尺寸与 magic 校验测试。
function makeWebP400(): Buffer {
  const vp8l = Buffer.alloc(5);
  vp8l[0] = 0x2f;
  vp8l.writeUInt32LE(399 | (399 << 14), 1);
  const header = Buffer.alloc(20);
  header.write("RIFF", 0);
  header.writeUInt32LE(4 + 8 + vp8l.length, 4);
  header.write("WEBP", 8);
  header.write("VP8L", 12);
  header.writeUInt32LE(vp8l.length, 16);
  return Buffer.concat([header, vp8l]);
}

function makeBinaryStl(): Buffer {
  const data = Buffer.alloc(84 + 50);
  data.writeUInt32LE(1, 80);
  return data;
}

function zipDir(dir: string): Buffer {
  const out = `${dir}.zip`;
  execFileSync("zip", ["-q", "-r", "-y", out, "."], { cwd: dir });
  return readFileSync(out);
}

function make3dBundle(meta: MetaJson): Buffer {
  const dir = mkdtempSync(path.join(tmpdir(), "uisum-bundle-"));
  try {
    mkdirSync(path.join(dir, "sources"), { recursive: true });
    mkdirSync(path.join(dir, "previews"), { recursive: true });
    const stl = makeBinaryStl();
    writeFileSync(path.join(dir, "sources", "part.stl"), stl);
    const webp = makeWebP400();
    for (let i = 1; i <= 4; i++) writeFileSync(path.join(dir, "previews", `turntable_${i}.webp`), webp);
    writeFileSync(path.join(dir, "meta.json"), JSON.stringify(meta));
    return zipDir(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const baseMeta: MetaJson = {
  schema_version: 1,
  title: "六角法兰轴承 3D 模型",
  summary: "机械零件示例",
  kind: "3d",
  source: { statement: "自产建模", origin: "self" },
  license: { statement: "CC0-1.0" },
  formats: [{ format: "stl", file: "sources/part.stl", software: "Blender", software_version: "4.2" }],
  units: "mm",
  geometry: { poly_count: 1, bbox: [10, 10, 5], is_watertight: true, is_printable: true },
  classification: { categories: ["mechanical/bearings"], tags: ["bearing", "法兰"] },
  previews: {
    turntable: [1, 2, 3, 4].map((i) => ({
      file: `previews/turntable_${i}.webp`,
      width: 400,
      height: 400,
      bytes: makeWebP400().length,
    })),
  },
};

describe("bundle 安全与校验", () => {
  it("拒绝路径穿越条目", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "uisum-evil-"));
    try {
      writeFileSync(path.join(dir, "evil.txt"), "x");
      execFileSync("zip", ["-q", "-j", `${dir}.zip`, path.join(dir, "evil.txt")]);
      // 用 python 构造含 ../ 的 zip 条目名
      execFileSync("python3", [
        "-c",
        `import zipfile,sys
with zipfile.ZipFile(sys.argv[1],'w') as z: z.writestr('../escape.txt','x')`,
        `${dir}.zip`,
      ]);
      await expect(readBundleZip(readFileSync(`${dir}.zip`))).rejects.toBeInstanceOf(BundleError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("magic number 正确识别 STL / STEP / PDF / WebP / SolidWorks OLE2", () => {
    expect(checkMagicNumber(makeBinaryStl(), "stl")).toBe(true);
    expect(checkMagicNumber(Buffer.from("ISO-10303-21;\nHEADER;"), "step")).toBe(true);
    expect(checkMagicNumber(Buffer.from("%PDF-1.7\n"), "pdf")).toBe(true);
    expect(checkMagicNumber(makeWebP400(), "webp")).toBe(true);
    expect(checkMagicNumber(Buffer.from("<svg/>"), "webp")).toBe(false);
    const ole2 = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(32, 1)]);
    expect(checkMagicNumber(ole2, "sldprt")).toBe(true);
    expect(checkMagicNumber(ole2, "sldasm")).toBe(true);
    expect(checkMagicNumber(Buffer.from("not solidworks"), "sldprt")).toBe(false);
    expect(checkMagicNumber(Buffer.alloc(0), "sldasm")).toBe(false);
  });

  it("验证期 meta.json 拒绝 GLB / SVG 预览产物", () => {
    const meta = { ...baseMeta, previews: { ...baseMeta.previews, svg: "previews/drawing.svg" } };
    const result = validateMetaJson(meta);
    expect(result.ok).toBe(false);
  });

  it("合法 3D bundle 通过完整校验", async () => {
    const result = await validateBundle(make3dBundle(baseMeta));
    expect(result.failReasons).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.entries.filter((e) => e.role === "source")).toHaveLength(1);
    expect(result.sheets).toHaveLength(4);
  });

  it("缺失转台图返回 MISSING_REQUIRED_PREVIEW", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "uisum-missing-"));
    try {
      mkdirSync(path.join(dir, "sources"), { recursive: true });
      mkdirSync(path.join(dir, "previews"), { recursive: true });
      writeFileSync(path.join(dir, "sources", "part.stl"), makeBinaryStl());
      writeFileSync(path.join(dir, "meta.json"), JSON.stringify(baseMeta));
      const result = await validateBundle(zipDir(dir));
      expect(result.ok).toBe(false);
      expect(result.failReasons).toContain("MISSING_REQUIRED_PREVIEW");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("闸门与签名", () => {
  it("P0 闸门恒放行", () => {
    expect(canDownload({ creditPrice: 0 }, "anon:test").allow).toBe(true);
  });

  it("私有桶签名校验拒绝过期与篡改", () => {
    const expiresAt = Date.now() + 60_000;
    const sig = signLocalToken("private/ab/test.stl", expiresAt);
    expect(verifyLocalToken("private/ab/test.stl", expiresAt, sig)).toBe(true);
    expect(verifyLocalToken("private/ab/other.stl", expiresAt, sig)).toBe(false);
    expect(verifyLocalToken("private/ab/test.stl", Date.now() - 1000, sig)).toBe(false);
  });
});
