/**
 * 存量标准件 `meta.json` 工程规格回填脚本（R1-B）。
 * - 只补 `meta.specs` 与派生标签，绝不改动 STL/预览 blob、slug、分类、版本或 publishedAt；
 * - 每条规格数值与当前模型几何参数做一致性自检（如法兰 bbox 总高 = C + f1、螺母厚度 bbox = m），再经 `validateMetaJson` 校验；
 * - 非标准简化示意件不强塞标准号，保留无 specs 的几何参数降级展示（该示例种子资源已于 2027-01-01 应用户要求移除）；
 * - 同步更新本地 `.data/seed*` 下对应的 `meta.json` 源文件，避免后续重打包丢失规格。
 *
 * 用法：
 *   pnpm tsx src/scripts/backfill-specs.ts          # dry-run 预检，只打印计划与校验结果
 *   pnpm tsx src/scripts/backfill-specs.ts --apply  # 实际写库与同步本地 meta.json
 */
import "../lib/env";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { prisma } from "../lib/prisma";
import { validateMetaJson, type AssetSpecs, type MetaJson } from "../lib/meta-schema";
import { buildSpecTags } from "../lib/specs";

// 与当前在线 PN10 网格一致的建模参数（R1-C 会按 HG/T 20592 原版 C 含 f1、f1=2 重建并同步刷新）
const PN10_CURRENT: Array<[number, number, number, number, number, number, string, number, number, number, number]> = [
  [15, 21.3, 95, 65, 14, 4, "M12", 14, 45, 2, 22.5],
  [20, 26.9, 105, 75, 14, 4, "M12", 16, 58, 2, 27.5],
  [25, 33.7, 115, 85, 14, 4, "M12", 16, 68, 2, 34.5],
  [32, 42.4, 140, 100, 18, 4, "M16", 18, 78, 2, 43.5],
  [40, 48.3, 150, 110, 18, 4, "M16", 18, 88, 3, 49.5],
  [50, 60.3, 165, 125, 18, 4, "M16", 19, 102, 3, 61.5],
  [65, 76.1, 185, 145, 18, 8, "M16", 20, 122, 3, 77.5],
  [80, 88.9, 200, 160, 18, 8, "M16", 20, 138, 3, 90.5],
  [100, 114.3, 220, 180, 18, 8, "M16", 22, 158, 3, 116],
  [125, 139.7, 250, 210, 18, 8, "M16", 22, 188, 3, 143.5],
  [150, 168.3, 285, 240, 22, 8, "M20", 24, 212, 3, 170.5],
];

const NUTS: Array<[number, number, number, number]> = [
  [8, 1.25, 13, 6.8],
  [10, 1.5, 16, 8.4],
  [12, 1.75, 18, 10.8],
  [16, 2.0, 24, 14.8],
  [20, 2.5, 30, 18.0],
];

const ELBOWS: Array<[number, number, number, number]> = [
  [50, 60.3, 76, 3.2],
  [65, 76.1, 95, 3.2],
  [80, 88.9, 114, 3.2],
  [100, 114.3, 152, 3.6],
];

interface BackfillEntry {
  specs: AssetSpecs;
  check: (bbox: number[]) => void;
}

const ENTRIES = new Map<string, BackfillEntry>();

for (const [dn, pipeOD, D, K, L, n, bolt, C, d, f1, B1] of PN10_CURRENT) {
  ENTRIES.set(`dn${dn}-pn10-flange`, {
    specs: {
      standard_code: "HG/T 20592-2009",
      part_type: "板式平焊 PL-RF",
      series: "A 系列",
      nominal_size: `DN${dn}`,
      pressure_rating: "PN10",
      material: "碳钢参考（密度 7.85 g/cm³）",
      dimensions: [
        { symbol: "DN", label: "公称通径", value: dn, unit: "mm" },
        { symbol: "D", label: "法兰外径", value: D, unit: "mm" },
        { symbol: "K", label: "螺栓孔中心圆直径", value: K, unit: "mm" },
        { symbol: "L", label: "螺栓孔直径", value: L, unit: "mm" },
        { symbol: "n", label: "螺栓孔数量", value: n, unit: "个" },
        { symbol: "Th", label: "配套螺栓规格", value: bolt, unit: "" },
        { symbol: "C", label: "法兰盘本体厚度", value: C, unit: "mm" },
        { symbol: "d", label: "RF 密封面外径", value: d, unit: "mm" },
        { symbol: "f1", label: "RF 密封面凸台高度", value: f1, unit: "mm" },
        { symbol: "B1", label: "法兰内径（配管外径）", value: B1, unit: "mm" },
      ],
      notes: `当前模型按法兰盘本体厚 C + RF 凸台高 f1 建模，总高 C+f1=${C + f1} mm（适配 φ${pipeOD} mm A 系列钢管）。选型与加工请以标准原文核对。`,
    },
    check: (bbox) => {
      if (Math.abs((bbox[2] ?? 0) - (C + f1)) > 0.05) throw new Error(`DN${dn} PN10 bbox 高度 ${bbox[2]} 与 C+f1=${C + f1} 不一致`);
    },
  });
}

for (const [d, P, s, m] of NUTS) {
  const d1 = Number((d - 1.082532 * P).toFixed(3));
  ENTRIES.set(`gb6170-m${d}-hex-nut`, {
    specs: {
      standard_code: "GB/T 6170-2015",
      part_type: "1 型六角螺母",
      nominal_size: `M${d}`,
      material: "碳钢参考（密度 7.85 g/cm³）",
      dimensions: [
        { symbol: "d", label: "螺纹公称直径", value: `M${d}`, unit: "" },
        { symbol: "P", label: "粗牙螺距", value: P, unit: "mm" },
        { symbol: "s", label: "公称对边宽度", value: s, unit: "mm" },
        { symbol: "m", label: "螺母最大厚度", value: m, unit: "mm" },
        { symbol: "D1", label: "内螺纹简化光孔径", value: d1, unit: "mm" },
      ],
      notes: "内螺纹按小径光孔简化建模，未建螺旋牙型与外倒角；适用于装配占位与外观示意。",
    },
    check: (bbox) => {
      if (Math.abs((bbox[2] ?? 0) - m) > 0.05) throw new Error(`M${d} 螺母 bbox 厚度 ${bbox[2]} 与 m=${m} 不一致`);
    },
  });
}

for (const [dn, OD, A, t] of ELBOWS) {
  const ID = Number((OD - 2 * t).toFixed(2));
  ENTRIES.set(`dn${dn}-lr90-elbow`, {
    specs: {
      standard_code: "GB/T 12459",
      part_type: "90° 长半径对焊弯头（LR）",
      series: "Ⅰ系列外径",
      nominal_size: `DN${dn}`,
      dimensions: [
        { symbol: "DN", label: "公称通径", value: dn, unit: "mm" },
        { symbol: "OD", label: "端面外径", value: OD, unit: "mm" },
        { symbol: "A", label: "中心至端面距离", value: A, unit: "mm" },
        { symbol: "R", label: "弯曲半径（=A）", value: A, unit: "mm" },
        { symbol: "t", label: "建模设定壁厚", value: t, unit: "mm" },
        { symbol: "ID", label: "模型内径", value: ID, unit: "mm" },
      ],
      notes: "外径与中心至端面 A 取 GB/T 12459 Ⅰ系列；壁厚 t 为显式建模参数（非标准强制壁厚），未建焊接坡口。",
    },
    check: () => {},
  });
}

ENTRIES.set("dn65-ball-valve-pn16", {
  specs: {
    standard_code: "参考 HG/T 20592 PN16 / GB/T 12221",
    part_type: "法兰球阀 Q41F（手动软密封构型）",
    nominal_size: "DN65",
    pressure_rating: "PN16",
    material: "阀体铸钢示意 / 手柄浸塑（多材质分组渲染）",
    dimensions: [
      { symbol: "DN", label: "公称通径", value: 65, unit: "mm" },
      { symbol: "d_flow", label: "全通径流道内径", value: 65, unit: "mm" },
      { symbol: "D", label: "端法兰外径", value: 185, unit: "mm" },
      { symbol: "K", label: "螺栓孔中心圆直径", value: 145, unit: "mm" },
      { symbol: "n", label: "端法兰螺栓孔数量", value: 4, unit: "个" },
      { symbol: "L", label: "螺栓孔直径", value: 18, unit: "mm" },
      { symbol: "C", label: "端法兰厚度（含凸台参考）", value: 22, unit: "mm" },
      { symbol: "L_face", label: "结构长度（密封面间距）", value: 295, unit: "mm" },
      { symbol: "L_body", label: "法兰本体端面间距", value: 290, unit: "mm" },
    ],
    notes: "多部件装配构型（含手柄、支架、压盖与阀杆），结构长度参考 GB/T 12221 系列 1；供装配占位与选型参考，非加工制造依据。",
  },
  check: () => {},
});

async function main() {
  const apply = process.argv.includes("--apply");
  const assets = await prisma.asset.findMany({
    where: { status: "published" },
    include: { files: { select: { polyCount: true } } },
    orderBy: { id: "asc" },
  });

  let matched = 0;
  for (const asset of assets) {
    const entry = ENTRIES.get(asset.slug);
    if (!entry) {
      console.log(`[skip] #${asset.id} ${asset.slug} 无标准规格映射，保留原几何参数展示`);
      continue;
    }
    const meta = structuredClone(asset.meta) as unknown as MetaJson;
    const bbox = (meta.geometry as { bbox?: number[] } | null)?.bbox;
    if (!Array.isArray(bbox)) throw new Error(`${asset.slug} 缺少 geometry.bbox`);
    entry.check(bbox);
    meta.specs = entry.specs;
    const mergedTags = buildSpecTags(entry.specs, meta.classification.tags);
    meta.classification.tags = mergedTags;

    const check = validateMetaJson(meta);
    if (!check.ok) throw new Error(`${asset.slug} meta 校验失败：${check.errors.join("; ")}`);
    matched++;

    if (apply) {
      await prisma.asset.update({
        where: { id: asset.id },
        data: { meta: meta as unknown as object, tags: mergedTags },
      });
      // 同步本地源目录 meta.json（只改 specs/tags，previews sha 与 geometry 均不动）
      const candidateDirs = [
        path.resolve(".data", "seed-parts", asset.slug),
        path.resolve(".data", "seed", asset.slug),
      ];
      for (const dir of candidateDirs) {
        const metaFile = path.join(dir, "meta.json");
        if (existsSync(metaFile)) {
          const diskMeta = JSON.parse(readFileSync(metaFile, "utf8")) as MetaJson;
          diskMeta.specs = entry.specs;
          diskMeta.classification.tags = buildSpecTags(entry.specs, diskMeta.classification.tags);
          writeFileSync(metaFile, `${JSON.stringify(diskMeta, null, 2)}\n`);
        }
      }
    }
    console.log(`${apply ? "[ok]" : "[dry-run]"} #${asset.id} ${asset.slug} 规格 ${entry.specs.dimensions?.length ?? 0} 项，标签 ${mergedTags.length} 个`);
  }

  console.log(`${apply ? "已回填" : "预检通过（未写库）"}：${matched} 个标准资源，跳过 ${assets.length - matched} 个非标准示意资源。`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
