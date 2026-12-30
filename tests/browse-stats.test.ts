import { describe, expect, it } from "vitest";
import {
  buildQueryString,
  categoryBrowseHref,
  formatBrowseHref,
  homeBrowseHref,
  parsePageParam,
} from "../src/lib/browse-url";
import { fillDailySeries, recentUtcDayKeys, utcDayKey } from "../src/lib/daily-series";

describe("前台浏览 URL 构造", () => {
  it("buildQueryString 忽略空值并正确编码中文与特殊字符", () => {
    expect(buildQueryString([["q", " 法兰 PN10 "], ["format", ""], ["page", undefined]])).toBe("?q=%E6%B3%95%E5%85%B0%20PN10");
    expect(buildQueryString([["q", "a&b=c"]])).toBe("?q=a%26b%3Dc");
  });

  it("homeBrowseHref 在第 1 页与无筛选时收敛到 /，page>1 保留 category/q/format", () => {
    expect(homeBrowseHref({})).toBe("/");
    expect(homeBrowseHref({ page: 1 })).toBe("/");
    expect(homeBrowseHref({ q: "DN65", format: "STL", page: 2 })).toBe("/?q=DN65&format=stl&page=2");
    expect(homeBrowseHref({ q: "", page: 3 })).toBe("/?page=3");
    expect(homeBrowseHref({ category: "mechanical/flanges" })).toBe("/?category=mechanical%2Fflanges");
    expect(homeBrowseHref({ category: "mechanical/valves", q: "DN65", format: "STEP", page: 2 })).toBe(
      "/?category=mechanical%2Fvalves&q=DN65&format=step&page=2",
    );
    // 清除分类但保留其他条件
    expect(homeBrowseHref({ category: "", q: "DN65", format: "stl" })).toBe("/?q=DN65&format=stl");
  });

  it("categoryBrowseHref 第 1 页走基础路径，第 N 页走路径分页并保留筛选", () => {
    expect(categoryBrowseHref("mechanical/flanges", {})).toBe("/categories/mechanical/flanges/");
    expect(categoryBrowseHref("mechanical/flanges", { page: 1, format: "stl" })).toBe("/categories/mechanical/flanges/?format=stl");
    expect(categoryBrowseHref("mechanical/flanges", { page: 2, q: "PN10" })).toBe(
      `/categories/mechanical/flanges/page/2/?q=PN10`,
    );
  });

  it("formatBrowseHref 分页与 q 参数拼接", () => {
    expect(formatBrowseHref("STL", {})).toBe("/formats/stl/");
    expect(formatBrowseHref("stl", { q: "螺母", page: 2 })).toBe(
      `/formats/stl/?q=${encodeURIComponent("螺母")}&page=2`,
    );
  });

  it("parsePageParam 只接受正整数并兜底为 1", () => {
    expect(parsePageParam("3")).toBe(3);
    expect(parsePageParam("0")).toBe(1);
    expect(parsePageParam("-2")).toBe(1);
    expect(parsePageParam("abc")).toBe(1);
    expect(parsePageParam(["2", "3"])).toBe(1);
    expect(parsePageParam(undefined)).toBe(1);
  });
});

describe("看板 UTC 日序列填充", () => {
  const end = new Date("2026-12-30T20:15:00.000Z");

  it("utcDayKey 与 recentUtcDayKeys 按 UTC 日期连续递增", () => {
    expect(utcDayKey(end)).toBe("2026-12-30");
    const keys = recentUtcDayKeys(3, end);
    expect(keys).toEqual(["2026-12-28", "2026-12-29", "2026-12-30"]);
  });

  it("fillDailySeries 对缺失日期补零、保留已有计数且长度等于 days", () => {
    const series = fillDailySeries({ "2026-12-29": 7, "2026-12-30": 3 }, 4, end);
    expect(series).toEqual([
      { date: "2026-12-27", count: 0 },
      { date: "2026-12-28", count: 0 },
      { date: "2026-12-29", count: 7 },
      { date: "2026-12-30", count: 3 },
    ]);
  });
});
