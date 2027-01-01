import { describe, expect, it } from "vitest";
import { inspectDrawingZip } from "../src/lib/drawing-archive";
import { checkMagicNumber } from "../src/lib/magic";

// 最小 ZIP 写入器（仅 STORED）：用于构造真实分享包里出现过的各种条目（GBK 文件名、符号链接、路径穿越等）
function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buf) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

interface ZipInput {
  name: string | Buffer;
  data: Buffer;
  unixMode?: number;
  utf8?: boolean;
}

function makeZip(entries: ZipInput[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const item of entries) {
    const name = Buffer.isBuffer(item.name) ? item.name : Buffer.from(item.name, "utf8");
    const flags = item.utf8 === false ? 0 : 0x800;
    const crc = crc32(item.data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(item.data.length, 18);
    local.writeUInt32LE(item.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, item.data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE((3 << 8) | 20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(item.data.length, 20);
    central.writeUInt32LE(item.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(((item.unixMode ?? 0o100644) << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += local.length + name.length + item.data.length;
  }
  const directory = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(directory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, eocd]);
}

const dwg = (version = "AC1027") => Buffer.concat([Buffer.from(version, "ascii"), Buffer.alloc(64, 1)]);
const txt = Buffer.from("更多精品图纸，请勿商用", "utf8");

describe("2D 图纸 ZIP 包清点（多 DWG 打包）", () => {
  it("识别多个 DWG（自然排序），忽略随附说明/广告/系统文件", async () => {
    const zip = makeZip([
      { name: "项目B-02.dwg", data: dwg("AC1021") },
      { name: "项目A-10.dwg", data: dwg("AC1018") },
      { name: "项目A-2.dwg", data: dwg("AC1027") },
      { name: "更多精品图纸.txt", data: txt },
      { name: "店铺链接.url", data: Buffer.from("[InternetShortcut]\r\n") },
      { name: "__MACOSX/._项目A.dwg", data: Buffer.from("mac") },
      { name: "Thumbs.db", data: Buffer.from("db") },
      { name: "说明图/", data: Buffer.alloc(0) },
    ]);
    expect(checkMagicNumber(zip, "zip")).toBe(true);
    const result = await inspectDrawingZip(zip);
    expect(result.dwgs.map((d) => d.name)).toEqual(["项目A-2.dwg", "项目A-10.dwg", "项目B-02.dwg"]);
    expect(result.ignored).toEqual([
      "更多精品图纸.txt",
      "店铺链接.url",
      "__MACOSX/._项目A.dwg",
      "Thumbs.db",
    ]);
  });

  it("无 UTF-8 标志位的 GBK 文件名可正确解码", async () => {
    // "图纸.dwg" 的 GBK 字节（图 CD BC，纸 D6 BD）
    const gbkName = Buffer.from([0xcd, 0xbc, 0xd6, 0xbd, 0x2e, 0x64, 0x77, 0x67]);
    const result = await inspectDrawingZip(makeZip([{ name: gbkName, data: dwg(), utf8: false }]));
    expect(result.dwgs[0]?.name).toBe("图纸.dwg");
  });

  it("嵌套压缩包报错", async () => {
    const zip = makeZip([
      { name: "总图.dwg", data: dwg() },
      { name: "附件.zip", data: Buffer.from("PK\x03\x04inner", "latin1") },
    ]);
    await expect(inspectDrawingZip(zip)).rejects.toThrow(/嵌套压缩包/);
  });

  it("夹杂其它 CAD/模型文件报错并列出文件名", async () => {
    const zip = makeZip([
      { name: "总图.dwg", data: dwg() },
      { name: "装配.step", data: Buffer.from("ISO-10303-21;") },
    ]);
    await expect(inspectDrawingZip(zip)).rejects.toThrow(/不支持的文件：装配\.step/);
  });

  it("没有任何 DWG 报错", async () => {
    const zip = makeZip([{ name: "说明.txt", data: txt }]);
    await expect(inspectDrawingZip(zip)).rejects.toThrow(/没有 DWG 文件/);
  });

  it("DWG 缺少 AC10xx 版本头报错", async () => {
    const zip = makeZip([{ name: "假图纸.dwg", data: Buffer.from("not a dwg", "utf8") }]);
    await expect(inspectDrawingZip(zip)).rejects.toThrow(/不是有效 DWG/);
  });

  it("路径穿越与符号链接报错", async () => {
    const traversal = makeZip([{ name: "../evil.dwg", data: dwg() }]);
    await expect(inspectDrawingZip(traversal)).rejects.toThrow(/路径穿越/);
    const symlink = makeZip([{ name: "link.dwg", data: Buffer.from("/etc/passwd"), unixMode: 0o120777 }]);
    await expect(inspectDrawingZip(symlink)).rejects.toThrow(/符号链接/);
  });
});
