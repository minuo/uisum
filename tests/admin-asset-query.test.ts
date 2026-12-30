import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown; [k: string]: unknown }) =>
    createElement("a", { href, ...rest }, children as never),
}));
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import {
  DEFAULT_ADMIN_ASSET_QUERY,
  adminPaginationWindow,
  buildAdminAssetBaseWhere,
  buildAdminAssetListParams,
  parseAdminAssetQuery,
} from "../src/lib/admin-asset-query";
import { categoryBrowseHref, homeBrowseHref } from "../src/lib/browse-url";
import { Pagination } from "../src/components/browse-filters";

describe("后台资源列表查询参数", () => {
  it("默认条件与复杂条件在构造与解析间往返一致", () => {
    const def = parseAdminAssetQuery(buildAdminAssetListParams(DEFAULT_ADMIN_ASSET_QUERY));
    expect(def).toEqual({ status: "", exactSlug: "", category: "", q: "", issue: false, page: 1, limit: 20 });

    const complex = { status: "published", category: "mechanical/valves", q: "DN65", issue: true, page: 3, limit: 50 };
    const parsed = parseAdminAssetQuery(buildAdminAssetListParams(complex));
    expect(parsed).toMatchObject(complex);
  });

  it("非法 status/page/limit 安全收敛，limit 上限 200", () => {
    const p = new URLSearchParams({ status: "deleted", page: "-4", limit: "9999" });
    const parsed = parseAdminAssetQuery(p);
    expect(parsed.status).toBe("");
    expect(parsed.page).toBe(1);
    expect(parsed.limit).toBe(200);
    expect(parseAdminAssetQuery(new URLSearchParams({ limit: "abc" })).limit).toBe(20);
  });

  it("分类筛选使用 slug = category 或 category/ 前缀子树，不误伤同名前缀分类", () => {
    const where = buildAdminAssetBaseWhere({ status: "published", exactSlug: "", category: "mechanical", q: "" });
    expect(JSON.stringify(where, (_, v) => (typeof v === "bigint" ? String(v) : v))).toContain('"startsWith":"mechanical/"');
    expect(JSON.stringify(where)).not.toContain('"startsWith":"mechanical"');
  });

  it("搜索 #76 或纯数字 76 支持按 ID 精确命中，普通关键词只匹配标题与 slug", () => {
    for (const q of ["#76", "76"]) {
      const w = buildAdminAssetBaseWhere({ status: "", exactSlug: "", category: "", q });
      const json = JSON.stringify(w, (_, v) => (typeof v === "bigint" ? v.toString() : v));
      expect(json).toContain('"id":"76"');
    }
    const normal = JSON.stringify(buildAdminAssetBaseWhere({ status: "", exactSlug: "", category: "", q: "flange" }));
    expect(normal).not.toContain('"id"');
  });

  it("adminPaginationWindow 始终包含首尾页与当前页邻页并折叠远端页码", () => {
    expect(adminPaginationWindow(1, 1)).toEqual([1]);
    expect(adminPaginationWindow(1, 10)).toEqual([1, 2, 3, "ellipsis", 10]);
    expect(adminPaginationWindow(6, 12)).toEqual([1, "ellipsis", 4, 5, 6, 7, 8, "ellipsis", 12]);
  });
});

describe("前台 Pagination 组件 SSR 触发条件", () => {
  it("仅 1 页时不渲染分页条，超过 1 页时输出正确 href 与 aria-current", () => {
    const onePage = renderToStaticMarkup(createElement(Pagination, { page: 1, totalPages: 1, makeHref: (p) => homeBrowseHref({ page: p }) }));
    expect(onePage).toBe("");

    const twoPages = renderToStaticMarkup(createElement(Pagination, {
      page: 1,
      totalPages: 2,
      makeHref: (p) => homeBrowseHref({ category: "mechanical/valves", format: "stl", page: p }),
    }));
    expect(twoPages).toContain('aria-label="分页导航"');
    expect(twoPages).toContain('aria-current="page"');
    expect(twoPages).toContain('href="/?category=mechanical%2Fvalves&amp;format=stl&amp;page=2"');

    const catPage = renderToStaticMarkup(createElement(Pagination, {
      page: 1,
      totalPages: 3,
      makeHref: (p) => categoryBrowseHref("mechanical", { page: p }),
    }));
    expect(catPage).toContain('href="/categories/mechanical/page/2/"');
  });
});
