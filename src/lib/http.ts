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
): NextResponse {
  const requestId = getRequestId(request);
  return NextResponse.json(
    { error: { code, message, request_id: requestId } },
    {
      status,
      headers: { ...NO_STORE_HEADERS, "X-Request-Id": requestId, ...headers },
    },
  );
}

export function apiOk(request: Request, data: unknown, status = 200): NextResponse {
  return NextResponse.json(data, {
    status,
    headers: { ...NO_STORE_HEADERS, "X-Request-Id": getRequestId(request) },
  });
}
