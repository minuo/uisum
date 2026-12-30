import { describe, expect, it } from "vitest";
import {
  FLANGE_FAMILIES,
  buildPlFlangeMesh,
  buildPlFlangeMeta,
  flangePlateThickness,
  flangeSlug,
  flangeTheoreticalVolumeMm3,
  validateFlangeRow,
} from "../src/lib/standard-catalog";
import { validateMetaJson } from "../src/lib/meta-schema";

describe("HG/T 20592 PL-RF 标准法兰尺寸目录", () => {
  it("PN10、PN16、PN25 各含 DN10–DN300 共 15 档，全部通过几何不变量校验且 slug 规范", () => {
    const expectedDns = [10, 15, 20, 25, 32, 40, 50, 65, 80, 100, 125, 150, 200, 250, 300];
    for (const family of Object.values(FLANGE_FAMILIES)) {
      expect(family.rows.map((r) => r.dn)).toEqual(expectedDns);
      for (const r of family.rows) {
        expect(validateFlangeRow(r)).toEqual([]);
        expect(flangePlateThickness(r)).toBeCloseTo(r.C - 2, 6);
        expect(flangeSlug(family, r)).toBe(`dn${r.dn}-${family.id}-flange`);
      }
    }
  });

  it("关键标准数据与跨压力等级差异准确（DN300 d 与 PN200/250 连接尺寸不同）", () => {
    const pn10 = FLANGE_FAMILIES.pn10.rows;
    const pn16 = FLANGE_FAMILIES.pn16.rows;
    expect(pn10.find((r) => r.dn === 300)!.d).toBe(370);
    expect(pn16.find((r) => r.dn === 300)!.d).toBe(378);
    expect(pn10.find((r) => r.dn === 200)!.n).toBe(8);
    expect(pn16.find((r) => r.dn === 200)!.n).toBe(12);
    expect(pn16.find((r) => r.dn === 250)!.D).toBe(405);
    // PN25 大口径连接尺寸与密封面 d 变化：DN100 D=235/d=162（PN10/16 D=220/d=158），DN300 n=16 M27
    const pn25 = FLANGE_FAMILIES.pn25.rows;
    expect(pn25.find((r) => r.dn === 100)).toMatchObject({ D: 235, K: 190, L: 22, n: 8, bolt: "M20", C: 26, d: 162 });
    expect(pn25.find((r) => r.dn === 250)!.d).toBe(335);
    expect(pn25.find((r) => r.dn === 300)).toMatchObject({ D: 485, n: 16, bolt: "M27", C: 38, d: 395 });
    expect(pn10.find((r) => r.dn === 250)!.D).toBe(395);
    // HG/T 20592 DN65 A 系列钢管外径 76.1（不是 GB/T 9124.1 的 73.0），8-φ18
    expect(pn16.find((r) => r.dn === 65)).toMatchObject({ pipeOD: 76.1, D: 185, K: 145, L: 18, n: 8, C: 20, f1: 2, B1: 77.5 });
  });

  it("非法几何关系被 validateFlangeRow 拦截（孔侵入密封面、内径小于管外径、f1>=C、孔出界）", () => {
    const base = { ...FLANGE_FAMILIES.pn16.rows.find((r) => r.dn === 50)! };
    expect(validateFlangeRow({ ...base, K: 108 }).join()).toContain("侵入密封面");
    expect(validateFlangeRow({ ...base, B1: 59 }).join()).toContain("套入");
    expect(validateFlangeRow({ ...base, f1: 19 }).join()).toContain("f1");
    expect(validateFlangeRow({ ...base, D: 130 }).join()).toContain("外圆半径");
    expect(validateFlangeRow({ ...base, n: 6 }).join()).toContain("4 的倍数");
  });

  it("建模网格水密、bbox 总高等于 C（不重复加 f1），体积与理论解析值误差 < 0.2%", () => {
    for (const family of Object.values(FLANGE_FAMILIES)) {
      for (const r of family.rows) {
        const built = buildPlFlangeMesh(r);
        expect(built.info.bbox[0]).toBeCloseTo(r.D, 2);
        expect(built.info.bbox[1]).toBeCloseTo(r.D, 2);
        expect(built.info.bbox[2]).toBeCloseTo(r.C, 4);
        const relErr = Math.abs(built.info.volumeMm3 - built.theoreticalVolumeMm3) / built.theoreticalVolumeMm3;
        expect(relErr).toBeLessThan(0.002);
        expect(flangeTheoreticalVolumeMm3(r)).toBeGreaterThan(0);
      }
    }
  });

  it("生成的 meta.json 通过 Schema 校验，含 12 项有序尺寸参数与正确 specs", () => {
    for (const family of Object.values(FLANGE_FAMILIES)) {
      for (const r of family.rows) {
        const built = buildPlFlangeMesh(r);
        const meta = buildPlFlangeMeta(family, r, built, `sources/dn${r.dn}.stl`, "a".repeat(64), 1024);
        const check = validateMetaJson(meta);
        expect(check.ok, JSON.stringify((check as { errors?: string[] }).errors)).toBe(true);
        expect(meta.specs?.nominal_size).toBe(`DN${r.dn}`);
        expect(meta.specs?.pressure_rating).toBe(family.pressureRating);
        expect(meta.specs?.standard_code).toBe("HG/T 20592-2009");
        expect(meta.specs?.dimensions).toHaveLength(12);
        expect(meta.geometry).toMatchObject({ bbox: [r.D, r.D, r.C] });
        expect(meta.summary).toContain(`外圈光身板厚 ${r.C - r.f1} mm`);
      }
    }
  });
});
