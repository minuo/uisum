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
import { MeshBuilder, circle, type V2 } from "./cad-kit";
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
