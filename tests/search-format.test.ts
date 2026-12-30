import { describe, expect, it } from "vitest";
import { activeLandingFormats, escapeLikePattern, tokenizeSearchQuery } from "../src/lib/search-tokens";

describe("多关键词搜索分词", () => {
  it("按空白、全角空格与中英文标点切分，保留 HG/T 与 PL-RF 内部符号", () => {
    expect(tokenizeSearchQuery("DN65 法兰")).toEqual(["DN65", "法兰"]);
    expect(tokenizeSearchQuery("  PN16\u3000DN65, 法兰；HG/T  PL-RF ")).toEqual(["PN16", "DN65", "法兰", "HG/T", "PL-RF"]);
    expect(tokenizeSearchQuery("GB/T 6170")).toEqual(["GB/T", "6170"]);
  });

  it("去重、忽略空串并限制词数与单词长度", () => {
    expect(tokenizeSearchQuery("")).toEqual([]);
    expect(tokenizeSearchQuery("   ")).toEqual([]);
    expect(tokenizeSearchQuery("DN65 dn65 DN65 法兰")).toEqual(["DN65", "dn65", "法兰"]);
    expect(tokenizeSearchQuery("a b c d e f g h i j k")).toEqual(["a", "b", "c", "d", "e", "f", "g", "h"]);
    expect(tokenizeSearchQuery("x".repeat(80))[0]).toHaveLength(40);
  });

  it("escapeLikePattern 转义 LIKE 通配符", () => {
    expect(escapeLikePattern("100%_a\\b")).toBe("100\\%\\_a\\\\b");
    expect(escapeLikePattern("DN65")).toBe("DN65");
  });
});

describe("格式导航与落地页供给对齐", () => {
  it("只返回白名单内且 count>0 的格式，保持排序并去重", () => {
    const counts = [
      { format: "stl", count: 22 },
      { format: "step", count: 0 },
      { format: "obj", count: 1 },
      { format: "fbx", count: 3 },
      { format: "STL", count: 5 },
    ];
    expect(activeLandingFormats(counts, ["step", "stl", "dxf", "obj"])).toEqual(["stl", "obj"]);
    expect(activeLandingFormats([], ["stl", "obj"])).toEqual([]);
  });
});
