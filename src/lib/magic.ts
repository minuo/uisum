export const SOURCE_FORMATS = [
  "stl", "obj", "3mf", "step", "glb", "fbx", "iges", "sldprt", "sldasm", "f3d", "blend", "sat", "dxf", "dwg", "zip", "pdf",
] as const;

export type SourceFormat = (typeof SOURCE_FORMATS)[number];

export const ALLOWED_EXTENSIONS = new Set<string>([
  ...SOURCE_FORMATS,
  "webp", "jpg", "json",
]);

function ascii(data: Buffer): string {
  return data.subarray(0, Math.min(data.length, 256)).toString("latin1");
}

// OLE2 复合文档头：SOLIDWORKS 零件/装配体（.sldprt/.sldasm）均为 CFBF 容器
const OLE2_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
// 其余专有二进制格式（f3d/blend/sat）无稳定公开 magic，靠白名单 + 非空 + 本地杀毒兜底。
const UNCHECKED_MAGIC = new Set(["f3d", "blend", "sat"]);

export function checkMagicNumber(data: Buffer, ext: string): boolean {
  if (data.length === 0) return false;
  if (UNCHECKED_MAGIC.has(ext)) return true;

  switch (ext) {
    case "stl": {
      const head = ascii(data);
      if (head.startsWith("solid")) return true;
      if (data.length < 84) return false;
      const triangleCount = data.readUInt32LE(80);
      return data.length === 84 + triangleCount * 50;
    }
    case "step":
      return ascii(data).startsWith("ISO-10303-21;");
    case "obj":
      return /^(\s*(v |vn |vt |f |o |g |#|\r?\n))/.test(ascii(data));
    case "3mf":
    case "glb":
      // 3MF 是 ZIP 容器；GLB 必须带 glTF magic 与版本 2。
      return ext === "3mf"
        ? data.subarray(0, 2).toString("ascii") === "PK"
        : data.subarray(0, 4).toString("ascii") === "glTF" && data.readUInt32LE(4) === 2;
    case "fbx":
      return ascii(data).startsWith("Kaydara FBX Binary") || ascii(data).startsWith("; FBX");
    case "iges":
      return ascii(data).startsWith("S      1H,,");
    case "dxf":
      return /^\s*0\s*\r?\nSECTION/.test(ascii(data));
    case "dwg":
      return /^AC(10|12|14|15|18|21|24|27|28|32|33|34|35|36|37|38|41|42|43|44|45|47|48|49|50|51|52|53|54|55|56|57|58|59|6[0-9])\d?/.test(ascii(data));
    case "sldprt":
    case "sldasm":
      return data.length >= 8 && data.subarray(0, 8).equals(OLE2_MAGIC);
    case "zip":
      // 源包（2D 多 DWG / 3D 多零件装配体）：标准 ZIP 本地文件头 / 空归档目录结束标记
      return data.length >= 4 && data.subarray(0, 2).toString("ascii") === "PK" && (data[2] === 3 || data[2] === 5) && (data[2] === 5 ? data[3] === 6 : data[3] === 4);
    case "pdf":
      return ascii(data).startsWith("%PDF-");
    case "webp":
      return data.length >= 16 && data.subarray(0, 4).toString("ascii") === "RIFF" && data.subarray(8, 12).toString("ascii") === "WEBP";
    case "jpg":
      return data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
    case "json": {
      try {
        JSON.parse(data.toString("utf8"));
        return true;
      } catch {
        return false;
      }
    }
    default:
      return false;
  }
}

export function extensionOf(filePath: string): string {
  const name = filePath.split("/").pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}
