import { NextResponse, type NextRequest } from "next/server";

const COOKIE = "subject_id";
const PATTERN = /^anon:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ADMIN_TOKEN_COOKIE = "admin_token";
const ADMIN_CSRF_COOKIE = "admin_csrf";

// B4-04 §1.1：匿名主体在边缘签发，主机作用域，禁止 .uisum.com。
// /admin 网页后台使用 httpOnly Cookie 会话：在边缘把 Cookie 转成 Authorization / X-CSRF-Token 请求头，
// 原 Admin API 的 IP 白名单 + 令牌 + CSRF 校验逻辑保持不变。
export function middleware(request: NextRequest) {
  const requestHeaders = new Headers(request.headers);

  if (request.nextUrl.pathname.startsWith("/api/admin/")) {
    const token = request.cookies.get(ADMIN_TOKEN_COOKIE)?.value;
    const csrf = request.cookies.get(ADMIN_CSRF_COOKIE)?.value;
    if (token && csrf) {
      requestHeaders.set("authorization", `Bearer ${token}`);
      requestHeaders.set("x-csrf-token", csrf);
    }
  }

  const existing = request.cookies.get(COOKIE)?.value;
  const hasValidSubject = Boolean(existing && PATTERN.test(existing));

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  if (!hasValidSubject) {
    response.cookies.set(COOKIE, `anon:${crypto.randomUUID()}`, {
      httpOnly: true,
      sameSite: "lax",
      secure: request.nextUrl.protocol === "https:",
      path: "/",
      maxAge: 31536000,
    });
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
