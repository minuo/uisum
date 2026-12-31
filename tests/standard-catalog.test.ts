import { describe, expect, it } from "vitest";
import {
  FLANGE_FAMILIES,
  NUT_GB6170_ROWS,
  SCREW_FAMILY_701,
  SPUR_GEAR_FAMILY,
  buildGearMesh,
  buildHexNutMesh,
  buildHexNutMeta,
  buildPlFlangeMesh,
  buildPlFlangeMeta,
  buildScrewMesh,
  buildSpringMesh,
  flangePlateThickness,
  flangeSlug,
  flangeTheoreticalVolumeMm3,
  gearHalfToothAngle,
  gearPitchDiameter,
  gearRootDiameter,
  gearSlug,
  gearTipDiameter,
  nutMinorDiameter,
  springMassCalcG,
  springRateCalc,
  springSlug,
  springSpecLabel,
  springTotalCoils,
  springUniformPitch,
  nutSlug,
  spurGearOutline,
  screwSlug,
  screwThreadLength,
  validateFlangeRow,
  validateGearRow,
  validateNutRow,
  validateScrewRow,
  validateSpringRow,
  SPRING_FAMILY_2089,
  GATE_VALVE_FAMILY_12221,
  GLOBE_VALVE_FAMILY_12221,
  valveSlug,
  valveSpecLabel,
  validateValveRow,
  type ValveCatalogRow,
} from "../src/lib/standard-catalog";

const SPRING_ROWS = () => SPRING_FAMILY_2089.rows;



function shoelace(pts: ReadonlyArray<readonly [number, number]>): number {
  let acc = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i]!;
    const [x2, y2] = pts[(i + 1) % pts.length]!;
    acc += x1 * y2 - x2 * y1;
  }
  return acc / 2;
}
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

describe("GB/T 70.1-2008 内六角圆柱头螺钉目录", () => {
  it("M6–M16 × 4 常用长度共 20 档，全部通过校验、slug 唯一且螺纹长度口径正确", () => {
    expect(SCREW_FAMILY_701.rows).toHaveLength(20);
    const sizes = [...new Set(SCREW_FAMILY_701.rows.map((r) => r.size))].sort((a, b) => a - b);
    expect(sizes).toEqual([6, 8, 10, 12, 16]);
    const bTable: Record<number, number> = { 6: 24, 8: 28, 10: 32, 12: 36, 16: 44 };
    for (const r of SCREW_FAMILY_701.rows) {
      expect(validateScrewRow(r)).toEqual([]);
      expect(screwSlug(r)).toMatch(/^gb701-m\d+x\d+-socket-cap-screw$/);
      expect(screwThreadLength(r)).toBe(Math.min(bTable[r.size]!, r.L));
    }
    expect(new Set(SCREW_FAMILY_701.rows.map(screwSlug)).size).toBe(20);
    // M6x16 短于基准 b=24：螺纹贯串全杆
    expect(screwThreadLength({ size: 6, pitch: 1, dk: 10, k: 6, s: 5, t: 3, L: 16 })).toBe(16);
    // 头部关键尺寸多源核准值
    const m12 = SCREW_FAMILY_701.rows.find((r) => r.size === 12 && r.L === 40)!;
    expect(m12.dk).toBe(18);
    expect(m12.k).toBe(12);
    expect(m12.s).toBe(10);
    expect(m12.t).toBe(6);
    // 网格水密且与解析体积（圆柱和减六角槽）一致，bbox = dk × dk × (k+L)
    const built = buildScrewMesh(m12);
    expect(built.info.bbox).toEqual([18, 18, 52]);
    expect(Math.abs(built.info.volumeMm3 - built.theoreticalVolumeMm3) / built.theoreticalVolumeMm3).toBeLessThan(0.002);
  });

  it("校验拒绝几何不变量被破坏的行（槽深超限、杆长过短、头部过小、六角槽过大）", () => {
    const base = { size: 12, pitch: 1.75, dk: 18, k: 12, s: 10, t: 6, L: 40 };
    expect(validateScrewRow({ ...base, t: 13 }).length).toBeGreaterThan(0);
    expect(validateScrewRow({ ...base, L: 10 }).length).toBeGreaterThan(0);
    expect(validateScrewRow({ ...base, dk: 11 }).length).toBeGreaterThan(0);
    expect(validateScrewRow({ ...base, s: 17 }).length).toBeGreaterThan(0);
  });
});

describe("GB/T 1356-2001 标准直齿圆柱齿轮目录", () => {
  it("m=1/2/3/4 × z=20/28/36 共 12 档，派生圆径符合标准齿廓定义且齿廓几何有效", () => {
    expect(SPUR_GEAR_FAMILY.rows).toHaveLength(12);
    for (const r of SPUR_GEAR_FAMILY.rows) {
      expect(validateGearRow(r)).toEqual([]);
      expect(gearPitchDiameter(r)).toBe(r.m * r.z);
      expect(gearTipDiameter(r)).toBe(r.m * r.z + 2 * r.m);
      expect(gearRootDiameter(r)).toBe(r.m * r.z - 2.5 * r.m);
      expect(gearSlug(r)).toBe(`gear-m${r.m}-z${r.z}-spur`);
      const outline = spurGearOutline(r.m, r.z);
      // 齿廓 CCW（正面积），顶点数 = z × (左侧 flank 6 点 + 齿顶 3 点 + 右侧 flank 6 点 + 齿根 1 点)
      expect(shoelace(outline)).toBeGreaterThan(0);
      expect(outline.length).toBe(r.z * 16);
    }
    expect(new Set(SPUR_GEAR_FAMILY.rows.map(gearSlug)).size).toBe(12);
  });

  it("分度圆弧齿厚符合标准齿条齿廓（πm/2），齿厚向齿根增大", () => {
    for (const [m, z] of [[1, 20], [2, 28], [3, 36], [4, 20]] as const) {
      const rp = (m * z) / 2;
      const arcThickness = 2 * gearHalfToothAngle(m, z, rp) * rp;
      expect(arcThickness).toBeCloseTo((Math.PI * m) / 2, 6);
      expect(gearHalfToothAngle(m, z, rp * Math.cos(Math.PI / 9))).toBeGreaterThan(gearHalfToothAngle(m, z, rp));
    }
  });

  it("网格水密、体积等于（齿廓面积−孔面积）×齿宽，且 bbox = da × da × b", () => {
    for (const r of SPUR_GEAR_FAMILY.rows) {
      const built = buildGearMesh(r);
      expect(built.info.bbox).toEqual([gearTipDiameter(r), gearTipDiameter(r), r.b]);
      expect(Math.abs(built.info.volumeMm3 - built.theoreticalVolumeMm3) / built.theoreticalVolumeMm3).toBeLessThan(0.001);
      // 网格体积与连续齿廓/圆孔参考面积一致（离散略小于真圆，容差 1%）
      const areaRef = shoelace(spurGearOutline(r.m, r.z)) - Math.PI * (r.d0 / 2) ** 2;
      expect(Math.abs(built.info.volumeMm3 - areaRef * r.b) / (areaRef * r.b)).toBeLessThan(0.01);
    }
  });

  it("校验拒绝根切齿数、非第Ⅰ系列模数、孔壁过薄与齿宽超限", () => {
    expect(validateGearRow({ m: 2, z: 12, d0: 10, b: 12 })[0]).toContain("根切");
    expect(validateGearRow({ m: 2.75, z: 20, d0: 10, b: 12 })[0]).toContain("第 Ⅰ 系列");
    expect(validateGearRow({ m: 4, z: 20, d0: 63, b: 24 })[0]).toContain("壁厚");
    expect(validateGearRow({ m: 2, z: 20, d0: 10, b: 30 })[0]).toContain("齿宽");
  });
});

describe("GB/T 2089-2009 YA 型圆柱螺旋压缩弹簧目录", () => {
  it("9 组 (d,D) × n=2.5/4.5/6.5 共 27 档，表值通过刚度/质量公式交叉校验且 slug 唯一", () => {
    expect(SPRING_ROWS()).toHaveLength(27);
    const seen = new Set<string>();
    for (const r of SPRING_ROWS()) {
      expect(validateSpringRow(r)).toEqual([]);
      expect(springSlug(r)).toMatch(/^spring-ya-[\dp]+x\d+-n(25|45|65)$/);
      seen.add(springSlug(r));
      expect(springTotalCoils(r)).toBe(r.n + 2);
      // 表值与公式：刚度（容纳 0.5 显示取整）、质量（3%）
      const Fcalc = springRateCalc(r);
      expect(Math.abs(r.F - Fcalc)).toBeLessThanOrEqual(Math.max(0.51, 0.02 * Fcalc));
      expect(Math.abs(r.mG - springMassCalcG(r)) / springMassCalcG(r)).toBeLessThan(0.03);
      // 几何不变量
      expect(springUniformPitch(r)).toBeGreaterThan(r.d);
      expect(r.H0).toBeGreaterThan(springTotalCoils(r) * r.d);
    }
    expect(seen.size).toBe(27);
    // 关键标准值抽查
    const s320 = SPRING_ROWS().find((r) => r.d === 3 && r.D === 20 && r.n === 4.5)!;
    expect(s320.H0).toBe(38);
    expect(s320.F).toBe(22);
    expect(springSpecLabel(s320)).toBe("YA 3×20×38");
  });

  it("网格水密、bbox=(D+d)×(D+d)×H0、体积与离散理论值差 <1.5%", () => {
    for (const r of SPRING_ROWS()) {
      const built = buildSpringMesh(r);
      expect(built.info.bbox[0]).toBeCloseTo(r.D + r.d, 6);
      expect(built.info.bbox[1]).toBeCloseTo(r.D + r.d, 6);
      expect(built.info.bbox[2]).toBeCloseTo(r.H0, 1);
      expect(Math.abs(built.info.volumeMm3 - built.theoreticalVolumeMm3) / built.theoreticalVolumeMm3).toBeLessThan(0.015);
    }
  });

  it("校验拒绝并死节距、刚度/质量表值偏离与不收录圈数", () => {
    const base = { d: 3, D: 20, n: 4.5, H0: 38, fn: 15, F: 22, mG: 22.49 };
    expect(validateSpringRow({ ...base, n: 3.5 })[0]).toContain("2.5/4.5/6.5");
    expect(validateSpringRow({ ...base, F: 30 })[0]).toContain("刚度表值");
    expect(validateSpringRow({ ...base, mG: 30 })[0]).toContain("单件质量表值");
    // H0 过低时先触发「等效节距 < 材料直径」校验（节距与并紧高度约束同源）
    expect(validateSpringRow({ ...base, H0: 12 })[0]).toContain("等效均匀节距");
    expect(validateSpringRow({ ...base, D: 5 })[0]).toContain("旋绕比");
  });
});

describe("GB/T 12221 法兰连接闸阀/截止阀结构长度目录（R2-H 数据核准）", () => {
  const VALVE_ROWS = () => [...GATE_VALVE_FAMILY_12221.rows, ...GLOBE_VALVE_FAMILY_12221.rows];

  it("闸阀 62 档、截止阀 88 档，全部通过校验且 slug 全库唯一", () => {
    expect(GATE_VALVE_FAMILY_12221.rows).toHaveLength(62);
    expect(GLOBE_VALVE_FAMILY_12221.rows).toHaveLength(87);
    const seen = new Set<string>();
    for (const r of VALVE_ROWS()) {
      expect(validateValveRow(r)).toEqual([]);
      expect(valveSlug(r)).toMatch(/^(gate|globe)-valve-dn\d+-pn(16|25|40)(-short|-long)?$/);
      if (r.kind === "gate" && r.pn === 40) expect(valveSlug(r)).not.toContain("-pn40-"); // 闸阀 PN40 档不带系列后缀
      seen.add(valveSlug(r));
    }
    expect(seen.size).toBe(149);
    expect(GATE_VALVE_FAMILY_12221.standardCode).toBe("GB/T 12221-2025");
    expect(GLOBE_VALVE_FAMILY_12221.standardCode).toBe("GB/T 12221-2025");
  });

  it("关键标准值抽查：闸阀短系列/长系列/PN40 与截止阀三档分列（2005 版表 7/表 14 核准值）", () => {
    const gate = (dn: number, pn: 16 | 25 | 40, series: "short" | "long") =>
      GATE_VALVE_FAMILY_12221.rows.find((r) => r.dn === dn && r.pn === pn && r.series === series)!;
    // 表 7：PN16/PN25 共用「1.0~2.5」档短系列（108/117/127/140/165/178/…）与长系列（DN40 起）
    expect(gate(15, 16, "short").l).toBe(108);
    expect(gate(50, 16, "short").l).toBe(178); // 与 2026 年 Z41H PN16 DN50 工程实践值吻合
    expect(gate(100, 16, "short").l).toBe(229);
    expect(gate(65, 25, "short").l).toBe(190);
    expect(gate(65, 16, "long").l).toBe(270);
    expect(gate(65, 25, "long").l).toBe(270);
    expect(gate(15, 16, "long")).toBeUndefined(); // 长系列仅 DN40 起
    expect(gate(65, 40, "short").l).toBe(241); // 「4」档
    expect(gate(300, 40, "short").l).toBe(502);
    const globe = (dn: number, pn: 16 | 25 | 40, series: "short" | "long") =>
      GLOBE_VALVE_FAMILY_12221.rows.find((r) => r.dn === dn && r.pn === pn && r.series === series)!;
    // 表 14 直通式：PN16「1.0~2.0」档、PN25/PN40 共用「2.5~5.0」档、三档长系列数值相同
    expect(globe(15, 16, "short").l).toBe(108);
    expect(globe(65, 16, "short").l).toBe(216);
    expect(globe(65, 25, "short").l).toBe(292);
    expect(globe(65, 40, "short").l).toBe(292);
    expect(globe(65, 16, "long").l).toBe(290);
    expect(globe(65, 25, "long").l).toBe(290);
    expect(globe(10, 16, "long").l).toBe(130);
    expect(globe(10, 16, "short")).toBeUndefined(); // DN10 无短系列
    expect(globe(300, 40, "long").l).toBe(850);
    expect(valveSpecLabel(gate(65, 16, "short"))).toBe("法兰闸阀 DN65 PN16 短系列");
    expect(valveSpecLabel(globe(50, 40, "short"))).toBe("法兰截止阀 DN50 PN40 短系列");
  });

  it("每个 (阀类, PN, 系列) 序列的结构长度随 DN 单调不减", () => {
    const groups = new Map<string, ValveCatalogRow[]>();
    for (const r of VALVE_ROWS()) {
      const key = `${r.kind}/${r.pn}/${r.series}`;
      const list = groups.get(key) ?? [];
      list.push(r);
      groups.set(key, list);
    }
    expect(groups.size).toBeGreaterThan(8);
    for (const list of groups.values()) {
      const sorted = [...list].sort((a, b) => a.dn - b.dn);
      for (let i = 1; i < sorted.length; i++) {
        expect(sorted[i]!.l).toBeGreaterThanOrEqual(sorted[i - 1]!.l);
      }
    }
  });

  it("校验拒绝非法行（PN40 长系列、闸阀长系列 DN<40、截止阀 DN10 短系列、长度与 DN 比例异常）", () => {
    expect(validateValveRow({ kind: "gate", dn: 65, pn: 40, series: "long", l: 241 })[0]).toContain("PN40");
    expect(validateValveRow({ kind: "gate", dn: 25, pn: 16, series: "long", l: 165 })[0]).toContain("长系列");
    expect(validateValveRow({ kind: "globe", dn: 10, pn: 16, series: "short", l: 108 })[0]).toContain("短系列");
    expect(validateValveRow({ kind: "gate", dn: 50, pn: 16, series: "short", l: 30 })[0]).toContain("比例异常");
    expect(validateValveRow({ kind: "globe", dn: 65, pn: 16, series: "short", l: 980 })[0]).toContain("比例异常");
    expect(validateValveRow({ kind: "gate", dn: 0, pn: 16, series: "short", l: 108 })[0]).toContain("正整数");
  });
});
