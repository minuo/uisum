import { describe, expect, it } from "vitest";
import { categoryBrowseHref } from "../src/lib/browse-url";
import {
  compareSpecValues,
  computeSpecFacets,
  parseNominalSizeParam,
  parsePressureRatingParam,
} from "../src/lib/spec-facets";

function row(pn?: string, ns?: string) {
  if (!pn && !ns) return { meta: {} };
  return {
    meta: {
      specs: {
        standard_code: "HG/T 20592-2009",
        ...(pn ? { pressure_rating: pn } : {}),
        ...(ns ? { nominal_size: ns } : {}),
      },
    },
  };
}

describe("分类页规格 facet（pn / size）", () => {
  it("白名单参数解析拒绝注入与非法格式", () => {
    expect(parsePressureRatingParam("PN16")).toBe("PN16");
    expect(parsePressureRatingParam(" PN25 ")).toBe("PN25");
    expect(parsePressureRatingParam("pn16")).toBe("");
    expect(parsePressureRatingParam("PN16' OR 1=1--")).toBe("");
    expect(parsePressureRatingParam(["PN16"])).toBe("");
    expect(parseNominalSizeParam("DN50")).toBe("DN50");
    expect(parseNominalSizeParam("M12")).toBe("M12");
    expect(parseNominalSizeParam("6204")).toBe("6204");
    expect(parseNominalSizeParam("DN50; DROP TABLE")).toBe("");
  });

  it("交叉计数：选中 PN16 后压力候选仍保留 PN10/PN25，尺寸候选只剩 PN16 下的尺寸与数量", () => {
    const rows = [
      row("PN10", "DN50"), row("PN10", "DN50"), row("PN10", "DN80"),
      row("PN16", "DN50"), row("PN16", "DN100"),
      row("PN25", "DN100"),
    ];
    const f = computeSpecFacets(rows, { pressureRating: "PN16", nominalSize: "" });
    expect(f.showPressure).toBe(true);
    expect(f.pressureOptions).toEqual([
      { value: "PN10", count: 3 },
      { value: "PN16", count: 2 },
      { value: "PN25", count: 1 },
    ]);
    expect(f.sizeOptions).toEqual([
      { value: "DN50", count: 1 },
      { value: "DN100", count: 1 },
    ]);

    const f2 = computeSpecFacets(rows, { pressureRating: "PN16", nominalSize: "DN100" });
    // 选了 size=DN100 后，压力候选计数基于 size=DN100 子集（PN16 仅 1、PN25 1、PN10 0 不显示）
    expect(f2.pressureOptions).toEqual([
      { value: "PN16", count: 1 },
      { value: "PN25", count: 1 },
    ]);
  });

  it("自然排序 DN10 < DN50 < DN100、M8 < M12，无规格或单值分类不显示冗余规格栏", () => {
    const sorted = ["DN100", "M12", "DN50", "M8", "DN10"].sort(compareSpecValues);
    expect(sorted).toEqual(["M8", "DN10", "M12", "DN50", "DN100"]);
    const single = computeSpecFacets([row("PN16", "DN50")], {});
    expect(single.showPressure).toBe(false);
    expect(single.showSize).toBe(false);
    const none = computeSpecFacets([{ meta: {} }], {});
    expect(none.showPressure).toBe(false);
    expect(none.showSize).toBe(false);
  });

  it("categoryBrowseHref 组合 pn/size 并在翻页与切换格式时保留", () => {
    expect(categoryBrowseHref("mechanical/flanges", { pressureRating: "PN16", nominalSize: "DN50" })).toBe(
      "/categories/mechanical/flanges/?pn=PN16&size=DN50",
    );
    expect(categoryBrowseHref("mechanical/flanges", { pressureRating: "PN25", format: "STL", page: 2 })).toBe(
      "/categories/mechanical/flanges/page/2/?format=stl&pn=PN25",
    );
    // 兼容旧调用：不传新参数时 URL 完全不变
    expect(categoryBrowseHref("mechanical/flanges", { format: "stl", q: "法兰" })).toBe(
      "/categories/mechanical/flanges/?format=stl&q=%E6%B3%95%E5%85%B0",
    );
  });
});
