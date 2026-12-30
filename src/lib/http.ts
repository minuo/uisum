import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";

export const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
} as const;

export function getRequestId(request: Request): string {
  return request.headers.get("x-request-id") ?? randomUUID();
}

export function apiError(
  request: Request,
  status: number,
  code: string,
  message: string,
  headers?: Record<string, string>,
  details?: Record<string, unknown>,
): NextResponse {
  const requestId = getRequestId(request);
  return NextResponse.json(
    { error: { code, message, ...(details ? { details } : {}), request_id: requestId } },
    {
      status,
      headers: { ...NO_STORE_HEADERS, "X-Request-Id": requestId, ...headers },
    },
  );
}

// 未捕获异常的统一 JSON 兜底：避免 Next.js 生产模式返回空响应体 500，让后台只能看到「500: HTTP 500」。
export function apiUnexpectedError(request: Request, error: unknown): NextResponse {
  const requestId = getRequestId(request);
  console.error(`[api-unhandled] request_id=${requestId} method=${request.method} url=${request.url}`, error);
  const rawSummary = error instanceof Error ? error.message.split("\n")[0]?.trim() ?? "" : String(error ?? "").slice(0, 120);
  const safeSummary = rawSummary.replace(/["\\]/g, " ").slice(0, 180);
  return apiError(
    request,
    500,
    "INTERNAL_ERROR",
    `服务器内部处理异常，本次请求未完成${safeSummary ? `：${safeSummary}` : ""}。请重试；若持续出现，请按请求编号（request_id）查看服务端日志。`,
    { "X-Request-Id": requestId },
  );
}

export function withApiErrorBoundary<A extends unknown[]>(
  handler: (...args: A) => Promise<Response>,
): (...args: A) => Promise<Response> {
  return async (...args: A) => {
    try {
      return await handler(...args);
    } catch (error) {
      // Next.js 内部控制流异常（redirect / notFound）继续抛出
      if (typeof error === "object" && error !== null && "digest" in error && String((error as { digest?: unknown }).digest).startsWith("NEXT_")) {
        throw error;
      }
      const request = args[0] instanceof Request ? args[0] : new Request("http://localhost/api/admin");
      return apiUnexpectedError(request, error);
    }
  };
}

function toJsonSafe(value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value, (_key, v: unknown) => (typeof v === "bigint" ? Number(v) : v)),
  );
}

export function apiOk(request: Request, data: unknown, status = 200): NextResponse {
  return NextResponse.json(toJsonSafe(data), {
    status,
    headers: { ...NO_STORE_HEADERS, "X-Request-Id": getRequestId(request) },
  });
}
