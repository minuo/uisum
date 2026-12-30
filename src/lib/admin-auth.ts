import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { env } from "./env";
import { apiError } from "./http";

export const ADMIN_TOKEN_COOKIE = "admin_token";
export const ADMIN_CSRF_COOKIE = "admin_csrf";

function equalSecret(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export function clientIp(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    ?? request.headers.get("x-real-ip")
    ?? "127.0.0.1";
}

// B4-04 §4.1：Admin 与公网隔离；IP 白名单 + 令牌 + CSRF 头。
export function authorizeAdmin(request: Request): NextResponse | null {
  const ip = clientIp(request).replace(/^::ffff:/, "");
  const allowed = env.ADMIN_IP_ALLOWLIST.split(",").map((s) => s.trim()).filter(Boolean);
  if (!allowed.includes(ip)) {
    return apiError(request, 403, "ADMIN_FORBIDDEN", "Admin IP 不在白名单内");
  }
  const bearer = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const csrf = request.headers.get("x-csrf-token") ?? "";
  if (!equalSecret(bearer, env.ADMIN_API_TOKEN) || !equalSecret(csrf, env.ADMIN_CSRF_TOKEN)) {
    return apiError(request, 401, "ADMIN_UNAUTHORIZED", "Admin 鉴权失败");
  }
  return null;
}
