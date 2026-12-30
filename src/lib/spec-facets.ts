import { getAssetSpecs } from "./specs";

/**
 * 分类页工程规格 facet（公称压力 pn / 公称尺寸 size）纯函数工具。
 * 不依赖 Prisma/DB，可在服务端组件、查询层与 Vitest 单测中直接复用。
 */

export const PRESSURE_RATING_PATTERN = /^PN\d{1,3}$/;
export const NOMINAL_SIZE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9./-]{0,29}$/;

function firstParamValue(raw: string | string[] | undefined): string {
  return typeof raw === "string" ? raw.trim() : "";
}

export function parsePressureRatingParam(raw: string | string[] | undefined): string {
  const v = firstParamValue(raw);
  return PRESSURE_RATING_PATTERN.test(v) ? v : "";
}

export function parseNominalSizeParam(raw: string | string[] | undefined): string {
  const v = firstParamValue(raw);
  return NOMINAL_SIZE_PATTERN.test(v) ? v : "";
}

export interface SpecFacetOption {
  value: string;
  count: number;
}

export interface SpecFacetActive {
  pressureRating?: string;
  nominalSize?: string;
}

/** 提取自然排序键：取首个整数/小数做数值比较（DN10 < DN50 < DN100，M8 < M12），非数字退回字典序。 */
function numericPrefix(v: string): number | null {
  const m = v.match(/\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}

export function compareSpecValues(a: string, b: string): number {
  const na = numericPrefix(a);
  const nb = numericPrefix(b);
  if (na !== null && nb !== null && na !== nb) return na - nb;
  if (na !== null && nb === null) return -1;
  if (na === null && nb !== null) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

function countBy(values: Array<string | undefined>): Map<string, number> {
  const map = new Map<string, number>();
  for (const v of values) {
    if (!v) continue;
    map.set(v, (map.get(v) ?? 0) + 1);
  }
  return map;
}

function toSortedOptions(map: Map<string, number>): SpecFacetOption[] {
  return [...map.entries()]
    .filter(([, count]) => count > 0)
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => compareSpecValues(a.value, b.value));
}

/**
 * 交叉 facet 计数（cross-facet counts）：
 * - 未激活压力选项的计数 = 点击改选该压力值（保留当前已选尺寸）后的结果数，故基于「分类/格式基础集 + 已选公称尺寸」统计；
 * - 未激活尺寸选项的计数同理基于「分类/格式基础集 + 已选公称压力」统计；
 * - 计数为 0 的未选项不展示；仅当某维度至少有 2 个可选值、或当前该维度已有有效选中值时显示该行。
 * - UI 上已激活选项显示 ✓（因其点击语义为取消本维度筛选），不显示上述改选计数以免误导。
 */
export function computeSpecFacets(
  rows: Array<{ meta: unknown }>,
  active: SpecFacetActive,
): { pressureOptions: SpecFacetOption[]; sizeOptions: SpecFacetOption[]; showPressure: boolean; showSize: boolean } {
  const activePressure = active.pressureRating && PRESSURE_RATING_PATTERN.test(active.pressureRating) ? active.pressureRating : "";
  const activeSize = active.nominalSize && NOMINAL_SIZE_PATTERN.test(active.nominalSize) ? active.nominalSize : "";

  const extracted = rows.map((r) => {
    const specs = getAssetSpecs(r.meta);
    const pn = specs?.pressure_rating && PRESSURE_RATING_PATTERN.test(specs.pressure_rating) ? specs.pressure_rating : undefined;
    const ns = specs?.nominal_size && NOMINAL_SIZE_PATTERN.test(specs.nominal_size) ? specs.nominal_size : undefined;
    return { pn, ns };
  });

  const pressureMap = countBy(extracted.filter((r) => !activeSize || r.ns === activeSize).map((r) => r.pn));
  const sizeMap = countBy(extracted.filter((r) => !activePressure || r.pn === activePressure).map((r) => r.ns));

  const pressureOptions = toSortedOptions(pressureMap);
  const sizeOptions = toSortedOptions(sizeMap);
  const showPressure = pressureOptions.length >= 2 || (Boolean(activePressure) && pressureOptions.length > 0);
  const showSize = sizeOptions.length >= 2 || (Boolean(activeSize) && sizeOptions.length > 0);

  return { pressureOptions, sizeOptions, showPressure, showSize };
}
