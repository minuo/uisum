/**
 * 源 ZIP 包清点（2D 多 DWG 图纸包 / 3D SolidWorks 多零件装配体包）：
 * 只读中央目录 + 逐条解压流校验文件内容，不解包到磁盘。
 *
 * 2D 规则（基于真实图纸包实证）：
 * - 包内仅接受 *.dwg（每个都须带 AC10xx 版本头）与随附说明文件（txt/url/图片/办公文档/系统元数据），
 *   随附文件忽略并告警（真实分享包常带广告 txt/url、__MACOSX 等）；
 * - 嵌套压缩包、其它 CAD/模型文件、路径穿越、符号链接一律报错，不做静默跳过。
 *
 * 3D 规则（SolidWorks Pack and Go 装配体包）：
 * - 保留相对目录结构（装配体通过同目录相对路径引用零件），接受 *.sldasm / *.sldprt（OLE2 复合文档头）
 *   及常见中性/网格模型 *.step/*.stp/*.stl/*.obj/*.3mf/*.iges/*.igs；随附说明与 PDF 等忽略告警；
 * - 有 .sldasm 时必须有 .sldprt，避免引用丢失的空装配；
 * - 嵌套压缩包、不支持文件、路径穿越、符号链接一律报错。
 * 仅本地预处理脚本（src/scripts/preprocess.ts）使用，不进入 Next / Worker 运行时。
 */
import yauzl from "yauzl";
import { BUNDLE_LIMITS } from "./bundle";
import { checkMagicNumber, extensionOf } from "./magic";

export interface DrawingArchiveItem {
  name: string;
  bytes: number;
}

export interface DrawingZipInspection {
  /** 按文件名自然排序的 DWG 清单 */
  dwgs: DrawingArchiveItem[];
  /** 被忽略的随附文件（相对路径） */
  ignored: string[];
}

export interface ModelZipInspection {
  /** 按文件名自然排序的模型文件清单（相对路径，保留装配引用目录结构） */
  models: DrawingArchiveItem[];
  /** 被忽略的随附文件（相对路径） */
  ignored: string[];
  sldasm: number;
  sldprt: number;
}

const ARCHIVE_EXTENSIONS = new Set(["zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz"]);
// 3D 装配体包接受的模型文件（.stp/.igs 为 STEP/IGES 常见别名）
const MODEL_EXTENSIONS = new Set(["sldasm", "sldprt", "step", "stp", "stl", "obj", "3mf", "iges", "igs"]);
// 图纸/模型包常见的随附文件：说明/广告文本、链接、图片、办公文档、系统缩略缓存
const JUNK_EXTENSIONS = new Set([
  "txt", "url", "lnk", "html", "htm", "mht", "chm", "md", "nfo", "ini", "cfg", "db", "ds_store",
  "doc", "docx", "xls", "xlsx", "ppt", "pptx", "rtf",
  "jpg", "jpeg", "png", "gif", "bmp", "webp", "tif", "tiff", "ico",
]);
// 3D 包额外忽略的随附文件：PDF 说明、SolidWorks 材料库等
const MODEL_JUNK_EXTENSIONS = new Set([...JUNK_EXTENSIONS, "pdf", "sldmat", "slddrt", "prtdot", "asmdot"]);

interface RawEntry {
  fileName: Buffer | string;
  generalPurposeBitFlag: number;
}

function isSystemJunk(name: string): boolean {
  const segments = name.split("/");
  const base = segments[segments.length - 1] ?? "";
  return (
    segments.includes("__MACOSX") ||
    base === ".DS_Store" ||
    base === "Thumbs.db" ||
    base === "desktop.ini" ||
    base.startsWith("._")
  );
}

/** ZIP 条目名：带 UTF-8 标志按 UTF-8；否则国内图纸包多为 GBK，先按 GBK 严格解码，失败退回 latin1 */
function decodeEntryName(entry: yauzl.Entry): string {
  const raw = entry as unknown as RawEntry;
  if (Buffer.isBuffer(raw.fileName)) {
    if (raw.generalPurposeBitFlag & 0x800) return raw.fileName.toString("utf8");
    try {
      return new TextDecoder("gbk", { fatal: true }).decode(raw.fileName);
    } catch {
      return raw.fileName.toString("latin1");
    }
  }
  return String(raw.fileName);
}

function openZip(buffer: Buffer): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(
      buffer,
      { lazyEntries: true, validateEntrySizes: true, decodeStrings: false },
      (err, zipfile) => {
        if (err || !zipfile) {
          reject(new Error("无法解析图纸压缩包（须为标准 ZIP；RAR/7z 请先解压后重新打包为 ZIP）"));
        } else {
          resolve(zipfile);
        }
      },
    );
  });
}

function assertSafeName(name: string): void {
  if (name.includes("\\") || name.startsWith("/") || name.includes("\0")) {
    throw new Error(`图纸压缩包包含非法路径：${name}`);
  }
  if (name.split("/").includes("..")) {
    throw new Error(`图纸压缩包包含路径穿越：${name}`);
  }
}

async function readZipEntries(buffer: Buffer): Promise<Array<{ entry: yauzl.Entry; name: string }>> {
  const zipfile = await openZip(buffer);
  return new Promise((resolve, reject) => {
    const entries: Array<{ entry: yauzl.Entry; name: string }> = [];
    let total = 0;
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      try {
        zipfile.close();
      } catch {
        // 已关闭
      }
      if (error) reject(error);
      else resolve(entries);
    };
    zipfile.on("error", () => finish(new Error("图纸压缩包读取失败（文件可能损坏）")));
    zipfile.on("end", () => finish());
    zipfile.on("entry", (entry) => {
      try {
        const name = decodeEntryName(entry);
        if (name.endsWith("/")) {
          zipfile.readEntry();
          return;
        }
        assertSafeName(name);
        const unixMode = (entry.externalFileAttributes >>> 16) & 0o170000;
        if (unixMode === 0o120000) {
          throw new Error(`图纸压缩包包含符号链接：${name}`);
        }
        entries.push({ entry, name });
        total += entry.uncompressedSize;
        if (entries.length > BUNDLE_LIMITS.maxEntries) {
          throw new Error(`图纸压缩包内文件数超过上限（${BUNDLE_LIMITS.maxEntries}）`);
        }
        if (entry.uncompressedSize > BUNDLE_LIMITS.maxSingleFileBytes) {
          throw new Error(`图纸压缩包内单文件超过 50 MB：${name}`);
        }
        if (total > BUNDLE_LIMITS.maxTotalUncompressedBytes) {
          throw new Error("图纸压缩包解压后总大小超过 150 MB");
        }
        zipfile.readEntry();
      } catch (error) {
        finish(error instanceof Error ? error : new Error(String(error)));
      }
    });
    zipfile.readEntry();
  });
}

/** 第二遍：逐条读出受检文件内容（同时校验压缩数据可读）并逐条校 magic */
async function verifyEntryContents(
  buffer: Buffer,
  names: string[],
  check: (data: Buffer, name: string) => boolean,
  label: string,
): Promise<void> {
  const zipfile = await openZip(buffer);
  const pending = new Set(names);
  let settled = false;
  let resolveWith!: () => void;
  let rejectWith!: (error: Error) => void;
  const done = new Promise<void>((resolve, reject) => {
    resolveWith = resolve;
    rejectWith = reject;
  });
  const finish = (error?: Error) => {
    if (settled) return;
    settled = true;
    try {
      zipfile.close();
    } catch {
      // 已关闭
    }
    if (error) rejectWith(error);
    else resolveWith();
  };

  const readEntry = (entry: yauzl.Entry, name: string) => {
    zipfile.openReadStream(entry, (err, stream) => {
      if (err || !stream) {
        finish(new Error(`无法读取压缩包内${label}：${name}`));
        return;
      }
      const chunks: Buffer[] = [];
      stream.on("data", (chunk: Buffer) => chunks.push(chunk));
      stream.on("error", () => finish(new Error(`无法读取压缩包内${label}：${name}`)));
      stream.on("end", () => {
        const data = Buffer.concat(chunks);
        if (!check(data, name)) {
          finish(new Error(`压缩包内文件不是有效 ${label}：${name}`));
          return;
        }
        pending.delete(name);
        if (pending.size === 0) {
          finish();
        } else {
          zipfile.readEntry();
        }
      });
    });
  };

  zipfile.on("error", () => finish(new Error("图纸压缩包读取失败（文件可能损坏）")));
  zipfile.on("end", () => {
    finish(pending.size === 0 ? undefined : new Error(`不能读取压缩包内的${label}：${[...pending].join("、")}`));
  });
  zipfile.on("entry", (entry) => {
    const name = decodeEntryName(entry);
    if (!name.endsWith("/") && pending.has(name)) readEntry(entry, name);
    else zipfile.readEntry();
  });
  zipfile.readEntry();
  await done;
}

/**
 * 清点 2D 图纸 ZIP 包：返回有效 DWG 清单与忽略的随附文件；不合规直接抛错（中文原因）。
 */
export async function inspectDrawingZip(buffer: Buffer): Promise<DrawingZipInspection> {
  const listed = await readZipEntries(buffer);
  const dwgs: DrawingArchiveItem[] = [];
  const ignored: string[] = [];
  const nested: string[] = [];
  const unsupported: string[] = [];
  for (const { entry, name } of listed) {
    const ext = extensionOf(name);
    if (isSystemJunk(name)) {
      // 系统元数据优先判定：__MACOSX/._xxx.dwg、.DS_Store 之类即使带 .dwg 后缀也不是图纸
      ignored.push(name);
    } else if (ext === "dwg") {
      dwgs.push({ name, bytes: entry.uncompressedSize });
    } else if (ARCHIVE_EXTENSIONS.has(ext)) {
      nested.push(name);
    } else if (JUNK_EXTENSIONS.has(ext)) {
      ignored.push(name);
    } else {
      unsupported.push(name);
    }
  }
  if (nested.length > 0) {
    throw new Error(`图纸压缩包内不支持嵌套压缩包：${nested.join("、")}（请解压后只保留 DWG 再打包）`);
  }
  if (unsupported.length > 0) {
    throw new Error(`图纸压缩包内只能放 DWG 图纸与随附说明文件，发现不支持的文件：${unsupported.join("、")}`);
  }
  if (dwgs.length === 0) {
    throw new Error("图纸压缩包内没有 DWG 文件");
  }
  await verifyEntryContents(
    buffer,
    dwgs.map((d) => d.name),
    (data) => checkMagicNumber(data.subarray(0, 256), "dwg"),
    "DWG（缺少 AC10xx 版本头）",
  );
  dwgs.sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN", { numeric: true }));
  return { dwgs, ignored };
}

/** 模型文件 magic 校验：.sldprt/.sldasm 查 OLE2 头，其余按标准扩展名校验 */
function checkModelMagic(data: Buffer, name: string): boolean {
  const ext = extensionOf(name);
  const canonical = ext === "stp" ? "step" : ext === "igs" ? "iges" : ext;
  return checkMagicNumber(data.subarray(0, 256), canonical);
}

/** 清点 3D SolidWorks 装配体 ZIP 包：保留相对目录结构，拒绝嵌套包/不支持文件/路径穿越/符号链接。 */
export async function inspectModelZip(buffer: Buffer): Promise<ModelZipInspection> {
  const listed = await readZipEntries(buffer);
  const models: DrawingArchiveItem[] = [];
  const ignored: string[] = [];
  const nested: string[] = [];
  const unsupported: string[] = [];
  let sldasm = 0;
  let sldprt = 0;
  for (const { entry, name } of listed) {
    const ext = extensionOf(name);
    if (isSystemJunk(name)) {
      ignored.push(name);
    } else if (MODEL_EXTENSIONS.has(ext)) {
      models.push({ name, bytes: entry.uncompressedSize });
      if (ext === "sldasm") sldasm++;
      if (ext === "sldprt") sldprt++;
    } else if (ARCHIVE_EXTENSIONS.has(ext)) {
      nested.push(name);
    } else if (MODEL_JUNK_EXTENSIONS.has(ext)) {
      ignored.push(name);
    } else {
      unsupported.push(name);
    }
  }
  if (nested.length > 0) {
    throw new Error(`3D 模型压缩包内不支持嵌套压缩包：${nested.join("、")}（请解压后只保留模型文件再打包）`);
  }
  if (unsupported.length > 0) {
    throw new Error(`3D 模型压缩包内只能放模型文件与随附说明文件，发现不支持的文件：${unsupported.join("、")}`);
  }
  if (models.length === 0) {
    throw new Error("3D 模型压缩包内没有模型文件");
  }
  if (sldasm > 0 && sldprt === 0) {
    throw new Error("3D 模型压缩包含 .sldasm 装配体但没有 .sldprt 零件，请用 SOLIDWORKS「Pack and Go」打包完整引用");
  }
  await verifyEntryContents(
    buffer,
    models.map((m) => m.name),
    checkModelMagic,
    "模型文件（.sldprt/.sldasm 须为 OLE2 复合文档，其余须匹配标准文件头）",
  );
  models.sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN", { numeric: true }));
  return { models, ignored, sldasm, sldprt };
}
