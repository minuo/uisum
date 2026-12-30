import type { AssetSpecs, DimensionSpec } from "./meta-schema";

/**
 * 工程规格读取、展示与标签派生（纯函数，不依赖 Prisma/DB，可在 Worker 与 RSC 共用）。
 * specs 存于 assets.meta JSONB 的 meta.specs 字段，无需改表。
 */

export const SPEC_SUMMARY_FIELDS: Array<{ key: keyof AssetSpecs; label: string }> = [
  { key: "standard_code", label: "执行标准" },
  { key: "part_type", label: "结构型式" },
  { key: "nominal_size", label: "公称尺寸" },
  { key: "pressure_rating", label: "公称压力" },
  { key: "series", label: "尺寸系列" },
  { key: "material", label: "参考材质" },
];

/** 从数据库 meta JSON 安全提取规格（兼容历史无 specs 资源）。 */
export function getAssetSpecs(meta: unknown): AssetSpecs | null {
  if (!meta || typeof meta !== "object") return null;
  const s = (meta as { specs?: unknown }).specs;
  if (!s || typeof s !== "object") return null;
  const candidate = s as Record<string, unknown>;
  if (typeof candidate.standard_code !== "string" || candidate.standard_code.trim().length < 2) return null;
  const dims = Array.isArray(candidate.dimensions)
    ? candidate.dimensions.filter(
        (d): d is DimensionSpec =>
          Boolean(d) &&
          typeof d === "object" &&
          typeof (d as DimensionSpec).symbol === "string" &&
          typeof (d as DimensionSpec).label === "string" &&
          (typeof (d as DimensionSpec).value === "string" || typeof (d as DimensionSpec).value === "number") &&
          typeof (d as DimensionSpec).unit === "string",
      )
    : [];
  return {
    standard_code: candidate.standard_code,
    ...(typeof candidate.part_type === "string" ? { part_type: candidate.part_type } : {}),
    ...(typeof candidate.series === "string" ? { series: candidate.series } : {}),
    ...(typeof candidate.nominal_size === "string" ? { nominal_size: candidate.nominal_size } : {}),
    ...(typeof candidate.pressure_rating === "string" ? { pressure_rating: candidate.pressure_rating } : {}),
    ...(typeof candidate.material === "string" ? { material: candidate.material } : {}),
    ...(dims.length > 0 ? { dimensions: dims } : {}),
    ...(typeof candidate.notes === "string" ? { notes: candidate.notes } : {}),
  };
}

export function buildSpecSummaryCards(specs: AssetSpecs): Array<{ label: string; value: string }> {
  return SPEC_SUMMARY_FIELDS.flatMap(({ key, label }) => {
    const value = specs[key];
    return typeof value === "string" && value.trim() ? [{ label, value }] : [];
  });
}

export function formatDimensionValue(dim: DimensionSpec): string {
  return `${dim.value}${dim.unit.trim() ? ` ${dim.unit.trim()}` : ""}`;
}

/** 由规格派生搜索标签并合并到原标签（保留原标签优先，去重且最多 20 个）。 */
export function buildSpecTags(specs: AssetSpecs | undefined, baseTags: string[]): string[] {
  const derived: string[] = [];
  if (specs) {
    if (specs.nominal_size) derived.push(specs.nominal_size);
    if (specs.pressure_rating) derived.push(specs.pressure_rating);
    derived.push(specs.standard_code.replace(/\s+/g, ""));
    if (specs.part_type) derived.push(specs.part_type.split(/[\s（(]/)[0] || specs.part_type);
  }
  const out: string[] = [];
  for (const tag of [...baseTags, ...derived]) {
    const clean = tag.trim().slice(0, 40);
    if (clean && !out.includes(clean)) out.push(clean);
    if (out.length >= 20) break;
  }
  return out;
}
