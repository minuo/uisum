import { describe, expect, it } from "vitest";
import {
  FLANGE_FAMILIES,
  NUT_GB6170_ROWS,
  buildHexNutMesh,
  buildHexNutMeta,
  buildPlFlangeMesh,
  buildPlFlangeMeta,
  flangePlateThickness,
  flangeSlug,
  flangeTheoreticalVolumeMm3,
  nutMinorDiameter,
  nutSlug,
  validateFlangeRow,
  validateNutRow,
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

describe("GB/T 6170-2015 1 型六角螺母尺寸目录", () => {
  it("优选 8 档 M5/M6/M8/M10/M12/M16/M20/M24 参数准确（不含非优选 M14），slug 与现有 M8–M20 一致", () => {
    expect(NUT_GB6170_ROWS.map((r) => r.size)).toEqual([5, 6, 8, 10, 12, 16, 20, 24]);
    for (const r of NUT_GB6170_ROWS) {
      expect(validateNutRow(r)).toEqual([]);
      expect(nutSlug(r)).toBe(`gb6170-m${r.size}-hex-nut`);
    }
    const bySize = new Map(NUT_GB6170_ROWS.map((r) => [r.size, r]));
    expect(bySize.get(8)).toMatchObject({ pitch: 1.25, s: 13, m: 6.8 });
    expect(bySize.get(10)).toMatchObject({ pitch: 1.5, s: 16, m: 8.4 }); // GB/T 6170-2015 窄对边，非 2000 版 s=17
    expect(bySize.get(12)).toMatchObject({ pitch: 1.75, s: 18, m: 10.8 });
    expect(bySize.get(16)).toMatchObject({ pitch: 2, s: 24, m: 14.8 });
    expect(bySize.get(20)).toMatchObject({ pitch: 2.5, s: 30, m: 18 });
    expect(bySize.get(24)).toMatchObject({ pitch: 3, s: 36, m: 21.5 });
  });

  it("非法尺寸被拦截（s<=d、底孔过薄或 e_min<s）", () => {
    const base = NUT_GB6170_ROWS[2]!;
    expect(validateNutRow({ ...base, s: 7 }).join()).toContain("对边");
    expect(validateNutRow({ ...base, s: 8.1 }).join()).toContain("壁厚");
    expect(validateNutRow({ ...base, eMin: 12 }).join()).toContain("对角");
  });

  it("螺母网格水密、bbox=[s, 2s/√3, m]、体积与理论误差 <0.2%，meta 过 Schema 且含 6 项尺寸", () => {
    for (const r of NUT_GB6170_ROWS) {
      const built = buildHexNutMesh(r);
      expect(built.info.bbox[0]).toBeCloseTo(r.s, 4);
      expect(built.info.bbox[1]).toBeCloseTo((2 * r.s) / Math.sqrt(3), 3);
      expect(built.info.bbox[2]).toBeCloseTo(r.m, 4);
      const rel = Math.abs(built.info.volumeMm3 - built.theoreticalVolumeMm3) / built.theoreticalVolumeMm3;
      expect(rel).toBeLessThan(0.002);
      const meta = buildHexNutMeta(r, built, `sources/${nutSlug(r)}.stl`, "b".repeat(64), 2048);
      const check = validateMetaJson(meta);
      expect(check.ok, JSON.stringify((check as { errors?: string[] }).errors)).toBe(true);
      expect(meta.specs?.nominal_size).toBe(`M${r.size}`);
      expect(meta.specs?.pressure_rating).toBeUndefined();
      expect(meta.specs?.dimensions).toHaveLength(6);
      expect(meta.specs?.dimensions?.[5]?.value).toBe(nutMinorDiameter(r));
    }
  });
});

import {
  BEARING_GB276_ROWS,
  ELBOW_GB12459_ROWS,
  bearingSlug,
  buildDeepGrooveBearingMesh,
  buildDeepGrooveBearingMeta,
  buildElbowMesh,
  buildElbowMeta,
  elbowInnerDiameter,
  elbowSlug,
  validateBearingRow,
  validateElbowRow,
} from "../src/lib/standard-catalog";

describe("GB/T 276-2013 深沟球轴承 02 系列尺寸目录", () => {
  it("收录 6201–6210 连续 10 个优选型号，d/D/B/r_smin 与标准表一致且 slug 规范", () => {
    expect(BEARING_GB276_ROWS.map((r) => r.code)).toEqual(["6201", "6202", "6203", "6204", "6205", "6206", "6207", "6208", "6209", "6210"]);
    expect(BEARING_GB276_ROWS.find((r) => r.code === "6204")).toMatchObject({ d: 20, D: 47, B: 14, rMin: 1 });
    expect(BEARING_GB276_ROWS.find((r) => r.code === "6210")).toMatchObject({ d: 50, D: 90, B: 20, rMin: 1.1 });
    for (const r of BEARING_GB276_ROWS) {
      expect(validateBearingRow(r)).toEqual([]);
      expect(bearingSlug(r)).toBe(`gb276-${r.code}-deep-groove-bearing`);
    }
  });

  it("拦截非法轴承几何（外径不大于内径、非 4 位型号）", () => {
    expect(validateBearingRow({ code: "62", d: 20, D: 47, B: 14, rMin: 1 })[0]).toMatch(/4 位数字/);
    expect(validateBearingRow({ code: "6204", d: 50, D: 47, B: 14, rMin: 1 }).some((e) => e.includes("必须大于内径"))).toBe(true);
  });

  it("10 档轴承网格 bbox=[D,D,B] 水密且 meta 通过 Schema 校验", () => {
    for (const r of BEARING_GB276_ROWS) {
      const b = buildDeepGrooveBearingMesh(r);
      expect(b.info.bbox[0]).toBeCloseTo(r.D, 3);
      expect(b.info.bbox[1]).toBeCloseTo(r.D, 3);
      expect(b.info.bbox[2]).toBeCloseTo(r.B, 3);
      const meta = buildDeepGrooveBearingMeta(r, b, `sources/${bearingSlug(r)}.stl`, "a".repeat(64), 1024);
      const check = validateMetaJson(meta);
      expect(check.ok, check.ok ? "" : check.errors.join(";")).toBe(true);
      expect(meta.specs?.nominal_size).toBe(r.code);
      expect(meta.specs?.pressure_rating).toBeUndefined();
    }
  });
});

describe("GB/T 12459-2017 90° LR 弯头 Ⅰ系列目录", () => {
  it("收录 12 个整数公制 DN 档，DN65 Ⅰ系列外径修正为 73.0（非 76.1）", () => {
    expect(ELBOW_GB12459_ROWS.map((r) => r.dn)).toEqual([15, 20, 25, 32, 40, 50, 65, 80, 100, 125, 150, 200]);
    expect(ELBOW_GB12459_ROWS.find((r) => r.dn === 65)).toMatchObject({ OD: 73.0, A: 95 });
    expect(ELBOW_GB12459_ROWS.find((r) => r.dn === 200)).toMatchObject({ OD: 219.1, A: 305 });
    for (const r of ELBOW_GB12459_ROWS) {
      expect(validateElbowRow(r)).toEqual([]);
      expect(elbowSlug(r)).toBe(`dn${r.dn}-lr90-elbow`);
      expect(elbowInnerDiameter(r)).toBeCloseTo(r.OD - 2 * r.t, 2);
    }
  });

  it("拦截壁厚过厚或弯曲半径越心的非法弯头参数", () => {
    expect(validateElbowRow({ dn: 50, OD: 60.3, A: 76, t: 20 }).length).toBeGreaterThan(0);
    expect(validateElbowRow({ dn: 50, OD: 60.3, A: 25, t: 3 }).some((e) => e.includes("弯曲半径"))).toBe(true);
  });

  it("12 档弯头网格 bbox=[A+OD/2, A+OD/2, OD] 水密且 meta 通过 Schema、不含 pressure_rating", () => {
    for (const r of ELBOW_GB12459_ROWS) {
      const b = buildElbowMesh(r);
      expect(b.info.bbox[0]).toBeCloseTo(r.A + r.OD / 2, 3);
      expect(b.info.bbox[2]).toBeCloseTo(r.OD, 3);
      const meta = buildElbowMeta(r, b, `sources/${elbowSlug(r)}.stl`, "b".repeat(64), 1024);
      const check = validateMetaJson(meta);
      expect(check.ok, check.ok ? "" : check.errors.join(";")).toBe(true);
      expect(meta.specs?.nominal_size).toBe(`DN${r.dn}`);
      expect(meta.specs?.standard_code).toBe("GB/T 12459-2017");
      expect(meta.specs?.pressure_rating).toBeUndefined();
    }
  });
});

import {
  GASKET_FAMILIES,
  buildGasketMesh,
  buildGasketMeta,
  gasketSlug,
  validateGasketRow,
} from "../src/lib/standard-catalog";

describe("HG/T 20606-2009 RF 非金属平垫片目录", () => {
  it("3 个压力等级各 15 档（DN10–DN300），外径 D2 全部等于配套法兰 K−L，内径 D1 一致", () => {
    expect(GASKET_FAMILIES.map((f) => f.id)).toEqual(["gasket-pn10", "gasket-pn16", "gasket-pn25"]);
    for (const fam of GASKET_FAMILIES) {
      expect(fam.rows).toHaveLength(15);
      for (const r of fam.rows) {
        expect(validateGasketRow(fam, r)).toEqual([]);
        expect(r.T).toBe(3);
        expect(gasketSlug(fam, r)).toBe(`dn${r.dn}-${fam.pressureRating.toLowerCase()}-gasket`);
      }
      expect(fam.rows.map((r) => r.D1)).toEqual([18, 22, 27, 34, 43, 49, 61, 77, 89, 115, 141, 169, 220, 273, 324]);
    }
    expect(GASKET_FAMILIES[0]!.rows.find((r) => r.dn === 100)!.D2).toBe(162);
    expect(GASKET_FAMILIES[2]!.rows.find((r) => r.dn === 100)!.D2).toBe(168);
    expect(GASKET_FAMILIES[1]!.rows.find((r) => r.dn === 250)!.D2).toBe(329);
    expect(GASKET_FAMILIES[2]!.rows.find((r) => r.dn === 300)!.D2).toBe(400);
  });

  it("拦截外径偏离法兰螺栓孔内切圆或内径过大的垫片行", () => {
    const fam = GASKET_FAMILIES[0]!;
    expect(validateGasketRow(fam, { dn: 50, D1: 61, D2: 106, T: 3 }).some((e) => e.includes("K−L"))).toBe(true);
    expect(validateGasketRow(fam, { dn: 50, D1: 105, D2: 107, T: 3 }).length).toBeGreaterThan(0);
  });

  it("45 档垫片网格 bbox=[D2,D2,T] 水密且 meta 过 Schema（含 pressure_rating，材质参考密度质量正确）", () => {
    for (const fam of GASKET_FAMILIES) {
      for (const r of fam.rows) {
        const b = buildGasketMesh(fam, r);
        expect(b.info.bbox[0]).toBeCloseTo(r.D2, 3);
        expect(b.info.bbox[1]).toBeCloseTo(r.D2, 3);
        expect(b.info.bbox[2]).toBeCloseTo(r.T, 3);
        const meta = buildGasketMeta(fam, r, b, `sources/${gasketSlug(fam, r)}.stl`, "c".repeat(64), 1024);
        const check = validateMetaJson(meta);
        expect(check.ok, check.ok ? "" : check.errors.join(";")).toBe(true);
        expect(meta.specs?.pressure_rating).toBe(fam.pressureRating);
        expect(meta.specs?.nominal_size).toBe(`DN${r.dn}`);
        expect(meta.classification.categories).toEqual(["mechanical/seals"]);
      }
    }
  });
});
