/**
 * 标准件尺寸目录与参数化批量生成（纯函数模块，可直接被单测与 CLI 脚本复用）。
 *
 * 当前收录：HG/T 20592-2009 板式平焊法兰 PL-RF（欧洲 PN 体系，A 系列钢管外径）。
 * 尺寸核准来源（同一标准库逐表核对，禁止与 GB/T 9124.1 或 EN 1092-1 混抄）：
 * - 连接尺寸与法兰厚度 C、法兰内径 B1（A 列）：
 *   - PN10：表 8.2.1-3《PN10 板式平焊钢制管法兰》（英科宇 HG20592-8-2-1-3）
 *   - PN16：表 8.2.1-4《PN16 板式平焊钢制管法兰》（英科宇 HG20592-8-2-1-4）
 * - RF 突面密封面外径 d 与高度 f1：表 3.2.5-1（HG20592-3-2-5-1），f1 全系列 = 2 mm；
 *   注意 PN10 与 PN16 的 d 在 DN300 不同（PN10 d=370，PN16 d=378），DN200/250 分别为 268/320。
 * - 厚度口径：PN 欧洲体系表列法兰厚度 C 已包含 RF 凸台高度 f1（成品总高 = C，外圈光身板厚 = C − f1；
 *   仅 RJ 环连接面另加槽深）。已由 EN 1092-1 Type 01 PL DN50 PN16 标准理论重量 2.47 kg 反算验证（按 17+3 mm 得 2.469 kg）。
 */
import { MeshBuilder, circle, revolvedRingVolumeMm3, type V2 } from "./cad-kit";
import type { DimensionSpec, MetaJson } from "./meta-schema";

export interface FlangeCatalogRow {
  dn: number;
  /** 配管外径 A1（A 系列），mm */
  pipeOD: number;
  /** 法兰外径 D，mm */
  D: number;
  /** 螺栓孔中心圆直径 K，mm */
  K: number;
  /** 螺栓孔直径 L，mm */
  L: number;
  /** 螺栓孔数量 n */
  n: number;
  /** 螺栓规格 Th */
  bolt: string;
  /** 表列法兰总厚度 C（含 RF 凸台高 f1），mm */
  C: number;
  /** RF 突面外径 d，mm */
  d: number;
  /** RF 突面高度 f1，mm */
  f1: number;
  /** 法兰内径 B1（A 系列），mm */
  B1: number;
}

export type FlangePressureId = "pn10" | "pn16" | "pn25";

export interface FlangeFamily {
  id: FlangePressureId;
  standardCode: string;
  flangeType: "PL";
  facing: "RF";
  pressureRating: "PN10" | "PN16" | "PN25";
  pressureMpa: number;
  series: "A";
  tableRef: string;
  rows: FlangeCatalogRow[];
}

function row(
  dn: number,
  pipeOD: number,
  D: number,
  K: number,
  L: number,
  n: number,
  bolt: string,
  C: number,
  d: number,
  B1: number,
): FlangeCatalogRow {
  return { dn, pipeOD, D, K, L, n, bolt, C, d, f1: 2, B1 };
}

/** HG/T 20592-2009 表 8.2.1-3 PN10 PL-RF A 系列（d 取自表 3.2.5-1 PN10 列，f1=2）。 */
export const PL_PN10_ROWS: FlangeCatalogRow[] = [
  row(10, 17.2, 90, 60, 14, 4, "M12", 14, 40, 18),
  row(15, 21.3, 95, 65, 14, 4, "M12", 14, 45, 22.5),
  row(20, 26.9, 105, 75, 14, 4, "M12", 16, 58, 27.5),
  row(25, 33.7, 115, 85, 14, 4, "M12", 16, 68, 34.5),
  row(32, 42.4, 140, 100, 18, 4, "M16", 18, 78, 43.5),
  row(40, 48.3, 150, 110, 18, 4, "M16", 18, 88, 49.5),
  row(50, 60.3, 165, 125, 18, 4, "M16", 19, 102, 61.5),
  row(65, 76.1, 185, 145, 18, 8, "M16", 20, 122, 77.5),
  row(80, 88.9, 200, 160, 18, 8, "M16", 20, 138, 90.5),
  row(100, 114.3, 220, 180, 18, 8, "M16", 22, 158, 116),
  row(125, 139.7, 250, 210, 18, 8, "M16", 22, 188, 143.5),
  row(150, 168.3, 285, 240, 22, 8, "M20", 24, 212, 170.5),
  row(200, 219.1, 340, 295, 22, 8, "M20", 24, 268, 221.5),
  row(250, 273, 395, 350, 22, 12, "M20", 26, 320, 276.5),
  row(300, 323.9, 445, 400, 22, 12, "M20", 26, 370, 328),
];

/** HG/T 20592-2009 表 8.2.1-4 PN16 PL-RF A 系列（d 取自表 3.2.5-1 PN16 列，f1=2）。 */
export const PL_PN16_ROWS: FlangeCatalogRow[] = [
  row(10, 17.2, 90, 60, 14, 4, "M12", 14, 40, 18),
  row(15, 21.3, 95, 65, 14, 4, "M12", 14, 45, 22.5),
  row(20, 26.9, 105, 75, 14, 4, "M12", 16, 58, 27.5),
  row(25, 33.7, 115, 85, 14, 4, "M12", 16, 68, 34.5),
  row(32, 42.4, 140, 100, 18, 4, "M16", 18, 78, 43.5),
  row(40, 48.3, 150, 110, 18, 4, "M16", 18, 88, 49.5),
  row(50, 60.3, 165, 125, 18, 4, "M16", 19, 102, 61.5),
  row(65, 76.1, 185, 145, 18, 8, "M16", 20, 122, 77.5),
  row(80, 88.9, 200, 160, 18, 8, "M16", 20, 138, 90.5),
  row(100, 114.3, 220, 180, 18, 8, "M16", 22, 158, 116),
  row(125, 139.7, 250, 210, 18, 8, "M16", 22, 188, 143.5),
  row(150, 168.3, 285, 240, 22, 8, "M20", 24, 212, 170.5),
  row(200, 219.1, 340, 295, 22, 12, "M20", 26, 268, 221.5),
  row(250, 273, 405, 355, 26, 12, "M24", 29, 320, 276.5),
  row(300, 323.9, 460, 410, 26, 12, "M24", 32, 378, 328),
];

/** HG/T 20592-2009 表 8.2.1-5 PN25 PL-RF A 系列（d 取自表 3.2.5-1 PN25 列，f1=2）。 */
export const PL_PN25_ROWS: FlangeCatalogRow[] = [
  row(10, 17.2, 90, 60, 14, 4, "M12", 14, 40, 18),
  row(15, 21.3, 95, 65, 14, 4, "M12", 14, 45, 22.5),
  row(20, 26.9, 105, 75, 14, 4, "M12", 16, 58, 27.5),
  row(25, 33.7, 115, 85, 14, 4, "M12", 16, 68, 34.5),
  row(32, 42.4, 140, 100, 18, 4, "M16", 18, 78, 43.5),
  row(40, 48.3, 150, 110, 18, 4, "M16", 18, 88, 49.5),
  row(50, 60.3, 165, 125, 18, 4, "M16", 20, 102, 61.5),
  row(65, 76.1, 185, 145, 18, 8, "M16", 22, 122, 77.5),
  row(80, 88.9, 200, 160, 18, 8, "M16", 24, 138, 90.5),
  row(100, 114.3, 235, 190, 22, 8, "M20", 26, 162, 116),
  row(125, 139.7, 270, 220, 26, 8, "M24", 28, 188, 143.5),
  row(150, 168.3, 300, 250, 26, 8, "M24", 30, 218, 170.5),
  row(200, 219.1, 360, 310, 26, 12, "M24", 32, 278, 221.5),
  row(250, 273, 425, 370, 30, 12, "M27", 35, 335, 276.5),
  row(300, 323.9, 485, 430, 30, 16, "M27", 38, 395, 328),
];

export const FLANGE_FAMILIES: Record<FlangePressureId, FlangeFamily> = {
  pn10: {
    id: "pn10",
    standardCode: "HG/T 20592-2009",
    flangeType: "PL",
    facing: "RF",
    pressureRating: "PN10",
    pressureMpa: 1.0,
    series: "A",
    tableRef: "HG/T 20592-2009 表 8.2.1-3（PL PN10）、表 3.2.5-1（RF 密封面 f1=2）",
    rows: PL_PN10_ROWS,
  },
  pn16: {
    id: "pn16",
    standardCode: "HG/T 20592-2009",
    flangeType: "PL",
    facing: "RF",
    pressureRating: "PN16",
    pressureMpa: 1.6,
    series: "A",
    tableRef: "HG/T 20592-2009 表 8.2.1-4（PL PN16）、表 3.2.5-1（RF 密封面 f1=2）",
    rows: PL_PN16_ROWS,
  },
  pn25: {
    id: "pn25",
    standardCode: "HG/T 20592-2009",
    flangeType: "PL",
    facing: "RF",
    pressureRating: "PN25",
    pressureMpa: 2.5,
    series: "A",
    tableRef: "HG/T 20592-2009 表 8.2.1-5（PL PN25）、表 3.2.5-1（RF 密封面 f1=2）",
    rows: PL_PN25_ROWS,
  },
};

export function flangeSlug(family: FlangeFamily, row: FlangeCatalogRow): string {
  return `dn${row.dn}-${family.id}-flange`;
}

/** 外圈光身板厚 = 表列总厚 C − 突面高度 f1（PN 体系 C 已含 f1）。 */
export function flangePlateThickness(row: FlangeCatalogRow): number {
  return row.C - row.f1;
}

/** 几何与工程不变量校验：返回错误列表（空数组表示通过）。 */
export function validateFlangeRow(r: FlangeCatalogRow): string[] {
  const errors: string[] = [];
  const nums: Array<[string, number]> = [
    ["dn", r.dn], ["pipeOD", r.pipeOD], ["D", r.D], ["K", r.K], ["L", r.L],
    ["n", r.n], ["C", r.C], ["d", r.d], ["f1", r.f1], ["B1", r.B1],
  ];
  for (const [name, v] of nums) {
    if (!Number.isFinite(v) || v <= 0) errors.push(`${name} 必须为正有限数（当前 ${v}）`);
  }
  if (errors.length > 0) return errors;
  if (!/^M\d+$/.test(r.bolt)) errors.push(`螺栓规格 bolt 非法：${r.bolt}`);
  if (r.n < 4 || r.n % 4 !== 0) errors.push(`螺栓孔数 n=${r.n} 应为 4 的倍数`);
  if (r.f1 >= r.C) errors.push(`突面高度 f1=${r.f1} 必须小于法兰总厚 C=${r.C}`);
  if (r.B1 <= r.pipeOD) errors.push(`法兰内径 B1=${r.B1} 必须大于配管外径 pipeOD=${r.pipeOD} 以便套入`);
  if (r.d <= r.B1) errors.push(`突面外径 d=${r.d} 必须大于法兰内径 B1=${r.B1}`);
  if ((r.K - r.L) / 2 <= r.d / 2) errors.push(`螺栓孔内缘 (K-L)/2=${(r.K - r.L) / 2} 侵入密封面半径 d/2=${r.d / 2}`);
  if ((r.K - r.L) / 2 <= r.B1 / 2) errors.push(`螺栓孔内缘侵入内孔 B1`);
  if ((r.K + r.L) / 2 >= r.D / 2) errors.push(`螺栓孔外缘 (K+L)/2=${(r.K + r.L) / 2} 超出法兰外圆半径 D/2=${r.D / 2}`);
  if (r.d / 2 <= r.B1 / 2) errors.push(`突面环宽非正`);
  return errors;
}

export interface FlangeBuildResult {
  mesh: MeshBuilder;
  info: { volumeMm3: number; bbox: [number, number, number]; min: [number, number, number]; max: [number, number, number]; polyCount: number };
  theoreticalVolumeMm3: number;
  massKg: number;
}

/** 解析理论体积（mm³）：外圈光身环柱 (C−f1) + 突面环台 f1 − n 个穿透光身板的螺栓孔。 */
export function flangeTheoreticalVolumeMm3(r: FlangeCatalogRow): number {
  const body = ((r.D ** 2 - r.B1 ** 2) * flangePlateThickness(r)) * Math.PI / 4;
  const boss = ((r.d ** 2 - r.B1 ** 2) * r.f1) * Math.PI / 4;
  const holes = r.n * (Math.PI / 4) * r.L ** 2 * flangePlateThickness(r);
  return body + boss - holes;
}

/**
 * 参数化构建 PL-RF 法兰水密网格：总高为 C，盘厚 C−f1，跨中对称布置螺栓孔。
 * 多孔圆多边形化在特定角度组合下可能使跨孔顶点与桥接对角线近乎共线，触发 earcut 退化细长三角形。
 * 圆周顶点的采样起始角不改变物理孔位/孔径，因此按确定性候选相位回退重试，以 inspect() 水密与理论体积双重验收；
 * 首个通过者胜出，保证同一尺寸行每次生成的网格与 SHA-256 完全一致。
 */
export function buildPlFlangeMesh(r: FlangeCatalogRow): FlangeBuildResult {
  const errors = validateFlangeRow(r);
  if (errors.length > 0) throw new Error(`法兰尺寸表校验失败（DN${r.dn}）：${errors.join("；")}`);
  const plateC = flangePlateThickness(r);
  const theoreticalVolumeMm3 = flangeTheoreticalVolumeMm3(r);

  for (let attempt = 0; attempt < 24; attempt++) {
    const localPhaseBase = attempt * 0.0197;
    const bolt2ds: V2[][] = [];
    for (let j = 0; j < r.n; j++) {
      const centerAngle = Math.PI / r.n + (2 * Math.PI * j) / r.n;
      const localPhase = localPhaseBase + j * 0.00037;
      bolt2ds.push(circle((r.K / 2) * Math.cos(centerAngle), (r.K / 2) * Math.sin(centerAngle), r.L / 2, 60, localPhase));
    }
    const mesh = new MeshBuilder();
    mesh.addSteppedRing(r.D / 2, r.B1 / 2, r.d / 2, bolt2ds, plateC, r.C, 360, 360);
    try {
      const inspected = mesh.inspect();
      const relErr = Math.abs(inspected.volumeMm3 - theoreticalVolumeMm3) / theoreticalVolumeMm3;
      if (relErr < 0.002) {
        return {
          mesh,
          info: inspected,
          theoreticalVolumeMm3,
          massKg: (inspected.volumeMm3 / 1000) * 7.85 / 1000, // 20# 碳钢参考密度 7.85 g/cm³
        };
      }
    } catch {
      // 当前采样相位触发退化三角化，继续下一确定性候选相位
    }
  }
  throw new Error(`法兰 DN${r.dn} 在 24 个候选采样相位下均未通过水密与体积自检，请检查几何参数`);
}

/** 生成符合 meta.schema.json 的完整元数据（含结构化 specs 与派生尺寸符号表）。 */
export function buildPlFlangeMeta(
  family: FlangeFamily,
  r: FlangeCatalogRow,
  built: Pick<FlangeBuildResult, "info" | "massKg">,
  stlFile: string,
  sha256: string,
  byteSize: number,
): MetaJson {
  const plateC = flangePlateThickness(r);
  const volCm3 = built.info.volumeMm3 / 1000;
  const dimensions: DimensionSpec[] = [
    { symbol: "DN", label: "公称尺寸", value: `DN${r.dn}`, unit: "" },
    { symbol: "A1", label: "配管外径（A 系列）", value: r.pipeOD, unit: "mm" },
    { symbol: "D", label: "法兰外径", value: r.D, unit: "mm" },
    { symbol: "K", label: "螺栓孔中心圆直径", value: r.K, unit: "mm" },
    { symbol: "L", label: "螺栓孔直径", value: r.L, unit: "mm" },
    { symbol: "n", label: "螺栓孔数量", value: r.n, unit: "个" },
    { symbol: "Th", label: "连接螺栓规格", value: r.bolt, unit: "" },
    { symbol: "C", label: "法兰总厚度（含突面）", value: r.C, unit: "mm" },
    { symbol: "C_body", label: "外圈光身板厚（C−f1）", value: plateC, unit: "mm" },
    { symbol: "d", label: "RF 突面外径", value: r.d, unit: "mm" },
    { symbol: "f1", label: "RF 突面高度", value: r.f1, unit: "mm" },
    { symbol: "B1", label: "法兰内径（A 系列）", value: r.B1, unit: "mm" },
  ];

  return {
    schema_version: 1,
    title: `DN${r.dn} ${family.pressureRating} 板式平焊法兰 PL-RF（HG/T 20592 A 系列）3D 模型`,
    summary:
      `按 HG/T 20592-2009 ${family.pressureRating} 板式平焊（PL）突面（RF）法兰 A 系列尺寸精确建模：法兰外径 D=${r.D} mm，` +
      `螺栓孔中心圆 K=${r.K} mm，${r.n}-φ${r.L} mm 螺栓通孔（配 ${r.bolt}，跨中对称布置），表列法兰总厚 C=${r.C} mm` +
      `（PN 体系表列 C 已含 RF 凸台高 f1=${r.f1} mm，外圈光身板厚 ${plateC} mm），RF 突面密封面外径 d=${r.d} mm，` +
      `法兰内径 B1=${r.B1} mm（配 φ${r.pipeOD} mm A 系列钢管）。` +
      `成品总高 ${r.C} mm，网格体积 ${volCm3.toFixed(2)} cm³，按 20# 钢密度 7.85 g/cm³ 计参考净重约 ${built.massKg.toFixed(2)} kg` +
      `（未扣坡口与倒角，密封水线以平面简化）。解析网格逐边配对水密，适用于装配校核、空间占位与管道 CAD 设计参考。`,
    kind: "3d",
    specs: {
      standard_code: family.standardCode,
      part_type: "板式平焊法兰 PL-RF",
      series: "A 系列",
      nominal_size: `DN${r.dn}`,
      pressure_rating: family.pressureRating,
      material: "20# 钢（参考）",
      dimensions,
      notes:
        `厚度口径：表列法兰总厚 C=${r.C} mm 已含 RF 凸台高度 f1=${r.f1} mm，外圈光身板厚为 C−f1=${plateC} mm，成品总高即 ${r.C} mm。` +
        `本模型为 A 系列（配英制管外径 φ${r.pipeOD} mm），与 B 系列（公制管内径）法兰内径不同不可混用；` +
        `法兰型式 PL 板式平焊、密封面 RF 突面，螺栓孔跨中对称；未建焊接坡口（50°）与内外圆机加工倒角。`,
    },
    source: {
      statement: `自产参数化解析建模，几何尺寸取自 ${family.tableRef}（DN${r.dn} A 系列：D=${r.D}, K=${r.K}, L=${r.L}, n=${r.n}, C=${r.C}, d=${r.d}, f1=${r.f1}, B1=${r.B1}）`,
      origin: "self",
      author: "UISUM",
    },
    license: {
      statement: "CC0-1.0 公有领域奉献（几何尺寸源自行业标准公开参数）",
      spdx: "CC0-1.0",
      attribution_required: false,
    },
    formats: [
      {
        format: "stl",
        file: stlFile,
        software: "UISUM Parametric CAD (TypeScript + earcut)",
        software_version: "1.0.0",
        sha256,
        byte_size: byteSize,
      },
    ],
    units: "mm",
    geometry: { poly_count: built.info.polyCount, bbox: built.info.bbox, is_watertight: true, is_printable: true },
    classification: {
      categories: ["mechanical/flanges"],
      tags: ["法兰", "平板法兰", "平焊法兰", "板式平焊法兰", `DN${r.dn}`, family.pressureRating, "PL-RF", "HG/T20592", "管件", "A系列"],
    },
    previews: {
      turntable: [1, 2, 3, 4].map((slot) => ({ file: `previews/turntable_${slot}.webp`, width: 400, height: 400, bytes: 1024 })),
    },
  };
}

/* ===================== GB/T 6170-2015 1 型六角螺母目录 ===================== */

export interface NutCatalogRow {
  /** 公称螺纹直径 d（M 后的数字），mm */
  size: number;
  /** 粗牙螺距 P，mm */
  pitch: number;
  /** 公称对边宽度 s（最大=公称），mm */
  s: number;
  /** 螺母最大厚度 m，mm */
  m: number;
  /** 最小对角宽度 e_min，mm */
  eMin: number;
}

export interface NutFamily {
  id: "nut-6170";
  standardCode: "GB/T 6170-2015";
  tableRef: string;
  rows: NutCatalogRow[];
}

/**
 * GB/T 6170-2015 优选公称规格尺寸（2015 版窄对边系列，与 ISO 4032 一致）：
 * M5–M20 为 A 级、M24 为 B 级；M14（s=21）为非优选尺寸，本目录暂不收录。
 * 核准源：易紧通 GB/T 6170-2015 数据表、华人螺丝网 GB/T 6170-2015 表与标准修订征求意见稿表 1/2 交叉一致。
 */
export const NUT_GB6170_ROWS: NutCatalogRow[] = [
  { size: 5, pitch: 0.8, s: 8, m: 4.7, eMin: 8.79 },
  { size: 6, pitch: 1, s: 10, m: 5.2, eMin: 11.05 },
  { size: 8, pitch: 1.25, s: 13, m: 6.8, eMin: 14.38 },
  { size: 10, pitch: 1.5, s: 16, m: 8.4, eMin: 17.77 },
  { size: 12, pitch: 1.75, s: 18, m: 10.8, eMin: 20.03 },
  { size: 16, pitch: 2, s: 24, m: 14.8, eMin: 26.75 },
  { size: 20, pitch: 2.5, s: 30, m: 18, eMin: 32.95 },
  { size: 24, pitch: 3, s: 36, m: 21.5, eMin: 39.55 },
];

export const NUT_FAMILY_6170: NutFamily = {
  id: "nut-6170",
  standardCode: "GB/T 6170-2015",
  tableRef: "GB/T 6170-2015 1 型六角螺母尺寸表（优选公称规格粗牙系列）",
  rows: NUT_GB6170_ROWS,
};

export function nutSlug(r: NutCatalogRow): string {
  return `gb6170-m${r.size}-hex-nut`;
}

/** 内螺纹简化底孔小径 D1 = d − 1.082532·P（沿用既有模型口径，三位小数取整）。 */
export function nutMinorDiameter(r: NutCatalogRow): number {
  return Number((r.size - 1.082532 * r.pitch).toFixed(3));
}

export function validateNutRow(r: NutCatalogRow): string[] {
  const errors: string[] = [];
  for (const [k, v] of [["size", r.size], ["pitch", r.pitch], ["s", r.s], ["m", r.m], ["eMin", r.eMin]] as const) {
    if (!Number.isFinite(v) || v <= 0) errors.push(`${k} 必须为正有限数（当前 ${v}）`);
  }
  if (errors.length > 0) return errors;
  const d1 = nutMinorDiameter(r);
  if (r.s <= r.size) errors.push(`对边 s=${r.s} 必须大于公称螺纹直径 d=${r.size}`);
  if (d1 <= 0 || d1 >= r.s) errors.push(`底孔小径 D1=${d1} 必须大于 0 且小于对边 s=${r.s}`);
  if ((r.s - d1) / 2 < 1.5) errors.push(`螺母螺纹壁厚 (s-D1)/2=${((r.s - d1) / 2).toFixed(2)} mm 过薄`);
  if (r.eMin < r.s) errors.push(`对角宽 e_min=${r.eMin} 不得小于对边 s=${r.s}`);
  return errors;
}

export interface NutBuildResult {
  mesh: MeshBuilder;
  info: { volumeMm3: number; bbox: [number, number, number]; min: [number, number, number]; max: [number, number, number]; polyCount: number };
  theoreticalVolumeMm3: number;
  massG: number;
}

export function buildHexNutMesh(r: NutCatalogRow): NutBuildResult {
  const errors = validateNutRow(r);
  if (errors.length > 0) throw new Error(`螺母尺寸表校验失败（M${r.size}）：${errors.join("；")}`);
  const d1 = nutMinorDiameter(r);
  const rHex = r.s / Math.sqrt(3);
  const hex2d: V2[] = [];
  for (let k = 0; k < 6; k++) {
    const a = Math.PI / 6 + (Math.PI / 3) * k;
    hex2d.push([rHex * Math.cos(a), rHex * Math.sin(a)]);
  }
  const mesh = new MeshBuilder();
  mesh.addPrism(hex2d, [circle(0, 0, d1 / 2, 120)], 0, r.m);
  const info = mesh.inspect();
  const theoreticalVolumeMm3 = ((Math.sqrt(3) / 2) * r.s ** 2 - (Math.PI * d1 ** 2) / 4) * r.m;
  return { mesh, info, theoreticalVolumeMm3, massG: (info.volumeMm3 / 1000) * 7.85 };
}

export function buildHexNutMeta(
  r: NutCatalogRow,
  built: Pick<NutBuildResult, "info" | "massG">,
  stlFile: string,
  sha256: string,
  byteSize: number,
): MetaJson {
  const d1 = nutMinorDiameter(r);
  const volCm3 = built.info.volumeMm3 / 1000;
  const dimensions: DimensionSpec[] = [
    { symbol: "D", label: "公称螺纹规格", value: `M${r.size}`, unit: "" },
    { symbol: "P", label: "粗牙螺距", value: r.pitch, unit: "mm" },
    { symbol: "s", label: "公称对边宽度", value: r.s, unit: "mm" },
    { symbol: "m", label: "螺母最大厚度", value: r.m, unit: "mm" },
    { symbol: "e_min", label: "最小对角宽度", value: r.eMin, unit: "mm" },
    { symbol: "D1", label: "底孔小径（建模简化）", value: d1, unit: "mm" },
  ];
  return {
    schema_version: 1,
    title: `M${r.size} 1型六角螺母（GB/T 6170）3D 模型`,
    summary:
      `按 GB/T 6170-2015 1 型六角螺母公称尺寸建模：螺纹规格 M${r.size}（粗牙螺距 P=${r.pitch} mm），对边宽度 s=${r.s} mm，` +
      `螺母厚度 m=${r.m} mm（最大尺寸），最小对角宽度 e_min=${r.eMin} mm。内螺纹按底孔小径 φ${d1} mm 光孔简化建模（未建螺旋牙型与 30° 外倒角）。` +
      `六方棱柱解析网格封闭水密，体积 ${volCm3.toFixed(2)} cm³，钢质（7.85 g/cm³）参考重量约 ${built.massG.toFixed(1)} g。适用于装配占位、紧固件搭配与 3D 打印螺母样件参考。`,
    kind: "3d",
    specs: {
      standard_code: NUT_FAMILY_6170.standardCode,
      part_type: "六角螺母 1 型",
      series: "粗牙优选系列",
      nominal_size: `M${r.size}`,
      material: "8 级钢（参考）",
      dimensions,
      notes:
        `尺寸取自 GB/T 6170-2015 优选公称规格（注意本版为 M10 s=16、M12 s=18 窄对边系列，与 GB/T 6170-2000 旧版 M10 s=17、M12 s=19 不同，请勿混用）。` +
        `内螺纹按小径 D1=d−1.08253·P 以 φ${d1} mm 光孔简化建模，六棱柱未建端面 30° 倒角与扳拧圆角。`,
    },
    source: {
      statement: `自产参数化解析建模，对边 s=${r.s}、厚度 m=${r.m}、对角 e_min=${r.eMin} 取自 ${NUT_FAMILY_6170.tableRef}（M${r.size}，P=${r.pitch}），内螺纹为小径光孔简化`,
      origin: "self",
      author: "UISUM",
    },
    license: {
      statement: "CC0-1.0 公有领域奉献（几何尺寸源自国家标准公开参数）",
      spdx: "CC0-1.0",
      attribution_required: false,
    },
    formats: [
      {
        format: "stl",
        file: stlFile,
        software: "UISUM Parametric CAD (TypeScript + earcut)",
        software_version: "1.0.0",
        sha256,
        byte_size: byteSize,
      },
    ],
    units: "mm",
    geometry: { poly_count: built.info.polyCount, bbox: built.info.bbox, is_watertight: true, is_printable: true },
    classification: {
      categories: ["mechanical/fasteners"],
      tags: ["螺母", "六角螺母", "GB/T6170", `M${r.size}`, "紧固件", "1型六角螺母", "粗牙螺母", "stl"],
    },
    previews: {
      turntable: [1, 2, 3, 4].map((slot) => ({ file: `previews/turntable_${slot}.webp`, width: 400, height: 400, bytes: 1024 })),
    },
  };
}

/* ===================== GB/T 276-2013 深沟球轴承（02 系列）目录 ===================== */

export interface BearingCatalogRow {
  /** 轴承型号代号，如 "6204" */
  code: string;
  /** 内径 d，mm */
  d: number;
  /** 外径 D，mm */
  D: number;
  /** 宽度 B，mm */
  B: number;
  /** 最小倒角尺寸 r_smin，mm */
  rMin: number;
}

export interface BearingFamily {
  id: "bearing-276";
  standardCode: "GB/T 276-2013";
  tableRef: string;
  rows: BearingCatalogRow[];
}

/**
 * GB/T 276-2013 深沟球轴承 02 系列（连续优选型号 6201–6210）。
 * 核准源：全国滚动轴承标准化技术委员会（sactc98.com）公开的 GB/T 276-2013 标准原文尺寸表（d/D/B/r_smin 列）。
 */
export const BEARING_GB276_ROWS: BearingCatalogRow[] = [
  { code: "6201", d: 12, D: 32, B: 10, rMin: 0.6 },
  { code: "6202", d: 15, D: 35, B: 11, rMin: 0.6 },
  { code: "6203", d: 17, D: 40, B: 12, rMin: 0.6 },
  { code: "6204", d: 20, D: 47, B: 14, rMin: 1.0 },
  { code: "6205", d: 25, D: 52, B: 15, rMin: 1.0 },
  { code: "6206", d: 30, D: 62, B: 16, rMin: 1.0 },
  { code: "6207", d: 35, D: 72, B: 17, rMin: 1.1 },
  { code: "6208", d: 40, D: 80, B: 18, rMin: 1.1 },
  { code: "6209", d: 45, D: 85, B: 19, rMin: 1.1 },
  { code: "6210", d: 50, D: 90, B: 20, rMin: 1.1 },
];

export const BEARING_FAMILY_276: BearingFamily = {
  id: "bearing-276",
  standardCode: "GB/T 276-2013",
  tableRef: "GB/T 276-2013 深沟球轴承外形尺寸表（02 系列 d/D/B/r_smin）",
  rows: BEARING_GB276_ROWS,
};

export function bearingSlug(r: BearingCatalogRow): string {
  return `gb276-${r.code}-deep-groove-bearing`;
}

/** 深沟球轴承简化截面派生尺寸（仅由公称 d/D/B/r_smin 确定性推导，钢球/保持架未建）。 */
export function bearingRingDims(r: BearingCatalogRow): { rBore: number; rOuter: number; rIrSh: number; rOrSh: number; chamfer: number; grooveW: number } {
  const span = (r.D - r.d) / 2;
  return {
    rBore: r.d / 2,
    rOuter: r.D / 2,
    rIrSh: r.d / 2 + 0.28 * span,
    rOrSh: r.D / 2 - 0.28 * span,
    chamfer: Math.min(r.rMin, 0.25 * r.B, 0.06 * span),
    grooveW: 0.36 * r.B,
  };
}

export function validateBearingRow(r: BearingCatalogRow): string[] {
  const errors: string[] = [];
  for (const [k, v] of [["d", r.d], ["D", r.D], ["B", r.B], ["rMin", r.rMin]] as const) {
    if (!Number.isFinite(v) || v <= 0) errors.push(`${k} 必须为正有限数（当前 ${v}）`);
  }
  if (errors.length > 0) return errors;
  if (!/^\d{4}$/.test(r.code)) errors.push(`轴承型号 code 须为 4 位数字代号：${r.code}`);
  if (r.D <= r.d) errors.push(`外径 D=${r.D} 必须大于内径 d=${r.d}`);
  const g = bearingRingDims(r);
  const gd = 0.06 * ((r.D - r.d) / 2);
  if (g.rOrSh - g.rIrSh <= 1) errors.push("内外圈肩部间隙过小，无法保证多壳体独立分离");
  if (g.chamfer <= 0 || g.chamfer >= r.B * 0.3 || g.chamfer >= 0.2 * (r.D - r.d) / 2) errors.push("倒角尺寸超出肩宽/宽度允许范围");
  if (g.grooveW / 2 + g.chamfer >= r.B / 2) errors.push("滚道槽宽与倒角重叠");
  if (g.rIrSh - gd <= g.rBore + 1 || g.rOrSh + gd >= g.rOuter - 1) errors.push("滚道槽过深导致套圈壁厚不足");
  return errors;
}

export interface BearingBuildResult {
  mesh: MeshBuilder;
  info: { volumeMm3: number; bbox: [number, number, number]; min: [number, number, number]; max: [number, number, number]; polyCount: number };
  theoreticalVolumeMm3: number;
  massKg: number;
  profiles: { inner: V2[]; outer: V2[] };
}

/** 内圈与外圈两个不相交回转截面壳体：外圈带内滚道槽、内圈带外滚道槽与四角倒角。 */
export function bearingProfiles(r: BearingCatalogRow): { inner: V2[]; outer: V2[] } {
  const g = bearingRingDims(r);
  const gd = 0.06 * ((r.D - r.d) / 2);
  const c = g.chamfer, gw = g.grooveW, B = r.B, zc = B / 2;
  const rIg = g.rIrSh - gd, rOg = g.rOrSh + gd;
  const inner: V2[] = [
    [g.rBore + c, 0],
    [g.rIrSh - c, 0],
    [g.rIrSh, c],
    [g.rIrSh, zc - gw / 2],
    [rIg, zc - gw / 2],
    [rIg, zc + gw / 2],
    [g.rIrSh, zc + gw / 2],
    [g.rIrSh, B - c],
    [g.rIrSh - c, B],
    [g.rBore + c, B],
    [g.rBore, B - c],
    [g.rBore, c],
  ];
  const outer: V2[] = [
    [g.rOrSh + c, 0],
    [g.rOuter - c, 0],
    [g.rOuter, c],
    [g.rOuter, B - c],
    [g.rOuter - c, B],
    [g.rOrSh + c, B],
    [g.rOrSh, B - c],
    [g.rOrSh, zc + gw / 2],
    [rOg, zc + gw / 2],
    [rOg, zc - gw / 2],
    [g.rOrSh, zc - gw / 2],
    [g.rOrSh, c],
  ];
  return { inner, outer };
}

export function buildDeepGrooveBearingMesh(r: BearingCatalogRow): BearingBuildResult {
  const errors = validateBearingRow(r);
  if (errors.length > 0) throw new Error(`轴承尺寸表校验失败（${r.code}）：${errors.join("；")}`);
  const profiles = bearingProfiles(r);
  const mesh = new MeshBuilder();
  mesh.addRevolvedRing(profiles.inner, 144);
  mesh.addRevolvedRing(profiles.outer, 144);
  const info = mesh.inspect();
  const theoreticalVolumeMm3 = revolvedRingVolumeMm3(profiles.inner) + revolvedRingVolumeMm3(profiles.outer);
  const relErr = Math.abs(info.volumeMm3 - theoreticalVolumeMm3) / theoreticalVolumeMm3;
  if (relErr >= 0.002) {
    throw new Error(`轴承 ${r.code} 网格体积与截面理论积分偏差 ${(relErr * 100).toFixed(3)}% 超限`);
  }
  return { mesh, info, theoreticalVolumeMm3, massKg: (info.volumeMm3 / 1000) * 7.85 / 1000, profiles };
}

export function buildDeepGrooveBearingMeta(
  r: BearingCatalogRow,
  built: Pick<BearingBuildResult, "info" | "massKg">,
  stlFile: string,
  sha256: string,
  byteSize: number,
): MetaJson {
  const dims = bearingRingDims(r);
  const pitchDia = (r.d + r.D) / 2;
  const volCm3 = built.info.volumeMm3 / 1000;
  const dimensions: DimensionSpec[] = [
    { symbol: "d", label: "轴承内径", value: r.d, unit: "mm" },
    { symbol: "D", label: "轴承外径", value: r.D, unit: "mm" },
    { symbol: "B", label: "轴承宽度", value: r.B, unit: "mm" },
    { symbol: "r_smin", label: "最小倒角尺寸 r_smin", value: r.rMin, unit: "mm" },
    { symbol: "D_pw", label: "轴承节圆直径（(d+D)/2）", value: pitchDia, unit: "mm" },
  ];
  return {
    schema_version: 1,
    title: `${r.code} 深沟球轴承（GB/T 276 02 系列 ${r.d}×${r.D}×${r.B}）3D 模型`,
    summary:
      `按 GB/T 276-2013 02 系列深沟球轴承 ${r.code} 公称外形尺寸建模：内径 d=${r.d} mm、外径 D=${r.D} mm、宽度 B=${r.B} mm，` +
      `最小倒角尺寸 r_smin=${r.rMin} mm（角部以倒角腿 ${dims.chamfer.toFixed(2)} mm 简化表示），节圆直径约 ${pitchDia} mm。` +
      `模型由内圈与外圈两个独立分离的回转截面壳体组成（内肩径 ${(2 * dims.rIrSh).toFixed(2)} mm、外肩径 ${(2 * dims.rOrSh).toFixed(2)} mm，含滚道台阶简化），` +
      `未建钢球、保持架与真实滚道曲率，两个套圈网格各自封闭水密、互不相交。` +
      `环圈净体积 ${volCm3.toFixed(2)} cm³，对应钢环质量约 ${built.massKg.toFixed(3)} kg（注意非整轴承含球重量）。` +
      `适用于轴系装配空间占位、安装包络校核与轴承座干涉检查。`,
    kind: "3d",
    specs: {
      standard_code: BEARING_FAMILY_276.standardCode,
      part_type: "深沟球轴承",
      series: "02 系列",
      nominal_size: r.code,
      material: "轴承钢 GCr15（参考）",
      dimensions,
      notes:
        `公称 d×D×B 与 r_smin 取自 GB/T 276-2013 标准原文尺寸表；内肩外径 ${(2 * dims.rIrSh).toFixed(2)} mm、外圈内肩径 ${(2 * dims.rOrSh).toFixed(2)} mm 为按公称尺寸比例推导的建模简化值，` +
        `非标准强制列项。模型省略钢球与保持架，套圈角部以直角倒角近似 r_smin 圆角，因此环圈净重不可直接当作整轴承目录重量使用。`,
    },
    source: {
      statement: `自产参数化解析建模，内径 d=${r.d}、外径 D=${r.D}、宽度 B=${r.B}、r_smin=${r.rMin} 取自 ${BEARING_FAMILY_276.tableRef}（型号 ${r.code}）`,
      origin: "self",
      author: "UISUM",
    },
    license: {
      statement: "CC0-1.0 公有领域奉献（几何尺寸源自国家标准公开参数）",
      spdx: "CC0-1.0",
      attribution_required: false,
    },
    formats: [
      {
        format: "stl",
        file: stlFile,
        software: "UISUM Parametric CAD (TypeScript + earcut)",
        software_version: "1.0.0",
        sha256,
        byte_size: byteSize,
      },
    ],
    units: "mm",
    geometry: { poly_count: built.info.polyCount, bbox: built.info.bbox, is_watertight: true, is_printable: true },
    classification: {
      categories: ["mechanical/bearings"],
      tags: ["轴承", "深沟球轴承", "滚动轴承", r.code, "GB/T276", "机械零件", "传动件", "stl"],
    },
    previews: {
      turntable: [1, 2, 3, 4].map((slot) => ({ file: `previews/turntable_${slot}.webp`, width: 400, height: 400, bytes: 1024 })),
    },
  };
}

/* ===================== GB/T 12459-2017 90° 长半径对焊弯头（Ⅰ系列）目录 ===================== */

export interface ElbowCatalogRow {
  dn: number;
  /** Ⅰ系列坡口外径 D，mm（GB/T 12459-2017 表 2 固定值） */
  OD: number;
  /** 90° 中心至端面距离 A（弯曲半径 R），mm（GB/T 12459-2017 表 2 固定值） */
  A: number;
  /** 建模壁厚 t，mm（标准表 2 不固定壁厚，工程订货按 Sch 等级选定，此处为显式建模设定值） */
  t: number;
}

export interface ElbowFamily {
  id: "elbow-12459";
  standardCode: "GB/T 12459-2017";
  tableRef: string;
  rows: ElbowCatalogRow[];
}

/**
 * GB/T 12459-2017 90° 长半径对焊弯头 Ⅰ系列（美标管外径系列，12 个整数公制 DN 档，不含 NPS 3.5/DN90 特殊档）。
 * D 与 A 核准源：国家标准全文公开系统 openstd.samr.gov.cn GB/T 12459-2017 表 2，多源交叉核对一致。
 * 注意 DN65 Ⅰ系列外径为 73.0 mm（不同于 HG 法兰 A 系列 76.1 mm），既有模型曾误用 76.1 已在 R2-C 修正。
 * 壁厚 t 非 GB/T 12459 表 2 固定值：沿用既有 4 档建模 t（DN50/65/80=3.2、DN100=3.6）保持原几何连续，其余档按管径匹配显式设定。
 */
export const ELBOW_GB12459_ROWS: ElbowCatalogRow[] = [
  { dn: 15, OD: 21.3, A: 38, t: 2.8 },
  { dn: 20, OD: 26.9, A: 38, t: 2.8 },
  { dn: 25, OD: 33.7, A: 38, t: 2.8 },
  { dn: 32, OD: 42.4, A: 48, t: 3.2 },
  { dn: 40, OD: 48.3, A: 57, t: 3.2 },
  { dn: 50, OD: 60.3, A: 76, t: 3.2 },
  { dn: 65, OD: 73.0, A: 95, t: 3.2 },
  { dn: 80, OD: 88.9, A: 114, t: 3.2 },
  { dn: 100, OD: 114.3, A: 152, t: 3.6 },
  { dn: 125, OD: 141.3, A: 190, t: 4.0 },
  { dn: 150, OD: 168.3, A: 229, t: 4.0 },
  { dn: 200, OD: 219.1, A: 305, t: 4.5 },
];

export const ELBOW_FAMILY_12459: ElbowFamily = {
  id: "elbow-12459",
  standardCode: "GB/T 12459-2017",
  tableRef: "GB/T 12459-2017 表 2 长半径弯头尺寸（Ⅰ系列外径 D 与 90° 中心至端面 A）",
  rows: ELBOW_GB12459_ROWS,
};

export function elbowSlug(r: ElbowCatalogRow): string {
  return `dn${r.dn}-lr90-elbow`;
}

export function elbowInnerDiameter(r: ElbowCatalogRow): number {
  return Number((r.OD - 2 * r.t).toFixed(2));
}

export function validateElbowRow(r: ElbowCatalogRow): string[] {
  const errors: string[] = [];
  for (const [k, v] of [["dn", r.dn], ["OD", r.OD], ["A", r.A], ["t", r.t]] as const) {
    if (!Number.isFinite(v) || v <= 0) errors.push(`${k} 必须为正有限数（当前 ${v}）`);
  }
  if (errors.length > 0) return errors;
  if (r.t >= r.OD / 4) errors.push(`建模壁厚 t=${r.t} 过厚（须小于外径的 1/4=${(r.OD / 4).toFixed(2)}）`);
  if (r.A <= r.OD / 2) errors.push(`弯曲半径 A=${r.A} 必须大于端面外半径 OD/2=${(r.OD / 2).toFixed(2)} 以保证弯管内侧不越心`);
  return errors;
}

export interface ElbowBuildResult {
  mesh: MeshBuilder;
  info: { volumeMm3: number; bbox: [number, number, number]; min: [number, number, number]; max: [number, number, number]; polyCount: number };
  theoreticalVolumeMm3: number;
  massKg: number;
}

export function buildElbowMesh(r: ElbowCatalogRow): ElbowBuildResult {
  const errors = validateElbowRow(r);
  if (errors.length > 0) throw new Error(`弯头尺寸表校验失败（DN${r.dn}）：${errors.join("；")}`);
  const ID = elbowInnerDiameter(r);
  const mesh = new MeshBuilder();
  mesh.addElbow(r.A, r.OD, ID, 48, 72);
  const info = mesh.inspect();
  // 90° 弯管连续圆环体理论体积：1/4 × 2πR × π/4 (OD²−ID²) = π²·R·(OD²−ID²)/8
  const theoreticalVolumeMm3 = (Math.PI ** 2 * r.A * (r.OD ** 2 - ID ** 2)) / 8;
  const relErr = Math.abs(info.volumeMm3 - theoreticalVolumeMm3) / theoreticalVolumeMm3;
  if (relErr >= 0.01) throw new Error(`弯头 DN${r.dn} 网格体积与弯管理论体积偏差 ${(relErr * 100).toFixed(2)}% 超限`);
  return { mesh, info, theoreticalVolumeMm3, massKg: (info.volumeMm3 / 1000) * 7.85 / 1000 };
}

export function buildElbowMeta(
  r: ElbowCatalogRow,
  built: Pick<ElbowBuildResult, "info" | "massKg">,
  stlFile: string,
  sha256: string,
  byteSize: number,
): MetaJson {
  const ID = elbowInnerDiameter(r);
  const volCm3 = built.info.volumeMm3 / 1000;
  const dimensions: DimensionSpec[] = [
    { symbol: "DN", label: "公称尺寸", value: `DN${r.dn}`, unit: "" },
    { symbol: "D", label: "坡口外径（Ⅰ系列）", value: r.OD, unit: "mm" },
    { symbol: "A", label: "中心至端面距离（90°）", value: r.A, unit: "mm" },
    { symbol: "t", label: "建模壁厚（非标准定值）", value: r.t, unit: "mm" },
    { symbol: "ID", label: "管内径（OD−2t）", value: ID, unit: "mm" },
  ];
  return {
    schema_version: 1,
    title: `DN${r.dn} 90° 长半径对焊弯头（GB/T 12459 Ⅰ系列）3D 模型`,
    summary:
      `按 GB/T 12459-2017 Ⅰ系列（美标管外径）90° 长半径（LR）对焊弯头建模：端面坡口外径 D=${r.OD} mm，` +
      `中心至端面距离 A=${r.A} mm（弯曲半径 R=${r.A} mm，均为标准表 2 规定值），本模型壁厚 t=${r.t} mm（内径 φ${ID} mm）。` +
      `壁厚 t 为建模设定值——GB/T 12459 表 2 不固定壁厚，工程订货壁厚应按 Sch 等级（如 Sch20/Sch40/Sch80）另行选定。` +
      `弯管由 48 段圆弧扫掠生成，内外壁与两端环面逐边配对水密（未建焊接坡口与椭圆度偏差），体积 ${volCm3.toFixed(2)} cm³，20# 钢参考质量约 ${built.massKg.toFixed(2)} kg。`,
    kind: "3d",
    specs: {
      standard_code: ELBOW_FAMILY_12459.standardCode,
      part_type: "对焊弯头 90° LR",
      series: "Ⅰ系列",
      nominal_size: `DN${r.dn}`,
      material: "20# 钢（参考）",
      dimensions,
      notes:
        `外径 D=${r.OD} mm 与中心至端面 A=${r.A} mm 取自 GB/T 12459-2017 表 2（Ⅰ系列）。注意 DN65 Ⅰ系列外径为 73.0 mm，` +
        `与 HG/T 20592 A 系列钢管外径 76.1 mm（对应 DN65 B 系列管外径 76 mm）体系不同不可混用；` +
        `壁厚 t=${r.t} mm 为显式建模参数而非标准定值，故不设压力等级字段，耐压能力须按实际选用的 Sch 壁厚与材质核算。`,
    },
    source: {
      statement: `自产参数化解析建模，外径 D=${r.OD} 与中心至端面 A=${r.A} 取自 ${ELBOW_FAMILY_12459.tableRef}（DN${r.dn} Ⅰ系列），壁厚 t=${r.t} 为建模设定值`,
      origin: "self",
      author: "UISUM",
    },
    license: {
      statement: "CC0-1.0 公有领域奉献（几何尺寸源自国家标准公开参数）",
      spdx: "CC0-1.0",
      attribution_required: false,
    },
    formats: [
      {
        format: "stl",
        file: stlFile,
        software: "UISUM Parametric CAD (TypeScript + earcut)",
        software_version: "1.0.0",
        sha256,
        byte_size: byteSize,
      },
    ],
    units: "mm",
    geometry: { poly_count: built.info.polyCount, bbox: built.info.bbox, is_watertight: true, is_printable: true },
    classification: {
      categories: ["mechanical/fittings"],
      tags: ["弯头", "90度弯头", "长半径弯头", `DN${r.dn}`, "GB/T12459", "对焊管件", "管件", "stl"],
    },
    previews: {
      turntable: [1, 2, 3, 4].map((slot) => ({ file: `previews/turntable_${slot}.webp`, width: 400, height: 400, bytes: 1024 })),
    },
  };
}

/* ===================== HG/T 20606-2009 RF 非金属平垫片目录 ===================== */

export interface GasketCatalogRow {
  dn: number;
  /** 垫片内径 D1（标准最大内径），mm */
  D1: number;
  /** 垫片外径 D2，mm（HG/T 20606 RF 列与法兰螺栓孔内切圆 K−L 一致） */
  D2: number;
  /** 建模选用厚度 T，mm（HG/T 20606 推荐厚度 1.5 或 3 mm，本目录统一取推荐值 3.0） */
  T: number;
}

export interface GasketFamily {
  id: "gasket-pn10" | "gasket-pn16" | "gasket-pn25";
  standardCode: "HG/T 20606-2009";
  flangeFacing: "RF";
  pressureRating: "PN10" | "PN16" | "PN25";
  tableRef: string;
  rows: GasketCatalogRow[];
}

/** [dn, D1, D2_PN10, D2_PN16, D2_PN25]，数据经 4 个独立工业供应链公开表交叉核对。 */
const GASKET_RAW: ReadonlyArray<readonly [number, number, number, number, number]> = [
  [10, 18, 46, 46, 46],
  [15, 22, 51, 51, 51],
  [20, 27, 61, 61, 61],
  [25, 34, 71, 71, 71],
  [32, 43, 82, 82, 82],
  [40, 49, 92, 92, 92],
  [50, 61, 107, 107, 107],
  [65, 77, 127, 127, 127],
  [80, 89, 142, 142, 142],
  [100, 115, 162, 162, 168],
  [125, 141, 192, 192, 194],
  [150, 169, 218, 218, 224],
  [200, 220, 273, 273, 284],
  [250, 273, 328, 329, 340],
  [300, 324, 378, 384, 400],
];

const GASKET_TABLE_REF =
  "HG/T 20606-2009 突面（RF）法兰用 RF/RF-E 型非金属平垫片尺寸表（PN 列外径 D2 与内径 D1，推荐厚度 3.0 mm）";

function gasketRows(col: 2 | 3 | 4): GasketCatalogRow[] {
  return GASKET_RAW.map((r) => ({ dn: r[0], D1: r[1], D2: r[col], T: 3.0 }));
}

export const GASKET_FAMILIES: GasketFamily[] = [
  { id: "gasket-pn10", standardCode: "HG/T 20606-2009", flangeFacing: "RF", pressureRating: "PN10", tableRef: GASKET_TABLE_REF, rows: gasketRows(2) },
  { id: "gasket-pn16", standardCode: "HG/T 20606-2009", flangeFacing: "RF", pressureRating: "PN16", tableRef: GASKET_TABLE_REF, rows: gasketRows(3) },
  { id: "gasket-pn25", standardCode: "HG/T 20606-2009", flangeFacing: "RF", pressureRating: "PN25", tableRef: GASKET_TABLE_REF, rows: gasketRows(4) },
];

export function gasketSlug(family: GasketFamily, r: GasketCatalogRow): string {
  return `dn${r.dn}-${family.pressureRating.toLowerCase()}-gasket`;
}

export function validateGasketRow(family: GasketFamily, r: GasketCatalogRow): string[] {
  const errors: string[] = [];
  for (const [k, v] of [["dn", r.dn], ["D1", r.D1], ["D2", r.D2], ["T", r.T]] as const) {
    if (!Number.isFinite(v) || v <= 0) errors.push(`${k} 必须为正有限数（当前 ${v}）`);
  }
  if (errors.length > 0) return errors;
  if (r.D2 - r.D1 < 10) errors.push(`垫片环宽过窄（D2−D1=${r.D2 - r.D1} mm）`);
  if (r.T > 5) errors.push(`垫片厚度 T=${r.T} mm 超出常规非金属平垫片范围`);
  // 与已核准的 HG/T 20592 法兰目录交叉绑定：外径须等于螺栓孔内切圆 K−L，内径须小于 RF 密封面外径
  const flangeFamily = Object.values(FLANGE_FAMILIES).find((f) => f.pressureRating === family.pressureRating);
  const fr = flangeFamily?.rows.find((f) => f.dn === r.dn);
  if (!fr) {
    errors.push(`未找到配套法兰压力等级 ${family.pressureRating} DN${r.dn}`);
  } else {
    if (r.D2 !== fr.K - fr.L) errors.push(`垫片外径 D2=${r.D2} 应等于配套法兰螺栓孔内切圆 K−L=${fr.K - fr.L} mm`);
    if (r.D1 >= fr.d) errors.push(`垫片内径 D1=${r.D1} 不应大于等于法兰 RF 密封面外径 d=${fr.d} mm`);
  }
  return errors;
}

export interface GasketBuildResult {
  mesh: MeshBuilder;
  info: { volumeMm3: number; bbox: [number, number, number]; min: [number, number, number]; max: [number, number, number]; polyCount: number };
  theoreticalVolumeMm3: number;
  massKg: number;
}

export function buildGasketMesh(family: GasketFamily, r: GasketCatalogRow): GasketBuildResult {
  const errors = validateGasketRow(family, r);
  if (errors.length > 0) throw new Error(`垫片尺寸表校验失败（${family.pressureRating} DN${r.dn}）：${errors.join("；")}`);
  const mesh = new MeshBuilder();
  const seg = 180;
  mesh.addPrism(circle(0, 0, r.D2 / 2, seg), [circle(0, 0, r.D1 / 2, seg)], 0, r.T);
  const info = mesh.inspect();
  const theoreticalVolumeMm3 = (Math.PI / 4) * (r.D2 ** 2 - r.D1 ** 2) * r.T;
  const relErr = Math.abs(info.volumeMm3 - theoreticalVolumeMm3) / theoreticalVolumeMm3;
  if (relErr >= 0.002) {
    throw new Error(`垫片 ${family.pressureRating} DN${r.dn} 网格体积偏差 ${(relErr * 100).toFixed(3)}% 超限`);
  }
  // 无石棉纤维橡胶板参考密度按 1.7 g/cm³ 估算（非钢密度）
  const massKg = (info.volumeMm3 / 1000) * 1.7 / 1000;
  return { mesh, info, theoreticalVolumeMm3, massKg };
}

export function buildGasketMeta(
  family: GasketFamily,
  r: GasketCatalogRow,
  built: Pick<GasketBuildResult, "info" | "massKg">,
  stlFile: string,
  sha256: string,
  byteSize: number,
): MetaJson {
  const flangeFamily = Object.values(FLANGE_FAMILIES).find((f) => f.pressureRating === family.pressureRating)!;
  const fr = flangeFamily.rows.find((f) => f.dn === r.dn)!;
  const volCm3 = built.info.volumeMm3 / 1000;
  const dimensions: DimensionSpec[] = [
    { symbol: "DN", label: "公称尺寸", value: `DN${r.dn}`, unit: "" },
    { symbol: "D1", label: "垫片内径（最大内径）", value: r.D1, unit: "mm" },
    { symbol: "D2", label: "垫片外径", value: r.D2, unit: "mm" },
    { symbol: "T", label: "垫片厚度（推荐值）", value: r.T, unit: "mm" },
    { symbol: "d_RF", label: "配法兰 RF 密封面外径", value: fr.d, unit: "mm" },
  ];
  return {
    schema_version: 1,
    title: `${family.pressureRating} DN${r.dn} 非金属平垫片（HG/T 20606 RF ${r.D2}×${r.D1}×${r.T}）3D 模型`,
    summary:
      `按 HG/T 20606-2009 突面（RF）法兰用非金属平垫片建模：公称尺寸 DN${r.dn}、公称压力 ${family.pressureRating}，` +
      `垫片外径 D2=${r.D2} mm、最大垫片内径 D1=${r.D1} mm、选用推荐厚度 T=${r.T} mm（标准推荐厚度为 1.5 mm 或 3 mm，亦可按协议选更厚规格）。` +
      `外径 D2=${r.D2} mm 等于配套 HG/T 20592 ${family.pressureRating} 法兰螺栓孔内切圆直径（K−L），可恰好装入螺栓孔内侧并与 RF 突面（外径 ${fr.d} mm）贴合。` +
      `几何为单一闭合圆环柱体（内外圆各 180 段离散，水密流形），环体积 ${volCm3.toFixed(2)} cm³，` +
      `按无石棉纤维橡胶板参考密度 1.7 g/cm³ 估算质量约 ${built.massKg.toFixed(4)} kg。` +
      `与库内同 DN 同压力等级的 PL-RF 法兰（slug: dn${r.dn}-${family.pressureRating.toLowerCase()}-flange）一一配套。`,
    kind: "3d",
    specs: {
      standard_code: family.standardCode,
      part_type: "非金属平垫片",
      series: "RF 突面平环型",
      nominal_size: `DN${r.dn}`,
      pressure_rating: family.pressureRating,
      material: "无石棉纤维橡胶板 NAS（参考材质）",
      dimensions,
      notes:
        `D2 与 D1 取自 HG/T 20606-2009 RF 垫片尺寸表（该压力等级下外径与 GB/T 9126.1-2023 表 2 一致），` +
        `其中 D1 为标准允许的最大垫片内径，订货允许按用户要求缩小内径。` +
        `T=${r.T} mm 为标准推荐厚度之一（推荐 1.5 mm 时最厚可选 3.0 mm；推荐 3.0 mm 时最厚可选 5.0 mm），模型按名义厚度无压缩变形绘制。` +
        `平环型 RF 垫片不带螺栓孔；材质、适用压力温度范围（p×T 限制）须按实际介质与工况另行选型。`,
    },
    source: {
      statement: `自产参数化解析建模，内径 D1=${r.D1}、外径 D2=${r.D2} 取自 ${family.tableRef}（${family.pressureRating} 列）`,
      origin: "self",
      author: "UISUM",
    },
    license: {
      statement: "CC0-1.0 公有领域奉献（几何尺寸源自行业标准公开参数）",
      spdx: "CC0-1.0",
      attribution_required: false,
    },
    formats: [
      {
        format: "stl",
        file: stlFile,
        software: "UISUM Parametric CAD (TypeScript + earcut)",
        software_version: "1.0.0",
        sha256,
        byte_size: byteSize,
      },
    ],
    units: "mm",
    geometry: { poly_count: built.info.polyCount, bbox: built.info.bbox, is_watertight: true, is_printable: true },
    classification: {
      categories: ["mechanical/seals"],
      tags: ["垫片", "非金属平垫片", "法兰垫片", "RF垫片", `DN${r.dn}`, family.pressureRating, "HG/T20606", "密封件", "stl"],
    },
    previews: {
      turntable: [1, 2, 3, 4].map((slot) => ({ file: `previews/turntable_${slot}.webp`, width: 400, height: 400, bytes: 1024 })),
    },
  };
}

/* ===================== GB/T 70.1-2008 内六角圆柱头螺钉目录 ===================== */

export interface ScrewCatalogRow {
  /** 螺纹公称直径 d，mm（M6 → 6） */
  size: number;
  /** 粗牙螺距 P，mm（GB/T 193） */
  pitch: number;
  /** 头部直径 dk（理论光滑值），mm */
  dk: number;
  /** 头部高度 k，mm */
  k: number;
  /** 内六角花孔对边宽度 s，mm */
  s: number;
  /** 内六角槽（最小）深度 t，mm */
  t: number;
  /** 公称长度 L（支承面至螺杆末端），mm */
  L: number;
}

export interface ScrewFamily {
  id: "screw-701";
  standardCode: "GB/T 70.1-2008";
  tableRef: string;
  rows: ScrewCatalogRow[];
}

/**
 * GB/T 70.1-2008 内六角圆柱头螺钉（ISO 4762:2004, MOD）常用粗牙规格。
 * 头部尺寸 [d, P, dk, k, s, t] 取自 GB/T 70.1-2008 表 1，经易紧通与华人螺丝网两个独立公开尺寸表交叉核准一致；
 * 螺纹基准长度 b（l ≤ 125 档）：M6=24、M8=28、M10=32、M12=36、M16=44（同上多源核准）。
 * 公称长度 L 为各规格常用供货档（GB/T 70.1 公称长度系列内取常用值），每规格 4 档共 20 个 SKU。
 * 内六角深度 t 为表列最小值，建模按最小深度开槽。
 */
const SCREW_HEAD_RAW: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
  [6, 1, 10, 6, 5, 3],
  [8, 1.25, 13, 8, 6, 4],
  [10, 1.5, 16, 10, 8, 5],
  [12, 1.75, 18, 12, 10, 6],
  [16, 2, 24, 16, 14, 8],
];

/** 螺纹基准长度 b（l ≤ 125 档），GB/T 70.1-2008 表 2/表 3 口径。 */
export const SCREW_THREAD_B: Readonly<Record<number, number>> = { 6: 24, 8: 28, 10: 32, 12: 36, 16: 44 };

const SCREW_LENGTHS: Readonly<Record<number, readonly number[]>> = {
  6: [16, 20, 30, 40],
  8: [20, 30, 40, 50],
  10: [20, 30, 45, 60],
  12: [25, 40, 50, 60],
  16: [30, 45, 60, 80],
};

export const SCREW_FAMILY_701: ScrewFamily = {
  id: "screw-701",
  standardCode: "GB/T 70.1-2008",
  tableRef: "GB/T 70.1-2008 表 1 头部尺寸（dk/k/s/t）、表 2/3 螺纹长度 b 与公称长度系列",
  rows: SCREW_HEAD_RAW.flatMap(([size, pitch, dk, k, s, t]) =>
    SCREW_LENGTHS[size]!.map((L) => ({ size, pitch, dk, k, s, t, L })),
  ),
};

export function screwSlug(r: ScrewCatalogRow): string {
  return `gb701-m${r.size}x${r.L}-socket-cap-screw`;
}

/** 建模螺纹段长度：取表列基准长度 b 与公称长度 L 的较小值（L ≤ b 时螺纹贯串全杆）。 */
export function screwThreadLength(r: ScrewCatalogRow): number {
  return Math.min(SCREW_THREAD_B[r.size] ?? 2 * r.size + 12, r.L);
}

export function validateScrewRow(r: ScrewCatalogRow): string[] {
  const errors: string[] = [];
  for (const [k, v] of [["size", r.size], ["pitch", r.pitch], ["dk", r.dk], ["k", r.k], ["s", r.s], ["t", r.t], ["L", r.L]] as const) {
    if (!Number.isFinite(v) || v <= 0) errors.push(`${k} 必须为正有限数（当前 ${v}）`);
  }
  if (errors.length > 0) return errors;
  if (r.dk <= r.size) errors.push(`头部直径 dk=${r.dk} 必须大于螺纹公称直径 d=${r.size}`);
  if (r.t >= r.k) errors.push(`内六角深度 t=${r.t} 必须小于头部高度 k=${r.k}`);
  if (r.t < 0.3 * r.k || r.t > 0.9 * r.k) errors.push(`内六角深度 t=${r.t} 超出头部高度 k=${r.k} 的合理区间 [0.3k, 0.9k]`);
  if (r.s / Math.sqrt(3) >= (r.dk / 2) * 0.92) errors.push(`内六角内切半径 s/√3=${(r.s / Math.sqrt(3)).toFixed(2)} 相对头部半径 dk/2=${(r.dk / 2).toFixed(2)} 余量不足`);
  if (r.L < 1.5 * r.size) errors.push(`公称长度 L=${r.L} 过短（应 ≥ 1.5d=${1.5 * r.size}）`);
  return errors;
}

export interface ScrewBuildResult {
  mesh: MeshBuilder;
  info: { volumeMm3: number; bbox: [number, number, number]; min: [number, number, number]; max: [number, number, number]; polyCount: number };
  theoreticalVolumeMm3: number;
  massKg: number;
}

/**
 * 内六角圆柱头螺钉建模：螺杆 z∈[0,L] 光杆圆柱（公称直径 d），头部 z∈[L, L+k] 圆柱，
 * 头顶向内开深度 t 的正六角槽（对边 s）。外表面 7 块面片逐边配对：螺杆端面、螺杆柱面、
 * 头部支承环面（外 dk 内 d）、头部柱面、头顶环面（外 dk 内六角）、六角槽侧壁（内表面）、六角槽底面。
 * 不建螺旋螺纹牙型（光杆简化），体积与解析理论值（圆柱和减六角槽柱）比对卡 0.2%。
 */
export function buildScrewMesh(r: ScrewCatalogRow): ScrewBuildResult {
  const errors = validateScrewRow(r);
  if (errors.length > 0) throw new Error(`螺钉尺寸表校验失败（M${r.size}×${r.L}）：${errors.join("；")}`);
  const mesh = new MeshBuilder();
  const head = circle(0, 0, r.dk / 2, 120);
  const shank = circle(0, 0, r.size / 2, 96);
  const rHex = r.s / Math.sqrt(3);
  const hex: V2[] = [];
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 6 + (Math.PI / 3) * i;
    hex.push([rHex * Math.cos(a), rHex * Math.sin(a)]);
  }
  const zHead = r.L;
  mesh.addPlanar(shank, [], (p) => [p[0]!, p[1]!, 0], [0, 0, -1]);
  mesh.addExtrudeWall(shank, 0, zHead, true);
  mesh.addPlanar(head, [shank], (p) => [p[0]!, p[1]!, zHead], [0, 0, -1]);
  mesh.addExtrudeWall(head, zHead, zHead + r.k, true);
  mesh.addPlanar(head, [hex], (p) => [p[0]!, p[1]!, zHead + r.k], [0, 0, 1]);
  mesh.addExtrudeWall(hex, zHead + r.k - r.t, zHead + r.k, false);
  mesh.addPlanar(hex, [], (p) => [p[0]!, p[1]!, zHead + r.k - r.t], [0, 0, 1]);
  const info = mesh.inspect();
  const theoreticalVolumeMm3 =
    (Math.PI / 4) * (r.dk ** 2 * r.k + r.size ** 2 * r.L) - (Math.sqrt(3) / 2) * r.s ** 2 * r.t;
  const relErr = Math.abs(info.volumeMm3 - theoreticalVolumeMm3) / theoreticalVolumeMm3;
  if (relErr >= 0.002) throw new Error(`螺钉 M${r.size}×${r.L} 网格体积偏差 ${(relErr * 100).toFixed(3)}% 超限`);
  const massKg = (info.volumeMm3 / 1000) * 7.85 / 1000;
  return { mesh, info, theoreticalVolumeMm3, massKg };
}

export function buildScrewMeta(
  r: ScrewCatalogRow,
  built: Pick<ScrewBuildResult, "info" | "massKg">,
  stlFile: string,
  sha256: string,
  byteSize: number,
): MetaJson {
  const volCm3 = built.info.volumeMm3 / 1000;
  const b = screwThreadLength(r);
  const dimensions: DimensionSpec[] = [
    { symbol: "d", label: "螺纹公称直径", value: r.size, unit: "mm" },
    { symbol: "L", label: "公称长度", value: r.L, unit: "mm" },
    { symbol: "P", label: "粗牙螺距", value: r.pitch, unit: "mm" },
    { symbol: "b", label: "螺纹长度（建模段）", value: b, unit: "mm" },
    { symbol: "dk", label: "头部直径", value: r.dk, unit: "mm" },
    { symbol: "k", label: "头部高度", value: r.k, unit: "mm" },
    { symbol: "s", label: "内六角对边宽度", value: r.s, unit: "mm" },
    { symbol: "t", label: "内六角槽深度（最小值）", value: r.t, unit: "mm" },
  ];
  return {
    schema_version: 1,
    title: `M${r.size}×${r.L} 内六角圆柱头螺钉（GB/T 70.1）3D 模型`,
    summary:
      `按 GB/T 70.1-2008（ISO 4762:2004, MOD）内六角圆柱头螺钉建模：螺纹规格 M${r.size}（粗牙 P=${r.pitch} mm），` +
      `公称长度 L=${r.L} mm，头部直径 dk=${r.dk} mm、头部高度 k=${r.k} mm、内六角对边 s=${r.s} mm、槽深 t=${r.t} mm（表列最小值），` +
      `均取自 GB/T 70.1-2008 表 1 并经两个独立公开尺寸表交叉核准。` +
      `螺杆按公称直径光杆简化（不建螺旋牙型），头部顶面开深度 ${r.t} mm 的正六角槽，外形 7 块面片逐边配对水密。` +
      `体积 ${volCm3.toFixed(2)} cm³，按合金钢密度 7.85 g/cm³ 估算质量约 ${built.massKg.toFixed(4)} kg。`,
    kind: "3d",
    specs: {
      standard_code: SCREW_FAMILY_701.standardCode,
      part_type: "内六角圆柱头螺钉",
      series: "粗牙普通螺纹（GB/T 193）",
      nominal_size: `M${r.size}`,
      material: "合金钢 10.9/12.9 级（参考，按需选型）",
      dimensions,
      notes:
        `头部 dk/k/s/t 取自 GB/T 70.1-2008 表 1；螺纹基准长度 b=${SCREW_THREAD_B[r.size]} mm 为标准 l≤125 档表列值，` +
        `本件 L=${r.L} mm ${r.L <= (SCREW_THREAD_B[r.size] ?? Infinity) ? "不大于 b，螺纹贯串全杆（建模段 b=L）" : "大于 b，建模螺纹段 b=" + b + " mm，其余为光杆"}。` +
        `模型不建螺旋螺纹牙型与末端倒角，螺杆按公称直径光杆绘制；内六角槽按表列最小深度 t 开槽，实际成品槽深允差见标准表 1。` +
        `性能等级 8.8/10.9/12.9 由订货选定，本模型几何相同，质量按合金钢 7.85 g/cm³ 估算。`,
    },
    source: {
      statement: `自产参数化解析建模，头部尺寸 dk=${r.dk}/k=${r.k}/s=${r.s}/t=${r.t} 取自 ${SCREW_FAMILY_701.tableRef}（M${r.size}×${r.L}）`,
      origin: "self",
      author: "UISUM",
    },
    license: {
      statement: "CC0-1.0 公有领域奉献（几何尺寸源自国家标准公开参数）",
      spdx: "CC0-1.0",
      attribution_required: false,
    },
    formats: [
      {
        format: "stl",
        file: stlFile,
        software: "UISUM Parametric CAD (TypeScript + earcut)",
        software_version: "1.0.0",
        sha256,
        byte_size: byteSize,
      },
    ],
    units: "mm",
    geometry: { poly_count: built.info.polyCount, bbox: built.info.bbox, is_watertight: true, is_printable: true },
    classification: {
      categories: ["mechanical/fasteners"],
      tags: ["内六角螺钉", "圆柱头螺钉", "内六角圆柱头螺钉", `M${r.size}`, `M${r.size}x${r.L}`, "GB/T70.1", "紧固件", "stl"],
    },
    previews: {
      turntable: [1, 2, 3, 4].map((slot) => ({ file: `previews/turntable_${slot}.webp`, width: 400, height: 400, bytes: 1024 })),
    },
  };
}

/* ===================== GB/T 1356-2001 标准直齿圆柱齿轮（GB/T 1357 模数）目录 ===================== */

export interface GearCatalogRow {
  /** 模数 m（GB/T 1357-2008 第 Ⅰ 系列），mm */
  m: number;
  /** 齿数 z（≥17 避免根切） */
  z: number;
  /** 轴孔直径 d0，mm（建模设定值，标准不规定） */
  d0: number;
  /** 齿宽 b，mm（建模设定值 6m，标准不规定） */
  b: number;
}

export interface GearFamily {
  id: "gear-1356";
  standardCode: "GB/T 1356-2001 / GB/T 1357-2008";
  tableRef: string;
  rows: GearCatalogRow[];
}

/**
 * 标准渐开线直齿圆柱齿轮 12 个规格：GB/T 1357-2008 第 Ⅰ 系列模数 m=1/2/3/4 × 齿数 z=20/28/36。
 * 齿廓按 GB/T 1356-2001 标准基本齿条齿廓（压力角 α=20°，齿顶高系数 ha*=1，顶隙系数 c*=0.25）展成的精确渐开线；
 * 分度圆 d=mz、齿顶圆 da=d+2m、齿根圆 df=d−2.5m 为标准定义的直接派生值。
 * 轴孔 d0 与齿宽 b 为建模设定值（标准不规定），孔为光孔不含键槽；z≥17 保证标准齿不根切。
 */
export const GEAR_GB1356_ROWS: GearCatalogRow[] = [
  { m: 1, z: 20, d0: 6, b: 6 },
  { m: 1, z: 28, d0: 8, b: 6 },
  { m: 1, z: 36, d0: 10, b: 6 },
  { m: 2, z: 20, d0: 10, b: 12 },
  { m: 2, z: 28, d0: 14, b: 12 },
  { m: 2, z: 36, d0: 18, b: 12 },
  { m: 3, z: 20, d0: 16, b: 18 },
  { m: 3, z: 28, d0: 22, b: 18 },
  { m: 3, z: 36, d0: 30, b: 18 },
  { m: 4, z: 20, d0: 20, b: 24 },
  { m: 4, z: 28, d0: 28, b: 24 },
  { m: 4, z: 36, d0: 36, b: 24 },
];

export const SPUR_GEAR_FAMILY: GearFamily = {
  id: "gear-1356",
  standardCode: "GB/T 1356-2001 / GB/T 1357-2008",
  tableRef: "GB/T 1356-2001 标准基本齿条齿廓（α=20°，ha*=1，c*=0.25）与 GB/T 1357-2008 第 Ⅰ 系列模数",
  rows: GEAR_GB1356_ROWS,
};

export function gearSlug(r: GearCatalogRow): string {
  return `gear-m${r.m}-z${r.z}-spur`;
}

export function gearPitchDiameter(r: GearCatalogRow): number {
  return r.m * r.z;
}

export function gearTipDiameter(r: GearCatalogRow): number {
  return gearPitchDiameter(r) + 2 * r.m;
}

export function gearRootDiameter(r: GearCatalogRow): number {
  return gearPitchDiameter(r) - 2.5 * r.m;
}

/** GB/T 1357-2008 第 Ⅰ 系列标准模数（常用段）。 */
export const GEAR_FIRST_SERIES_MODULES: readonly number[] = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];

function polygonArea2D(pts: V2[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i]!;
    const [x2, y2] = pts[(i + 1) % pts.length]!;
    s += x1 * y2 - x2 * y1;
  }
  return s / 2;
}

const GEAR_PRESSURE_ANGLE = (20 * Math.PI) / 180;

function gearInv(a: number): number {
  return Math.tan(a) - a;
}

/**
 * 齿轮在半径 r 处的半齿厚角 ψ(r)（弧度）：由分度圆半齿厚角 π/(2z) 与渐开线函数 inv 推得
 * ψ(r) = π/(2z) + inv(α) − inv(α_r)，其中 α_r = acos(rb/r)；r ≤ 基圆 rb 时齿廓为径向线，ψ 取基圆处常值。
 */
export function gearHalfToothAngle(m: number, z: number, r: number): number {
  const rp = (m * z) / 2;
  const rb = rp * Math.cos(GEAR_PRESSURE_ANGLE);
  const psiP = Math.PI / (2 * z);
  if (r <= rb) return psiP + gearInv(GEAR_PRESSURE_ANGLE);
  return psiP + gearInv(GEAR_PRESSURE_ANGLE) - gearInv(Math.acos(rb / r));
}

/**
 * 标准渐开线直齿轮端面齿廓多边形（CCW，齿 0 中心对准 x 正方向）：
 * 每颗齿由基圆/根圆到齿顶的渐开线左右 flank、齿顶圆弧与齿根圆弧组成；
 * 根圆低于基圆段（z < 41.5 时）按径向线近似（标准齿根过渡圆角不建）。
 */
export function spurGearOutline(m: number, z: number): V2[] {
  const rp = (m * z) / 2;
  const rb = rp * Math.cos(GEAR_PRESSURE_ANGLE);
  const ra = rp + m;
  const rf = rp - 1.25 * m;
  const flankRs: number[] = [];
  if (rf < rb - 1e-9) flankRs.push(rf, rb);
  // 渐开线段采样到 ra 的 80% 截止，齿顶圆弧端点单独提供 ra 顶点，避免与 flank 端点重复
  for (let i = 1; i <= 4; i++) flankRs.push(rb + ((ra - rb) * i * 0.8) / 4);
  const pts: V2[] = [];
  for (let i = 0; i < z; i++) {
    const c = (2 * Math.PI * i) / z;
    const psiRf = gearHalfToothAngle(m, z, rf);
    const psiRa = gearHalfToothAngle(m, z, ra);
    for (const r of flankRs) {
      const psi = gearHalfToothAngle(m, z, r);
      pts.push([r * Math.cos(c - psi), r * Math.sin(c - psi)]);
    }
    for (let k = 0; k <= 2; k++) {
      const a = c - psiRa + ((2 * psiRa) * k) / 2;
      pts.push([ra * Math.cos(a), ra * Math.sin(a)]);
    }
    for (const r of [...flankRs].reverse()) {
      const psi = gearHalfToothAngle(m, z, r);
      pts.push([r * Math.cos(c + psi), r * Math.sin(c + psi)]);
    }
    const aNext = c + (2 * Math.PI) / z - psiRf;
    const aMid = (c + psiRf + aNext) / 2;
    pts.push([rf * Math.cos(aMid), rf * Math.sin(aMid)]);
  }
  return pts;
}

export function validateGearRow(r: GearCatalogRow): string[] {
  const errors: string[] = [];
  for (const [k, v] of [["m", r.m], ["z", r.z], ["d0", r.d0], ["b", r.b]] as const) {
    if (!Number.isFinite(v) || v <= 0) errors.push(`${k} 必须为正有限数（当前 ${v}）`);
  }
  if (errors.length > 0) return errors;
  if (!Number.isInteger(r.z)) errors.push(`齿数 z=${r.z} 必须为整数`);
  if (r.z < 17) errors.push(`齿数 z=${r.z} 小于 17，标准齿廓会发生根切`);
  if (!GEAR_FIRST_SERIES_MODULES.includes(r.m)) errors.push(`模数 m=${r.m} 不在 GB/T 1357 第 Ⅰ 系列内`);
  const wall = gearRootDiameter(r) / 2 - r.d0 / 2;
  if (wall < 4) errors.push(`轴孔 d0=${r.d0} 相对齿根圆 ${gearRootDiameter(r)} mm 壁厚仅 ${wall.toFixed(2)} mm（需 ≥ 4 mm）`);
  if (r.b < 4 || r.b > 12 * r.m) errors.push(`齿宽 b=${r.b} 超出合理区间 [4, 12m=${12 * r.m}]`);
  if (r.d0 / 2 >= gearRootDiameter(r) / 2) errors.push(`轴孔 d0=${r.d0} 不应大于等于齿根圆直径 ${gearRootDiameter(r)} mm`);
  return errors;
}

export interface GearBuildResult {
  mesh: MeshBuilder;
  info: { volumeMm3: number; bbox: [number, number, number]; min: [number, number, number]; max: [number, number, number]; polyCount: number };
  theoreticalVolumeMm3: number;
  massKg: number;
}

/** 直齿轮建模：端面渐开线齿廓多边形沿 z 向拉伸齿宽 b、轴孔开光孔，体积与（齿廓面积−孔面积）×b 解析值比对卡 0.1%。 */
export function buildGearMesh(r: GearCatalogRow): GearBuildResult {
  const errors = validateGearRow(r);
  if (errors.length > 0) throw new Error(`齿轮尺寸表校验失败（m=${r.m} z=${r.z}）：${errors.join("；")}`);
  const outline = spurGearOutline(r.m, r.z);
  const bore = circle(0, 0, r.d0 / 2, 96);
  const mesh = new MeshBuilder();
  mesh.addPrism(outline, [bore], 0, r.b);
  const info = mesh.inspect();
  const theoreticalVolumeMm3 = (polygonArea2D(outline) - polygonArea2D(bore)) * r.b;
  const relErr = Math.abs(info.volumeMm3 - theoreticalVolumeMm3) / theoreticalVolumeMm3;
  if (relErr >= 0.001) throw new Error(`齿轮 m=${r.m} z=${r.z} 网格体积偏差 ${(relErr * 100).toFixed(3)}% 超限`);
  const massKg = (info.volumeMm3 / 1000) * 7.85 / 1000;
  return { mesh, info, theoreticalVolumeMm3, massKg };
}

export function buildGearMeta(
  r: GearCatalogRow,
  built: Pick<GearBuildResult, "info" | "massKg">,
  stlFile: string,
  sha256: string,
  byteSize: number,
): MetaJson {
  const d = gearPitchDiameter(r);
  const da = gearTipDiameter(r);
  const df = gearRootDiameter(r);
  const volCm3 = built.info.volumeMm3 / 1000;
  const dimensions: DimensionSpec[] = [
    { symbol: "m", label: "模数（第 Ⅰ 系列）", value: r.m, unit: "mm" },
    { symbol: "z", label: "齿数", value: r.z, unit: "" },
    { symbol: "d", label: "分度圆直径", value: d, unit: "mm" },
    { symbol: "da", label: "齿顶圆直径", value: da, unit: "mm" },
    { symbol: "df", label: "齿根圆直径", value: df, unit: "mm" },
    { symbol: "b", label: "齿宽（建模设定值）", value: r.b, unit: "mm" },
    { symbol: "d0", label: "轴孔直径（光孔）", value: r.d0, unit: "mm" },
    { symbol: "alpha", label: "压力角 α", value: "20°", unit: "" },
  ];
  return {
    schema_version: 1,
    title: `直齿圆柱齿轮 m=${r.m} z=${r.z}（GB/T 1356 标准齿廓）3D 模型`,
    summary:
      `按 GB/T 1356-2001 标准基本齿条齿廓（压力角 α=20°，齿顶高系数 ha*=1，顶隙系数 c*=0.25）展成的渐开线直齿圆柱齿轮：` +
      `模数 m=${r.m} mm（GB/T 1357-2008 第 Ⅰ 系列）、齿数 z=${r.z}（≥17 不根切）、分度圆 d=${d} mm、齿顶圆 da=${da} mm、齿根圆 df=${df} mm。` +
      `齿廓左右 flank 为自基圆展成的精确渐开线，齿顶/齿根以圆弧封闭，沿轴向拉伸齿宽 b=${r.b} mm，轴孔 φ${r.d0} mm 光孔。` +
      `体积 ${volCm3.toFixed(2)} cm³，按 45 钢密度 7.85 g/cm³ 估算质量约 ${built.massKg.toFixed(4)} kg。`,
    kind: "3d",
    specs: {
      standard_code: SPUR_GEAR_FAMILY.standardCode,
      part_type: "直齿圆柱齿轮",
      series: "标准直齿（α=20°，ha*=1，c*=0.25）",
      nominal_size: `m${r.m}-z${r.z}`,
      material: "45 钢（参考）",
      dimensions,
      notes:
        `分度圆 d=mz=${d} mm、齿顶圆 da=d+2m=${da} mm、齿根圆 df=d−2.5m=${df} mm 为 GB/T 1356-2001 标准齿廓的定义派生值；` +
        `齿根过渡圆角与顶隙未建（齿根圆与齿廓径向段直交），轴孔为光孔不含键槽。` +
        `齿宽 b=${r.b} mm（6m）与轴孔 d0=${r.d0} mm 为建模设定值，GB/T 1356/1357 不规定齿宽与轴孔，工程选型按强度设计另行确定。`,
    },
    source: {
      statement: `自产参数化解析建模，齿廓按 ${SPUR_GEAR_FAMILY.tableRef}（m=${r.m}、z=${r.z}）展成`,
      origin: "self",
      author: "UISUM",
    },
    license: {
      statement: "CC0-1.0 公有领域奉献（齿廓几何源自国家标准公开参数）",
      spdx: "CC0-1.0",
      attribution_required: false,
    },
    formats: [
      {
        format: "stl",
        file: stlFile,
        software: "UISUM Parametric CAD (TypeScript + earcut)",
        software_version: "1.0.0",
        sha256,
        byte_size: byteSize,
      },
    ],
    units: "mm",
    geometry: { poly_count: built.info.polyCount, bbox: built.info.bbox, is_watertight: true, is_printable: true },
    classification: {
      categories: ["mechanical/gears"],
      tags: ["直齿轮", "圆柱齿轮", "渐开线齿轮", `m${r.m}`, `z${r.z}齿`, "GB/T1356", "齿轮传动", "stl"],
    },
    previews: {
      turntable: [1, 2, 3, 4].map((slot) => ({ file: `previews/turntable_${slot}.webp`, width: 400, height: 400, bytes: 1024 })),
    },
  };
}

/* ===================== GB/T 2089-2009 两端圈并紧磨平型圆柱螺旋压缩弹簧（YA 型）目录 ===================== */

export interface SpringCatalogRow {
  /** 材料直径 d，mm */
  d: number;
  /** 弹簧中径 D，mm */
  D: number;
  /** 有效圈数 n（GB/T 2089 表 2 收录 2.5 / 4.5 / 6.5 圈） */
  n: number;
  /** 自由高度 H0，mm（表 2 标准值） */
  H0: number;
  /** 最大工作变形量 fn，mm（表 2 标准值） */
  fn: number;
  /** 弹簧刚度 F'，N/mm（表 2 标准值） */
  F: number;
  /** 单件参考质量，g（表 2 千件重 kg 换算，g/件） */
  mG: number;
}

export interface SpringFamily {
  id: "spring-2089";
  standardCode: "GB/T 2089-2009";
  tableRef: string;
  rows: SpringCatalogRow[];
}

/**
 * GB/T 2089-2009 普通圆柱螺旋压缩弹簧（YA 冷卷两端圈并紧磨平型）表 2 数据，9 组 (d, D) × n=2.5/4.5/6.5 共 27 档。
 * 数据核准：mechtool.cn 全表与标准原文（深圳大学镜像 PDF 文本）逐值核对一致；并经两条公式级交叉验证——
 * 刚度 F' = G·d⁴/(8·D³·n)（G=78,500 MPa）与千件重 m = π²/4·ρ·d²·D·(n+2)（ρ=7.85 g/cm³，总圈数 n1=n+2）
 * 对全部 27 行的偏差均在取整级（≤3%）。(d, D) 组合系列与 openstd 收录范围（材料直径 0.5~60 mm）一致。
 * (12,80) 组合因第三方表数据异常未收录；热卷 YB 型（制扁端）不在本目录范围。
 */
const SPRING_RAW: ReadonlyArray<readonly [number, number, number, number, number, number, number]> = [
  // d, D, n, H0, fn, F'(N/mm), m(g/件)
  [1.2, 8, 2.5, 11, 4.1, 16, 1.0],
  [1.2, 8, 4.5, 16, 7.3, 8.9, 1.44],
  [1.2, 8, 6.5, 24, 11.0, 6.2, 1.88],
  [2, 12, 2.5, 15, 4.8, 37, 4.15],
  [2, 12, 4.5, 24, 9.0, 20, 6.0],
  [2, 12, 6.5, 32, 13.0, 14, 7.84],
  [2.5, 16, 2.5, 19, 6.7, 38, 8.65],
  [2.5, 16, 4.5, 30, 12.0, 21, 12.5],
  [2.5, 16, 6.5, 40, 18.0, 14, 16.34],
  [3, 20, 2.5, 24, 8.3, 40, 15.57],
  [3, 20, 4.5, 38, 15.0, 22, 22.49],
  [3, 20, 6.5, 50, 22.0, 15, 29.42],
  [4, 25, 2.5, 30, 9.4, 65, 34.61],
  [4, 25, 4.5, 45, 17.0, 36, 49.99],
  [4, 25, 6.5, 60, 24.0, 25, 65.37],
  [5, 30, 2.5, 35, 11.0, 91, 64.89],
  [5, 30, 4.5, 55, 19.0, 51, 93.73],
  [5, 30, 6.5, 75, 27.0, 35, 122.6],
  [6, 40, 2.5, 45, 15.0, 80, 124.6],
  [6, 40, 4.5, 70, 27.0, 44, 180.0],
  [6, 40, 6.5, 95, 39.0, 31, 235.3],
  [8, 50, 2.5, 55, 17.0, 129, 276.9],
  [8, 50, 4.5, 88, 31.0, 72, 399.9],
  [8, 50, 6.5, 115, 44.0, 50, 523.0],
  [10, 60, 2.5, 68, 19.0, 183, 519.1],
  [10, 60, 4.5, 105, 34.0, 102, 749.8],
  [10, 60, 6.5, 140, 49.0, 70, 980.5],
];

export const SPRING_FAMILY_2089: SpringFamily = {
  id: "spring-2089",
  standardCode: "GB/T 2089-2009",
  tableRef: "GB/T 2089-2009 表 2（YA 型：H0/fn/F'/千件重，n=2.5/4.5/6.5 圈）",
  rows: SPRING_RAW.map(([d, D, n, H0, fn, F, mG]) => ({ d, D, n, H0, fn, F, mG })),
};

/** 标准标记规格串：YA d×D×H0（GB/T 2089 第 6.2 节标记示例口径）。 */
export function springSpecLabel(r: SpringCatalogRow): string {
  return `YA ${r.d}×${r.D}×${r.H0}`;
}

/** slug 格式 spring-ya-{d}x{D}-n{nn}，小数点以 p 表示（slug 仅允许小写字母数字连字符，n 段为有效圈数 ×10）。 */
export function springSlug(r: SpringCatalogRow): string {
  const d = String(r.d).replace(".", "p");
  return `spring-ya-${d}x${r.D}-n${Math.round(r.n * 10)}`;
}

/** 弹簧刚度公式值（GB/T 23935：F' = G·d⁴/(8·D³·n)，G=78,500 MPa），用于与表值交叉校验。 */
export function springRateCalc(r: SpringCatalogRow): number {
  return (78500 * r.d ** 4) / (8 * r.D ** 3 * r.n);
}

/** 单件质量公式值（总圈数 n1=n+2，展开长 πD·n1，碳钢 ρ=7.85 g/cm³），用于与表值交叉校验。 */
export function springMassCalcG(r: SpringCatalogRow): number {
  return (Math.PI ** 2 / 4) * 0.00785 * r.d ** 2 * r.D * (r.n + 2);
}

/** 总圈数 n1 = n + 2（两端各 1 支承圈，GB/T 2089 YA 型口径，与表 2 千件重反算一致）。 */
export function springTotalCoils(r: SpringCatalogRow): number {
  return r.n + 2;
}

/** 等效均匀节距：建模按总圈数 n1 均匀分布自由高度扣除端面后的升距 p = (H0−d)/(n+2)。 */
export function springUniformPitch(r: SpringCatalogRow): number {
  return (r.H0 - r.d) / springTotalCoils(r);
}

export function validateSpringRow(r: SpringCatalogRow): string[] {
  const errors: string[] = [];
  for (const [k, v] of [["d", r.d], ["D", r.D], ["n", r.n], ["H0", r.H0], ["fn", r.fn], ["F", r.F], ["mG", r.mG]] as const) {
    if (!Number.isFinite(v) || v <= 0) errors.push(`${k} 必须为正有限数（当前 ${v}）`);
  }
  if (errors.length > 0) return errors;
  if (!Number.isFinite(r.n) || Math.round(r.n * 10) !== r.n * 10) errors.push(`有效圈数 n=${r.n} 须为 0.5 的整数倍`);
  if (![2.5, 4.5, 6.5].includes(r.n)) errors.push(`有效圈数 n=${r.n} 不在 GB/T 2089 表 2 收录的 2.5/4.5/6.5 圈内`);
  if (r.D <= 2 * r.d) errors.push(`旋绕比过小：中径 D=${r.D} 应大于 2d=${2 * r.d}`);
  const Fcalc = springRateCalc(r);
  // 表值 F'≥10 时按整数显示（如 14.40 → 14），容差须容纳 0.5 的显示取整
  if (Math.abs(r.F - Fcalc) > Math.max(0.51, 0.02 * Fcalc)) errors.push(`刚度表值 F'=${r.F} 与公式值 ${Fcalc.toFixed(2)} 偏差超出取整与 2% 容差`);
  const mCalc = springMassCalcG(r);
  if (Math.abs(r.mG - mCalc) / mCalc > 0.03) errors.push(`单件质量表值 ${r.mG}g 与公式值 ${mCalc.toFixed(2)}g 偏差超 3%`);
  const p = springUniformPitch(r);
  if (p <= r.d) errors.push(`等效均匀节距 p=${p.toFixed(2)} 不应小于材料直径 d=${r.d}（弹簧并死）`);
  const solid = springTotalCoils(r) * r.d;
  if (r.H0 <= solid) errors.push(`自由高度 H0=${r.H0} 必须大于并紧高度 n1·d=${solid.toFixed(1)}`);
  if (r.fn >= r.H0 - solid) errors.push(`最大工作变形量 fn=${r.fn} 须留出行程（H0−n1·d=${(r.H0 - solid).toFixed(1)}）`);
  return errors;
}

export interface SpringBuildResult {
  mesh: MeshBuilder;
  info: { volumeMm3: number; bbox: [number, number, number]; min: [number, number, number]; max: [number, number, number]; polyCount: number };
  theoreticalVolumeMm3: number;
  massKg: number;
}

/**
 * YA 型压缩弹簧建模：簧丝圆截面沿中径 D 的均匀螺旋扫掠（总圈数 n1=n+2，升距 H0−d，等效均匀节距 p=(H0−d)/n1），
 * 簧丝中心自 z=d/2 上升至 H0−d/2，端圈以垂直于簧丝轴线的平面收口（磨平端面的水平削平未建，影响小于半个簧丝直径）。
 * 体积与多边形离散理论值（簧丝正十六边形截面 × 环间弦长路径）比对卡 1.5%——实测系统差约 1.0%（弦切倾角），
 * 与真圆连续螺旋体积差约 3.8%（离散化，非模型错误）。
 */
export function buildSpringMesh(r: SpringCatalogRow): SpringBuildResult {
  const errors = validateSpringRow(r);
  if (errors.length > 0) throw new Error(`弹簧尺寸表校验失败（${springSpecLabel(r)} n=${r.n}）：${errors.join("；")}`);
  const n1 = springTotalCoils(r);
  const mesh = new MeshBuilder();
  mesh.addHelixSweep(r.D / 2, r.d / 2, r.d / 2, r.H0 - r.d / 2, n1, 24, 16);
  const info = mesh.inspect();
  const totalRings = Math.round(n1 * 24);
  const chord = Math.sqrt((2 * (r.D / 2) * Math.sin(Math.PI / 24)) ** 2 + ((r.H0 - r.d) / totalRings) ** 2);
  const kRing = (16 / (2 * Math.PI)) * Math.sin((2 * Math.PI) / 16);
  const theoreticalVolumeMm3 = Math.PI * (r.d / 2) ** 2 * kRing * totalRings * chord;
  const relErr = Math.abs(info.volumeMm3 - theoreticalVolumeMm3) / theoreticalVolumeMm3;
  if (relErr >= 0.015) throw new Error(`弹簧 ${springSpecLabel(r)} n=${r.n} 网格体积偏差 ${(relErr * 100).toFixed(3)}% 超限`);
  const massKg = (info.volumeMm3 / 1000) * 7.85 / 1000;
  return { mesh, info, theoreticalVolumeMm3, massKg };
}

export function buildSpringMeta(
  r: SpringCatalogRow,
  built: Pick<SpringBuildResult, "info" | "massKg">,
  stlFile: string,
  sha256: string,
  byteSize: number,
): MetaJson {
  const n1 = springTotalCoils(r);
  const volCm3 = built.info.volumeMm3 / 1000;
  const dimensions: DimensionSpec[] = [
    { symbol: "d", label: "材料直径", value: r.d, unit: "mm" },
    { symbol: "D", label: "弹簧中径", value: r.D, unit: "mm" },
    { symbol: "D1", label: "弹簧内径（D−d）", value: r.D - r.d, unit: "mm" },
    { symbol: "D2", label: "弹簧外径（D+d）", value: r.D + r.d, unit: "mm" },
    { symbol: "n", label: "有效圈数", value: r.n, unit: "圈" },
    { symbol: "n1", label: "总圈数（n+2）", value: n1, unit: "圈" },
    { symbol: "H0", label: "自由高度", value: r.H0, unit: "mm" },
    { symbol: "fn", label: "最大工作变形量", value: r.fn, unit: "mm" },
    { symbol: "F", label: "弹簧刚度 F'", value: r.F, unit: "N/mm" },
    { symbol: "m", label: "单件参考质量", value: r.mG / 1000, unit: "kg" },
  ];
  return {
    schema_version: 1,
    title: `${springSpecLabel(r)} 圆柱螺旋压缩弹簧（GB/T 2089）3D 模型`,
    summary:
      `按 GB/T 2089-2009 YA 型（冷卷两端圈并紧磨平）圆柱螺旋压缩弹簧建模：材料直径 d=${r.d} mm、弹簧中径 D=${r.D} mm、` +
      `有效圈数 n=${r.n} 圈、总圈数 n1=${n1} 圈、自由高度 H0=${r.H0} mm（均为表 2 标准值），` +
      `弹簧刚度 F'=${r.F} N/mm、最大工作变形量 fn=${r.fn} mm、单件参考质量约 ${(r.mG / 1000).toFixed(4)} kg（表 2 千件重换算）。` +
      `几何为簧丝圆截面沿中径螺旋均匀扫掠（等效节距 ${(springUniformPitch(r)).toFixed(2)} mm），内外径 D1=${r.D - r.d} / D2=${r.D + r.d} mm，` +
      `体积 ${volCm3.toFixed(2)} cm³，按弹簧钢 7.85 g/cm³ 估算质量 ${built.massKg.toFixed(4)} kg。`,
    kind: "3d",
    specs: {
      standard_code: SPRING_FAMILY_2089.standardCode,
      part_type: "圆柱螺旋压缩弹簧",
      series: "YA 型（冷卷两端圈并紧磨平）",
      nominal_size: `d${r.d}-D${r.D}`,
      material: "碳素弹簧钢丝 C 级（GB/T 4357，参考）",
      dimensions,
      notes:
        `H0/fn/F'/m 取自 GB/T 2089-2009 表 2（并经刚度公式 G·d⁴/(8D³n)、质量公式 π²/4·ρ·d²·D·(n+2) 双重交叉验证，G=78,500 MPa、ρ=7.85 g/cm³）。` +
        `建模节距按 (H0−d)/(n+2) 均匀分布，真实弹簧端圈并紧节距不均（端圈闭合、磨平端面未建水平削平，对几何影响小于半个簧丝直径）；` +
        `弹簧旋绕比 C=D/d=${(r.D / r.d).toFixed(1)}，高径比 b=H0/D=${(r.H0 / r.D).toFixed(2)}${r.H0 / r.D > 3.7 ? "（>3.7，装配方注意设置芯轴或套筒）" : ""}；` +
        `适用于静负荷及循环次数 N≤10⁵ 的动负荷工况，最大工作负荷 Fn≈F'·fn。`,
    },
    source: {
      statement: `自产参数化解析建模，d=${r.d}/D=${r.D}/n=${r.n}/H0=${r.H0}/fn=${r.fn}/F'=${r.F} 取自 ${SPRING_FAMILY_2089.tableRef}`,
      origin: "self",
      author: "UISUM",
    },
    license: {
      statement: "CC0-1.0 公有领域奉献（几何尺寸源自国家标准公开参数）",
      spdx: "CC0-1.0",
      attribution_required: false,
    },
    formats: [
      {
        format: "stl",
        file: stlFile,
        software: "UISUM Parametric CAD (TypeScript + earcut)",
        software_version: "1.0.0",
        sha256,
        byte_size: byteSize,
      },
    ],
    units: "mm",
    geometry: { poly_count: built.info.polyCount, bbox: built.info.bbox, is_watertight: true, is_printable: true },
    classification: {
      categories: ["mechanical/springs"],
      tags: ["压缩弹簧", "圆柱螺旋弹簧", "YA弹簧", `d${r.d}-D${r.D}`, "GB/T2089", "弹簧", "stl"],
    },
    previews: {
      turntable: [1, 2, 3, 4].map((slot) => ({ file: `previews/turntable_${slot}.webp`, width: 400, height: 400, bytes: 1024 })),
    },
  };
}

// ===== GB/T 12221-2025《金属阀门 结构长度》法兰连接闸阀/截止阀数据段（R2-H，2025 正式版口径核准落码，建模下轮接入生成管线）=====

export type ValveKind = "gate" | "globe";
/** 结构长度基本系列代号（GB/T 12221-2025 表 1 基本系列，直接以代号入 slug 与规格标签） */
export type ValveSeries = "s1" | "s3" | "s14" | "s15" | "s26" | "s125";
export type ValvePn = 10 | 16 | 25 | 40;

export interface ValveCatalogRow {
  /** 阀类：gate 闸阀 / globe 截止阀（直通式） */
  kind: ValveKind;
  /** 公称尺寸 DN */
  dn: number;
  /** 公称压力档（与库内 HG/T 20592 法兰供给对齐：PN10/PN16/PN25/PN40） */
  pn: ValvePn;
  /** 基本系列代号：闸阀 PN6~16 用 s3（短）/s14（中）/s15（长），PN25~40 用 s15/s26；截止阀用 s1（长）/s14（短）/s125（DN100 起） */
  series: ValveSeries;
  /** 结构长度（face-to-face，两端面间距），mm */
  l: number;
}

export interface ValveFamily {
  id: `valve-12221-${ValveKind}`;
  standardCode: "GB/T 12221-2025";
  tableRef: string;
  rows: ValveCatalogRow[];
}

/**
 * GB/T 12221-2025 结构长度数据核准口径（2027-01-01，准确性优先逐源交叉）：
 * - 现行有效版本 GB/T 12221-2025（2025-10-31 发布、2026-05-01 实施，全部代替 2005 版；修改采用 ISO 5752:2021；
 *   全国标准信息公共服务平台 std.samr.gov.cn 官方条目确认）。
 * - 正式版表号映射（bzchaxun 正式版目录页 + ima.qq.com 正式版表 4 转载双重确认）：
 *   表 4 = 法兰连接闸阀（PN 系列）、表 11 = 法兰连接 T 型和 Y 型截止阀（PN 系列）；
 *   表 1~3 为基本系列总表（系列 1~24、25~71、91~132），表 4~18 为阀类表。
 * - 表值来源（三源交叉）：
 *   ① GB/T 12221-202X 送审稿全文 PDF（fmbz.com 直链下载，39 页有文字层，已归档 .data/standards/）——表 2 闸阀 PN、
 *      表 11 截止阀 PN 及表 1 基本系列全文逐值解析；
 *   ② ima.qq.com 石化标准合集转载的 2025 正式版表 4（DN10~125 可见部分）与送审稿表 2 逐值比对：PN6~16 三列
 *      （系列 3/14/15）完全一致；PN25/40 列的系列 15 正式版为基本系列 15 真值（270/280/300/325，DN65/80/100/125），
 *      送审稿该列误填系列 26 值（290/310/350/400）——按正式版口径落码（与基本系列 15 定义一致）；
 *   ③ zgbfw 差异解读（依据两版原文）：表 4~18 尺寸与旧版对应系列基本一致，改动集中在组织方式；
 *      2026 年工程实践（Z41H PN16 DN50=178/DN100=229、J41H 长系列 230/290/310/350/400/480/600/730/850）佐证。
 * - DN150~300 行取值依据：各列值即对应基本系列（表 1 全文解析：系列 3 = 102/108/…/356、系列 14 = 115/…/270、
 *   系列 15 = DN25 起 120/140/240/…/500、系列 26 = DN40 起 240/250/290/…/750、系列 1 = 130/130/…/850、
 *   系列 125 = DN100 起 300/…/500），送审稿表 2/表 11 的 DN10~125 行与上述系列定义逐值吻合。
 * - 与 2005 版（v1.25 曾落码口径）的实质差异（2025 版为准，2005 专属口径已删除）：
 *   闸阀 PN25/40 不再沿用系列 3 短系列与 2005「4」档（140/152/…/502），改为系列 15（长）+ 系列 26（240/250/290/…/750）；
 *   截止阀 2005 版短系列（108/117/…/698 与 152/178/…/711）不再出现，PN10/16 短系列改用系列 14（115/…/270，DN10 起有值），
 *   PN25/40 增加系列 125（DN100 起）；闸阀/截止阀长系列（系列 15/1）数值与 2005 版完全一致。
 * - PN10 与 PN16（闸阀 PN6/10/16、截止阀 PN10/16）在标准中同列同值，库内有 PN10 法兰供给（HG/T 20592），一并收录。
 * - PN63 及以上、Class 系列、角式截止阀、止回阀超出库内法兰供给范围，不收录。
 */

const VALVE_GATE_DN = [15, 20, 25, 32, 40, 50, 65, 80, 100, 125, 150, 200, 250, 300] as const;
/** 基本系列 3：闸阀 PN6/10/16 短系列（DN15~300） */
const GATE_S3 = [108, 117, 127, 140, 165, 178, 190, 203, 229, 254, 267, 292, 330, 356] as const;
/** 基本系列 14：闸阀 PN6/10/16 中系列（DN15~300 全档有值） */
const GATE_S14 = [115, 120, 125, 130, 140, 150, 170, 180, 190, 200, 210, 230, 250, 270] as const;
/** 基本系列 15：闸阀长系列，DN15/20 无值；PN6~16 从 DN25 起（120/140） */
const GATE_S15 = [null, null, 120, 140, 240, 250, 270, 280, 300, 325, 350, 400, 450, 500] as const;
/** 基本系列 15 的 PN25/40 列：仅 DN40 起有值（240…500，与 PN6~16 的 DN40 起值相同） */
const GATE_S15_2540 = [null, null, null, null, 240, 250, 270, 280, 300, 325, 350, 400, 450, 500] as const;
/** 基本系列 26：闸阀 PN25/40 第二列（加长），仅 DN40 起有值 */
const GATE_S26 = [null, null, null, null, 240, 250, 290, 310, 350, 400, 450, 550, 650, 750] as const;

const VALVE_GLOBE_DN = [10, 15, 20, 25, 32, 40, 50, 65, 80, 100, 125, 150, 200, 250, 300] as const;
/** 基本系列 1：截止阀长系列（DN10~300 全档），PN10~PN40 四档共用同值 */
const GLOBE_S1 = [130, 130, 150, 160, 180, 200, 230, 290, 310, 350, 400, 480, 600, 730, 850] as const;
/** 基本系列 14：截止阀短系列，PN10/16 全档（DN10 起有值） */
const GLOBE_S14 = [115, 115, 120, 125, 130, 140, 150, 170, 180, 190, 200, 210, 230, 250, 270] as const;
/** 基本系列 14 的截止阀 PN25/40 列：仅 DN100 起有值（190/200/210/230/250/270） */
const GLOBE_S14_2540 = [null, null, null, null, null, null, null, null, null, 190, 200, 210, 230, 250, 270] as const;
/** 基本系列 125：截止阀 PN25/40 高压系列，仅 DN100 起有值 */
const GLOBE_S125 = [null, null, null, null, null, null, null, null, null, 300, 325, 350, 400, 450, 500] as const;

const valveRow = (kind: ValveKind, dn: number, pn: ValvePn, series: ValveSeries, l: number): ValveCatalogRow => ({
  kind,
  dn,
  pn,
  series,
  l,
});

const gateRow = (pn: ValvePn, series: ValveSeries, arr: readonly (number | null)[]) =>
  VALVE_GATE_DN.flatMap((dn, i) => (arr[i] == null ? [] : [valveRow("gate", dn, pn, series, arr[i] as number)]));
const globeRow = (pn: ValvePn, series: ValveSeries, arr: readonly (number | null)[]) =>
  VALVE_GLOBE_DN.flatMap((dn, i) => (arr[i] == null ? [] : [valveRow("globe", dn, pn, series, arr[i] as number)]));

export const GATE_VALVE_FAMILY_12221: ValveFamily = {
  id: "valve-12221-gate",
  standardCode: "GB/T 12221-2025",
  tableRef: "GB/T 12221-2025 表 4 法兰连接闸阀结构长度（PN 系列）",
  rows: [
    ...gateRow(10, "s3", GATE_S3),
    ...gateRow(10, "s14", GATE_S14),
    ...gateRow(10, "s15", GATE_S15),
    ...gateRow(16, "s3", GATE_S3),
    ...gateRow(16, "s14", GATE_S14),
    ...gateRow(16, "s15", GATE_S15),
    ...gateRow(25, "s15", GATE_S15_2540),
    ...gateRow(25, "s26", GATE_S26),
    ...gateRow(40, "s15", GATE_S15_2540),
    ...gateRow(40, "s26", GATE_S26),
  ],
};

export const GLOBE_VALVE_FAMILY_12221: ValveFamily = {
  id: "valve-12221-globe",
  standardCode: "GB/T 12221-2025",
  tableRef: "GB/T 12221-2025 表 11 法兰连接 T 型和 Y 型截止阀结构长度（PN 系列）",
  rows: [
    ...globeRow(10, "s1", GLOBE_S1),
    ...globeRow(10, "s14", GLOBE_S14),
    ...globeRow(16, "s1", GLOBE_S1),
    ...globeRow(16, "s14", GLOBE_S14),
    ...globeRow(25, "s1", GLOBE_S1),
    ...globeRow(25, "s14", GLOBE_S14_2540),
    ...globeRow(25, "s125", GLOBE_S125),
    ...globeRow(40, "s1", GLOBE_S1),
    ...globeRow(40, "s14", GLOBE_S14_2540),
    ...globeRow(40, "s125", GLOBE_S125),
  ],
};

/** 各阀类/压力档收录的基本系列集合（与 2025 版表 4/表 11 列结构一一对应） */
const VALVE_SERIES_BY_PN: Record<ValveKind, Record<ValvePn, readonly ValveSeries[]>> = {
  gate: { 10: ["s3", "s14", "s15"], 16: ["s3", "s14", "s15"], 25: ["s15", "s26"], 40: ["s15", "s26"] },
  globe: { 10: ["s1", "s14"], 16: ["s1", "s14"], 25: ["s1", "s14", "s125"], 40: ["s1", "s14", "s125"] },
};

/** slug 格式 gate|globe-valve-dn{dn}-pn{pn}-s{系列号}，如 gate-valve-dn50-pn16-s3、globe-valve-dn100-pn40-s125。 */
export function valveSlug(r: ValveCatalogRow): string {
  const kind = r.kind === "gate" ? "gate-valve" : "globe-valve";
  return `${kind}-dn${r.dn}-pn${r.pn}-${r.series}`;
}

/** 规格标记串：法兰闸阀/法兰截止阀 DN× PN× 系列×（中文系列语义）。 */
export function valveSpecLabel(r: ValveCatalogRow): string {
  const kind = r.kind === "gate" ? "法兰闸阀" : "法兰截止阀";
  const seriesLabel: Record<ValveSeries, string> = {
    s1: "系列1（长系列）",
    s3: "系列3（短系列）",
    s14: "系列14",
    s15: "系列15（长系列）",
    s26: "系列26（加长系列）",
    s125: "系列125",
  };
  return `${kind} DN${r.dn} PN${r.pn} ${seriesLabel[r.series]}`;
}

/** 结构长度行校验：数值合法性、压力档/系列收录规则、DN 下限与长度比例合理性。 */
export function validateValveRow(r: ValveCatalogRow): string[] {
  const errors: string[] = [];
  if (!Number.isInteger(r.dn) || r.dn <= 0) errors.push(`公称尺寸 DN=${r.dn} 必须为正整数`);
  if (!Number.isFinite(r.l) || r.l <= 0) errors.push(`结构长度 l=${r.l} 必须为正有限数`);
  if (errors.length > 0) return errors;
  const allowed = VALVE_SERIES_BY_PN[r.kind]?.[r.pn];
  if (!allowed) errors.push(`阀类 ${r.kind} 不支持 PN${r.pn} 档`);
  else if (!allowed.includes(r.series)) errors.push(`PN${r.pn} 档仅收录系列 ${allowed.join("/")}（收到 ${r.series}）`);
  if (r.series === "s15" && r.kind === "gate") {
    const minDn = r.pn >= 25 ? 40 : 25;
    if (r.dn < minDn) errors.push(`闸阀系列15 长系列仅 DN${minDn} 起收录（DN${r.dn} 无值）`);
  }
  if (r.series === "s26" && r.dn < 40) errors.push(`系列26 仅 DN40 起收录（DN${r.dn} 无值）`);
  if (r.series === "s125" && r.dn < 100) errors.push(`系列125 仅 DN100 起收录（DN${r.dn} 无值）`);
  if (r.series === "s14" && r.kind === "globe" && r.pn >= 25 && r.dn < 100)
    errors.push(`截止阀 PN${r.pn} 系列14 仅 DN100 起收录（DN${r.dn} 无值）`);
  if (r.l < 0.5 * r.dn || r.l > 15 * r.dn) errors.push(`结构长度 l=${r.l} mm 与 DN${r.dn} 比例异常（合理区间 [0.5·DN, 15·DN]）`);
  return errors;
}
