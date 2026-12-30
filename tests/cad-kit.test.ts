import { describe, expect, it } from "vitest";
import { MeshBuilder, circle, polygon, revolvedRingVolumeMm3 } from "../src/lib/cad-kit";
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
