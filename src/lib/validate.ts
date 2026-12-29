import { createHash } from "node:crypto";
import { imageSize } from "image-size";
import { readBundleZip, BundleError, BUNDLE_LIMITS } from "./bundle";
import { checkMagicNumber, extensionOf, SOURCE_FORMATS, type SourceFormat } from "./magic";
import { validateMetaJson, type MetaJson } from "./meta-schema";

export interface ValidatedEntry {
  role: "source" | "preview";
  storageKey: string;
  sha256: string;
  byteSize: number;
  mimeType: string;
  bucketKind: "private" | "public";
  variantName?: string;
  format?: string;
}

export interface SheetInfo {
  slot: string;
  url: string;
  width: number;
  height: number;
  bytes: number;
  sha256: string;
  storage_key: string;
}

export interface ValidationResult {
  ok: boolean;
  failReasons: string[];
  meta?: MetaJson;
  entries: ValidatedEntry[];
  sheets: SheetInfo[];
  pdfKey?: string;
  files: Map<string, Buffer>;
}

const MIME: Record<string, string> = {
  stl: "model/stl",
  obj: "text/plain",
  "3mf": "model/3mf",
  step: "application/step",
  glb: "model/gltf-binary",
  fbx: "application/octet-stream",
  iges: "application/iges",
  sldprt: "application/octet-stream",
  sldasm: "application/octet-stream",
  f3d: "application/octet-stream",
  blend: "application/octet-stream",
  sat: "application/octet-stream",
  dxf: "application/dxf",
  dwg: "application/acad",
  pdf: "application/pdf",
  webp: "image/webp",
  jpg: "image/jpeg",
};

function sha256(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

function dimensions(data: Buffer, file: string): { width: number; height: number } | null {
  try {
    const size = imageSize(data);
    if (!size.width || !size.height) return null;
    // 防御超标像素（解压炸弹常见伴随超大画布）
    if (size.width > 4096 || size.height > 4096) return null;
    return { width: size.width, height: size.height };
  } catch {
    return null;
  }
}

// B4-06 第 1–8 步校验（验证期：GLB/SVG 预览产物彻底不接收）。
export async function validateBundle(bundleBuffer: Buffer): Promise<ValidationResult> {
  const result: ValidationResult = { ok: false, failReasons: [], entries: [], sheets: [], files: new Map() };
  const fail = (code: string) => {
    if (!result.failReasons.includes(code)) result.failReasons.push(code);
  };

  if (bundleBuffer.length > BUNDLE_LIMITS.maxSingleFileBytes) {
    fail("FILE_TOO_LARGE");
    return result;
  }

  let files: Map<string, Buffer>;
  try {
    files = await readBundleZip(bundleBuffer);
  } catch (error) {
    fail(error instanceof BundleError ? error.code : "BUNDLE_INVALID");
    return result;
  }
  result.files = files;

  const metaFile = files.get("meta.json");
  if (!metaFile) {
    fail("META_INVALID");
    return result;
  }
  let parsedMeta: unknown;
  try {
    parsedMeta = JSON.parse(metaFile.toString("utf8"));
  } catch {
    fail("META_INVALID");
    return result;
  }
  const metaCheck = validateMetaJson(parsedMeta);
  if (!metaCheck.ok) {
    fail("META_INVALID");
    return result;
  }
  const meta = metaCheck.meta;
  result.meta = meta;

  // 验证期禁止 previews/ 下出现 .glb 与 .svg
  for (const name of files.keys()) {
    if (name.startsWith("previews/") && /\.(glb|svg)$/i.test(name)) {
      fail("INVALID_FORMAT");
    }
  }

  // 下载变体：扩展名白名单 + magic number + ≤50 MB + 哈希一致性
  for (const item of meta.formats) {
    const file = files.get(item.file);
    if (!file || !item.file.startsWith("sources/")) {
      fail("MISSING_SOURCE");
      continue;
    }
    const ext = extensionOf(item.file);
    if (!(SOURCE_FORMATS as readonly string[]).includes(ext) || ext !== item.format) {
      fail("INVALID_FORMAT");
      continue;
    }
    if (file.length > BUNDLE_LIMITS.maxSingleFileBytes) {
      fail("FILE_TOO_LARGE");
      continue;
    }
    if (!checkMagicNumber(file, ext)) {
      fail("INVALID_FORMAT");
      continue;
    }
    const digest = sha256(file);
    if (item.sha256 && item.sha256 !== digest) fail("HASH_MISMATCH");
    if (item.byte_size && item.byte_size !== file.length) fail("META_MISMATCH");

    result.entries.push({
      role: "source",
      storageKey: item.file,
      sha256: digest,
      byteSize: file.length,
      mimeType: MIME[ext] ?? "application/octet-stream",
      bucketKind: "private",
      variantName: item.file.split("/").pop(),
      format: ext as SourceFormat,
    });
  }

  // 必要预览产物
  if (meta.kind === "3d") {
    const turntables = meta.previews?.turntable ?? [];
    if (turntables.length !== 4) {
      fail("MISSING_REQUIRED_PREVIEW");
    } else {
      let total = 0;
      for (let slot = 1; slot <= 4; slot++) {
        const declared = turntables.find((t) => t.file === `previews/turntable_${slot}.webp`);
        const data = files.get(`previews/turntable_${slot}.webp`);
        if (!declared || !data || !checkMagicNumber(data, "webp")) {
          fail("MISSING_REQUIRED_PREVIEW");
          continue;
        }
        total += data.length;
        if (data.length > 600 * 1024) fail("MISSING_REQUIRED_PREVIEW");
        const dims = dimensions(data, declared.file);
        if (!dims || dims.width !== declared.width || dims.height !== declared.height || data.length !== declared.bytes) {
          fail("META_MISMATCH");
        }
        result.sheets.push({
          slot: `turntable_${slot}`,
          url: declared.file,
          width: declared.width,
          height: declared.height,
          bytes: data.length,
          sha256: sha256(data),
          storage_key: declared.file,
        });
        result.entries.push({
          role: "preview",
          storageKey: declared.file,
          sha256: sha256(data),
          byteSize: data.length,
          mimeType: "image/webp",
          bucketKind: "public",
        });
      }
      if (total > 2 * 1024 * 1024) fail("MISSING_REQUIRED_PREVIEW");
    }
  } else {
    const pdfFile = meta.previews?.pdf;
    const firstPage = meta.previews?.first_page;
    if (!pdfFile || !firstPage) {
      fail("MISSING_REQUIRED_PREVIEW");
    } else {
      const pdfData = files.get(pdfFile);
      if (!pdfData || !pdfFile.startsWith("previews/") || !checkMagicNumber(pdfData, "pdf")) {
        fail("MISSING_REQUIRED_PREVIEW");
      } else {
        result.pdfKey = pdfFile;
        result.entries.push({
          role: "preview",
          storageKey: pdfFile,
          sha256: sha256(pdfData),
          byteSize: pdfData.length,
          mimeType: "application/pdf",
          bucketKind: "public",
        });
      }
      const firstExt = extensionOf(firstPage.file);
      const firstData = files.get(firstPage.file);
      if (!firstData || !["webp", "jpg"].includes(firstExt) || !checkMagicNumber(firstData, firstExt)) {
        fail("MISSING_REQUIRED_PREVIEW");
      } else {
        if (firstData.length > 150 * 1024) fail("MISSING_REQUIRED_PREVIEW");
        const dims = dimensions(firstData, firstPage.file);
        if (!dims || dims.width > 800 || dims.width !== firstPage.width || dims.height !== firstPage.height || firstData.length !== firstPage.bytes) {
          fail("META_MISMATCH");
        }
        result.sheets.push({
          slot: "first_page",
          url: firstPage.file,
          width: firstPage.width,
          height: firstPage.height,
          bytes: firstData.length,
          sha256: sha256(firstData),
          storage_key: firstPage.file,
        });
        result.entries.push({
          role: "preview",
          storageKey: firstPage.file,
          sha256: sha256(firstData),
          byteSize: firstData.length,
          mimeType: MIME[firstExt] ?? "image/webp",
          bucketKind: "public",
        });
      }
      // DWG 必须附 PDF 源变体（B4-06 第 57 行）
      if (meta.formats.some((f) => f.format === "dwg") && !meta.formats.some((f) => f.format === "pdf")) {
        fail("MISSING_REQUIRED_PREVIEW");
      }
    }
  }

  result.ok = result.failReasons.length === 0;
  return result;
}
