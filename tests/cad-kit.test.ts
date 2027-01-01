import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { MeshBuilder, circle, polygon, revolvedRingVolumeMm3, renderTurntableFromTriangles } from "../src/lib/cad-kit";
import { isValidSubjectId } from "../src/lib/subject";
import { signUrl } from "../src/lib/storage";

describe("参数化 CAD 内核（cad-kit）", () => {
  it("六角螺母棱柱（带圆孔）生成封闭水密网格且对边尺寸精确", () => {
    const s = 18; // GB/T 6170 M12 对边
    const rHex = s / Math.sqrt(3);
    const hex = polygon(Array.from({ length: 6 }, (_, k): [number, number] => {
      const a = Math.PI / 6 + (Math.PI / 3) * k;
      return [rHex * Math.cos(a), rHex * Math.sin(a)];
    }));
    const mesh = new MeshBuilder();
    mesh.addPrism(hex, [circle(0, 0, 5.05, 120)], 0, 10.8);
    const info = mesh.inspect(); // 内部断言水密流形 + 正有向体积
    expect(info.bbox[0]).toBeCloseTo(18, 3); // X 方向为对边宽
    expect(info.bbox[2]).toBeCloseTo(10.8, 4);
    expect(info.polyCount).toBeGreaterThan(200);

    const stl = mesh.toBinaryStl("test nut");
    expect(stl.length).toBe(84 + info.polyCount * 50);
    expect(stl.readUInt32LE(80)).toBe(info.polyCount);
  });

  it("90° 长半径弯头扫掠内外壁与端面封口闭合水密", () => {
    const mesh = new MeshBuilder();
    mesh.addElbow(76, 60.3, 53.9, 48, 72);
    const info = mesh.inspect();
    // 90° 弯头位于以弯曲中心为原点的一个象限内，外廓边长 = R + OD/2 = 76 + 30.15 = 106.15（中心至端面 A=R 从两轴线交点量起）
    expect(info.bbox[0]).toBeCloseTo(106.15, 3);
    expect(info.bbox[1]).toBeCloseTo(106.15, 3);
    expect(info.bbox[2]).toBeCloseTo(60.3, 3);
  });

  it("回转截面生成矩形环：CCW/CW 输入体积一致且封闭水密、bbox 精确", () => {
    const rect: Array<[number, number]> = [[10, 0], [20, 0], [20, 8], [10, 8]];
    const m1 = new MeshBuilder();
    m1.addRevolvedRing(rect, 120);
    const i1 = m1.inspect();
    expect(i1.bbox).toEqual([40, 40, 8]);
    expect(i1.volumeMm3).toBeCloseTo(Math.PI * (400 - 100) * 8, -2);
    expect(Math.abs(i1.volumeMm3 - revolvedRingVolumeMm3(rect)) / revolvedRingVolumeMm3(rect)).toBeLessThan(0.001);

    // 反向（CW）输入应自动校正为正体积
    const m2 = new MeshBuilder();
    m2.addRevolvedRing([...rect].reverse(), 120);
    expect(m2.inspect().volumeMm3).toBeCloseTo(i1.volumeMm3, 4);
  });

  it("多壳体回转（轴承内外双圈不相交截面）合并后逐边配对水密且体积等于两环之和", () => {
    const inner: Array<[number, number]> = [[10, 0], [14, 0], [14, 5], [10, 5]];
    const outer: Array<[number, number]> = [[20, 0], [25, 0], [25, 5], [20, 5]];
    const single = new MeshBuilder();
    single.addRevolvedRing(inner, 120);
    single.addRevolvedRing(outer, 120);
    const info = single.inspect();
    expect(info.bbox).toEqual([50, 50, 5]);
    const expected = revolvedRingVolumeMm3(inner) + revolvedRingVolumeMm3(outer);
    expect(Math.abs(info.volumeMm3 - expected) / expected).toBeLessThan(0.001);
  });

  it("回转截面拒绝 r≤0、重复相邻顶点与过小分段数", () => {
    const m = new MeshBuilder();
    expect(() => m.addRevolvedRing([[0, 0], [5, 0], [5, 5]])).toThrow(/半径必须为正数/);
    expect(() => m.addRevolvedRing([[5, 0], [5, 0], [8, 5]])).toThrow(/重复相邻顶点/);
    expect(() => m.addRevolvedRing([[5, 0], [8, 0], [8, 5]], 4)).toThrow(/分段数/);
  });
});

describe("身份与 URL 安全契约", () => {
  it("subject_id 严格匹配 anon:UUIDv4 格式", () => {
    expect(isValidSubjectId("anon:550e8400-e29b-41d4-a716-446655440000")).toBe(true);
    expect(isValidSubjectId("usr:123")).toBe(false);
    expect(isValidSubjectId("anon:550e8400-e29b-11d4-a716-446655440000")).toBe(false); // 非 v4
    expect(isValidSubjectId(undefined)).toBe(false);
  });

  it("公开预览 signUrl 返回无签名预览路径（不含 key/exp/sig 参数）", () => {
    const r = signUrl("preview/ab/cdef.webp", "public", 600);
    expect(r.url).toContain("/preview/preview/ab/cdef.webp");
    expect(r.url).not.toContain("sig=");
    expect(r.url).not.toContain("exp=");
  });
});

/** 用 dwebp 解码 WebP → P6 PPM，返回宽高与 RGB 字节，供像素级断言。 */
function decodeWebp(file: string): { width: number; height: number; data: Buffer } {
  const ppm = execFileSync("dwebp", [file, "-ppm", "-o", "-"], {
    stdio: ["ignore", "pipe", "ignore"],
    maxBuffer: 32 * 1024 * 1024,
  });
  const isSpace = (c: number): boolean => c === 9 || c === 10 || c === 11 || c === 12 || c === 13 || c === 32;
  let pos = 0;
  const tokens: string[] = [];
  while (tokens.length < 4) {
    while (pos < ppm.length && isSpace(ppm[pos]!)) pos++;
    const start = pos;
    while (pos < ppm.length && !isSpace(ppm[pos]!)) pos++;
    tokens.push(ppm.subarray(start, pos).toString("ascii"));
    pos++;
  }
  if (tokens[0] !== "P6") throw new Error(`非 P6 PPM：${tokens[0]}`);
  return { width: Number(tokens[1]), height: Number(tokens[2]), data: ppm.subarray(pos) };
}

/** 统计与预期背景色不同的主体像素包围盒占画布比例（WebP 有损压缩容差 6）。 */
function subjectFillRatio(
  img: { width: number; height: number; data: Buffer },
  bgAt: (y: number) => [number, number, number],
): number {
  let minX = img.width, maxX = -1, minY = img.height, maxY = -1;
  for (let y = 0; y < img.height; y++) {
    const bg = bgAt(y);
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 3;
      if (Math.abs(img.data[i]! - bg[0]) <= 6 &&
          Math.abs(img.data[i + 1]! - bg[1]) <= 6 &&
          Math.abs(img.data[i + 2]! - bg[2]) <= 6) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return Math.max((maxX - minX + 1) / img.width, (maxY - minY + 1) / img.height);
}

describe("HQ 转台渲染与白底图位开关", () => {
  const cube = (): MeshBuilder => {
    const m = new MeshBuilder();
    m.addPrism(polygon([[-10, -10], [10, -10], [10, 10], [-10, 10]]), [], 0, 20);
    return m;
  };
  const tmpDirs: string[] = [];
  const makeDir = (): string => {
    const d = mkdtempSync(path.join(os.tmpdir(), "uisum-turntable-"));
    tmpDirs.push(d);
    return d;
  };
  afterAll(() => { for (const d of tmpDirs) rmSync(d, { recursive: true, force: true }); });

  it("旧 2 参数签名兼容：4 张 1200×1200 WebP 且默认主体占比 0.82", () => {
    const m = cube();
    const info = m.inspect();
    const dir = makeDir();
    m.renderTurntable(dir, info);
    expect(readdirSync(dir).sort()).toEqual(["turntable_1.webp", "turntable_2.webp", "turntable_3.webp", "turntable_4.webp"]);
    const img = decodeWebp(path.join(dir, "turntable_2.webp"));
    expect(img.width).toBe(1200);
    expect(img.height).toBe(1200);
    // steel 渐变背景：bgTop [250,252,255] → bgBottom [232,238,246]
    const fill = subjectFillRatio(img, (y) => {
      const t = y / (img.height - 1);
      return [250 - 18 * t, 252 - 14 * t, 255 - 9 * t];
    });
    expect(fill).toBeGreaterThan(0.78);
    expect(fill).toBeLessThan(0.86);
    expect([img.data[0]!, img.data[1]!, img.data[2]!]).not.toEqual([255, 255, 255]);
  });

  it("white 主题与 whiteBackground 开关输出纯白背景并按白底图位占比 0.74 取景", () => {
    const m = cube();
    const info = m.inspect();
    for (const opts of [
      { size: 300, ssaa: 1, theme: "white" as const },
      { size: 300, ssaa: 1, theme: "slate" as const, whiteBackground: true },
    ]) {
      const dir = makeDir();
      renderTurntableFromTriangles(m.tris, info, dir, opts);
      const img = decodeWebp(path.join(dir, "turntable_2.webp"));
      expect(img.width).toBe(300);
      expect([img.data[0]!, img.data[1]!, img.data[2]!]).toEqual([255, 255, 255]);
      const fill = subjectFillRatio(img, () => [255, 255, 255]);
      expect(fill).toBeGreaterThan(0.70);
      expect(fill).toBeLessThan(0.78);
    }
  });

  it("非法渲染参数明确拒绝", () => {
    const m = cube();
    const info = m.inspect();
    const dir = makeDir();
    expect(() => renderTurntableFromTriangles(m.tris, info, dir, { size: 50 })).toThrow(/输出尺寸/);
    expect(() => renderTurntableFromTriangles(m.tris, info, dir, { ssaa: 5 })).toThrow(/SSAA/);
    expect(() => renderTurntableFromTriangles(m.tris, info, dir, { fill: 0.99 })).toThrow(/主体占比/);
    expect(() => renderTurntableFromTriangles(m.tris, info, dir, { theme: "unknown" as never })).toThrow(/未知转台主题/);
  });
});
