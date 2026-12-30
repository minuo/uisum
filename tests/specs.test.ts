import { describe, expect, it } from "vitest";
import { validateMetaJson, type MetaJson } from "../src/lib/meta-schema";
import { buildSpecSummaryCards, buildSpecTags, formatDimensionValue, getAssetSpecs } from "../src/lib/specs";

const baseMeta: MetaJson = {
  schema_version: 1,
  title: "测试标准法兰 3D 模型",
  kind: "3d",
  source: { statement: "自产建模", origin: "self" },
  license: { statement: "CC0-1.0" },
  formats: [{ format: "stl", file: "sources/a.stl", software: "TS", software_version: "1.0" }],
  units: "mm",
  geometry: { poly_count: 100, bbox: [185, 185, 20], is_watertight: true, is_printable: true },
  classification: { categories: ["mechanical/flanges"], tags: ["法兰", "DN65"] },
  previews: {
    turntable: [1, 2, 3, 4].map((i) => ({ file: `previews/turntable_${i}.webp`, width: 400, height: 400, bytes: 1000 })),
  },
};

const validSpecs = {
  standard_code: "HG/T 20592-2009",
  part_type: "板式平焊 PL-RF",
  series: "A 系列",
  nominal_size: "DN65",
  pressure_rating: "PN16",
  material: "碳钢",
  dimensions: [
    { symbol: "D", label: "法兰外径", value: 185, unit: "mm" },
    { symbol: "n", label: "螺栓孔数量", value: 8, unit: "个" },
    { symbol: "Th", label: "配套螺栓", value: "M16", unit: "" },
  ],
  notes: "仅供装配参考",
};

describe("meta.json specs 工程规格契约", () => {
  it("合法 specs 通过 schema 校验且可选（不写 specs 也兼容）", () => {
    expect(validateMetaJson(baseMeta).ok).toBe(true);
    expect(validateMetaJson({ ...baseMeta, specs: validSpecs }).ok).toBe(true);
  });

  it("拒绝未知字段、缺失 standard_code、非法符号、非正数值与重复 symbol", () => {
    expect(validateMetaJson({ ...baseMeta, specs: { ...validSpecs, foo: 1 } }).ok).toBe(false);
    expect(validateMetaJson({ ...baseMeta, specs: { ...validSpecs, standard_code: undefined } }).ok).toBe(false);
    expect(validateMetaJson({
      ...baseMeta,
      specs: { ...validSpecs, dimensions: [{ symbol: "1D", label: "外径", value: 10, unit: "mm" }] },
    }).ok).toBe(false);
    expect(validateMetaJson({
      ...baseMeta,
      specs: { ...validSpecs, dimensions: [{ symbol: "D", label: "外径", value: -5, unit: "mm" }] },
    }).ok).toBe(false);
    expect(validateMetaJson({
      ...baseMeta,
      specs: {
        ...validSpecs,
        dimensions: [
          { symbol: "D", label: "外径", value: 185, unit: "mm" },
          { symbol: "D", label: "外径2", value: 186, unit: "mm" },
        ],
      },
    }).ok).toBe(false);
  });
});

describe("工程规格展示与标签派生", () => {
  it("getAssetSpecs 兼容无 specs 的历史 meta", () => {
    expect(getAssetSpecs(baseMeta)).toBeNull();
    expect(getAssetSpecs({})).toBeNull();
    expect(getAssetSpecs({ specs: { standard_code: "GB/T 6170-2015" } })).toMatchObject({ standard_code: "GB/T 6170-2015" });
  });

  it("摘要卡只取存在的字段并输出中文标签", () => {
    const cards = buildSpecSummaryCards(validSpecs);
    expect(cards).toEqual([
      { label: "执行标准", value: "HG/T 20592-2009" },
      { label: "结构型式", value: "板式平焊 PL-RF" },
      { label: "公称尺寸", value: "DN65" },
      { label: "公称压力", value: "PN16" },
      { label: "尺寸系列", value: "A 系列" },
      { label: "参考材质", value: "碳钢" },
    ]);
    expect(formatDimensionValue(validSpecs.dimensions[0]!)).toBe("185 mm");
    expect(formatDimensionValue(validSpecs.dimensions[2]!)).toBe("M16");
  });

  it("buildSpecTags 去重合并派生标签且不超过 20 个", () => {
    const tags = buildSpecTags(validSpecs, ["法兰", "DN65"]);
    expect(tags).toContain("法兰");
    expect(tags).toContain("PN16");
    expect(tags).toContain("HG/T20592-2009");
    expect(tags.filter((t) => t === "DN65")).toHaveLength(1);
    expect(tags.length).toBeLessThanOrEqual(20);
    const manyBase = Array.from({ length: 20 }, (_, i) => `tag${i}`);
    expect(buildSpecTags(validSpecs, manyBase)).toHaveLength(20);
  });
});
