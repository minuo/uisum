import { describe, expect, it } from "vitest";
import {
  AdminApiError,
  assertAdminResponseOk,
  extractExistingAsset,
  formatAdminHttpError,
  readAdminJson,
} from "../src/lib/admin-client-error";

describe("后台 API 错误可读化", () => {
  it("空响应体 HTTP 500 不再显示 500: HTTP 500，而是给出中文原因与排查指引", () => {
    const text = formatAdminHttpError(500, {}, "");
    expect(text).not.toContain("500: HTTP 500");
    expect(text).toContain("服务器内部处理异常");
    expect(text).toContain("HTTP 500");
    expect(text).toContain("pnpm start");
  });

  it("非 JSON 的 500 文本不会拼成重复 HTTP 500，HTML 错误页不直接塞进文案", () => {
    const text = formatAdminHttpError(500, { __rawText: "upstream closed connection" }, "upstream closed connection");
    expect(text).toContain("upstream closed connection");
    expect(text).not.toContain("500: HTTP 500");
    const htmlText = formatAdminHttpError(502, { __rawText: "<html><body>Bad Gateway</body></html>" }, "<html><body>Bad Gateway</body></html>");
    expect(htmlText).not.toContain("<html>");
  });

  it("优先使用服务端中文 message 并附带错误码，SLUG_CONFLICT 提取冲突资源详情", () => {
    const payload = {
      error: {
        code: "SLUG_CONFLICT",
        message: "URL slug「dn65-ball-valve-pn16」已被现有资源 #76 占用，不能重复新建。",
        request_id: "12345678-abcd-efgh",
        details: { existing_asset: { asset_id: 76, slug: "dn65-ball-valve-pn16", title: "DN65 球阀", status: "published" } },
      },
    };
    const text = formatAdminHttpError(409, payload);
    expect(text).toContain("已被现有资源 #76 占用");
    expect(text).toContain("[SLUG_CONFLICT]");
    expect(text).toContain("请求编号 12345678");
    expect(extractExistingAsset(payload)).toEqual({
      asset_id: 76, slug: "dn65-ball-valve-pn16", title: "DN65 球阀", status: "published",
    });
  });

  it("服务端 message 恰好是 HTTP 500 时回退到状态码解释文案", () => {
    const text = formatAdminHttpError(500, { error: { code: 500, message: "HTTP 500" } });
    expect(text).toContain("服务器内部处理异常");
    expect(text).not.toBe("500: HTTP 500");
  });

  it("常见鉴权/状态码均给出中文解释", () => {
    expect(formatAdminHttpError(401, {})).toContain("登录状态已失效");
    expect(formatAdminHttpError(403, {})).toContain("IP 在后台白名单");
    expect(formatAdminHttpError(413, {})).toContain("50 MB");
  });

  it("readAdminJson + assertAdminResponseOk 抛出携带 existingAsset 的 AdminApiError", async () => {
    const res = new Response(JSON.stringify({
      error: { code: "SLUG_CONFLICT", message: "slug 重复", details: { existing_asset: { asset_id: 9, slug: "demo-slug", title: "Demo", status: "draft" } } },
    }), { status: 409 });
    const data = await readAdminJson(res);
    expect(() => assertAdminResponseOk(res, data)).toThrow(AdminApiError);
    try {
      assertAdminResponseOk(res, data);
    } catch (e) {
      expect(e).toBeInstanceOf(AdminApiError);
      const err = e as AdminApiError;
      expect(err.status).toBe(409);
      expect(err.code).toBe("SLUG_CONFLICT");
      expect(err.existingAsset?.asset_id).toBe(9);
      expect(err.existingAsset?.status).toBe("draft");
    }
  });

  it("空 body 的 500 Response 经解析后抛出可读 AdminApiError", async () => {
    const res = new Response("", { status: 500 });
    const data = await readAdminJson(res);
    let thrown: unknown;
    try {
      assertAdminResponseOk(res, data);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(AdminApiError);
    expect((thrown as Error).message).not.toBe("500: HTTP 500");
    expect((thrown as Error).message).toContain("服务器内部处理异常");
  });
});
