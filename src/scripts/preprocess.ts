/**
 * 本地预处理脚本（B4-06 §3.3 / ADR-001 §5）
 * 用法：pnpm preprocess <asset-dir>
 *
 * 自动生成可推导字段（SHA-256、字节数、预览图尺寸、STL 面数与包围盒）并打包 bundle.zip；
 * 不可推导字段（软件版本、来源与授权声明、分类与标签、可打印性）须人工填写，脚本绝不编造。
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { imageSize } from "image-size";
import { extensionOf } from "../lib/magic";
import { validateMetaJson, type MetaJson } from "../lib/meta-schema";
import { BUNDLE_LIMITS } from "../lib/bundle";

function sha256(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

function stlGeometry(data: Buffer): { poly_count: number; bbox: [number, number, number] } | null {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const update = (x: number, y: number, z: number) => {
    minX = Math.min(minX, x); minY = Math.min(minY, y); minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); maxZ = Math.max(maxZ, z);
  };
  const bbox = (): [number, number, number] => [
    Number((maxX - minX).toFixed(4)),
    Number((maxY - minY).toFixed(4)),
    Number((maxZ - minZ).toFixed(4)),
  ];

  if (data.length >= 84 && data.subarray(0, 4).toString("latin1") !== "solid") {
    const count = data.readUInt32LE(80);
    if (data.length !== 84 + count * 50) return null;
    for (let i = 0; i < count; i++) {
      const base = 84 + i * 50 + 12;
      for (let v = 0; v < 3; v++) {
        const off = base + v * 12;
        update(data.readFloatLE(off), data.readFloatLE(off + 4), data.readFloatLE(off + 8));
      }
    }
    return { poly_count: count, bbox: bbox() };
  }

  const ascii = data.toString("latin1");
  let count = 0;
  const numbers = ascii.matchAll(/^\s*vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s*$/gm);
  for (const m of numbers) {
    update(Number(m[1]), Number(m[2]), Number(m[3]));
    count++;
  }
  if (count === 0 || count % 3 !== 0) return null;
  return { poly_count: count / 3, bbox: bbox() };
}

function main(): void {
  const dir = process.argv[2];
  if (!dir || !existsSync(dir)) {
    console.error("用法：pnpm preprocess <asset-dir>");
    process.exit(1);
  }
  const slug = path.basename(path.resolve(dir));
  const metaPath = path.join(dir, "meta.json");
  const meta: MetaJson = existsSync(metaPath)
    ? JSON.parse(readFileSync(metaPath, "utf8"))
    : {
        schema_version: 1,
        title: "",
        kind: "3d",
        source: { statement: "", origin: "self" },
        license: { statement: "" },
        formats: [],
        units: "mm",
        geometry: null,
        classification: { categories: [], tags: [] },
        previews: {},
      };

  const sourcesDir = path.join(dir, "sources");
  const sourceFiles = existsSync(sourcesDir) ? readdirSync(sourcesDir).filter((f) => !f.startsWith(".")) : [];
  meta.formats = sourceFiles.map((file) => {
    const data = readFileSync(path.join(sourcesDir, file));
    if (data.length > BUNDLE_LIMITS.maxSingleFileBytes) {
      throw new Error(`单文件超过 50 MB：${file}`);
    }
    const existing = meta.formats.find((f) => f.file === `sources/${file}`);
    return {
      format: extensionOf(file),
      file: `sources/${file}`,
      software: existing?.software ?? "",
      software_version: existing?.software_version ?? "",
      sha256: sha256(data),
      byte_size: data.length,
    };
  });

  const previewsDir = path.join(dir, "previews");
  const previews = meta.previews ?? {};
  if (meta.kind === "3d") {
    previews.turntable = [1, 2, 3, 4].map((slot) => {
      const file = `previews/turntable_${slot}.webp`;
      const data = readFileSync(path.join(previewsDir, `turntable_${slot}.webp`));
      const dims = imageSize(data);
      return {
        file,
        width: dims.width ?? 0,
        height: dims.height ?? 0,
        bytes: data.length,
      };
    });
    const stl = sourceFiles.find((f) => extensionOf(f) === "stl");
    if (stl && (!meta.geometry || typeof meta.geometry !== "object")) {
      const g = stlGeometry(readFileSync(path.join(sourcesDir, stl)));
      if (g) meta.geometry = g;
    }
  } else {
    const first = ["previews/first_page.webp", "previews/first_page.jpg"]
      .map((p) => ({ p, full: path.join(dir, p) }))
      .find((x) => existsSync(x.full));
    if (first) {
      const data = readFileSync(first.full);
      const dims = imageSize(data);
      previews.first_page = {
        file: first.p,
        width: dims.width ?? 0,
        height: dims.height ?? 0,
        bytes: data.length,
      };
    }
    if (existsSync(path.join(previewsDir, "drawing.pdf"))) {
      previews.pdf = "previews/drawing.pdf";
    }
  }
  meta.previews = previews;
  writeFileSync(metaPath, `${JSON.stringify(meta, null, 2)}\n`);

  const check = validateMetaJson(meta);
  if (!check.ok) {
    console.error("meta.json 预校验未通过，请补齐人工字段后重试：");
    for (const err of check.errors) console.error(` - ${err}`);
    process.exit(1);
  }

  const bundlePath = path.resolve(dir, "..", `${slug}.bundle.zip`);
  execFileSync("zip", ["-q", "-r", "-y", bundlePath, ".", "-x", "*.bundle.zip"], { cwd: dir });
  console.log(`bundle 已生成：${bundlePath}`);
  console.log(`bundle sha256：${sha256(readFileSync(bundlePath))}`);
}

main();
