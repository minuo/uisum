import { z } from "zod";
import { ADMIN_CSRF_COOKIE, ADMIN_TOKEN_COOKIE, authorizeAdmin } from "@/lib/admin-auth";
import { apiError, apiOk, withApiErrorBoundary } from "@/lib/http";

export const dynamic = "force-dynamic";

const schema = z.object({
  token: z.string().min(1),
  csrf_token: z.string().min(1),
});

// 登录：服务端校验 IP 白名单 + Token + CSRF 后写入 httpOnly Cookie，前端不持久化明文令牌。
export const POST = withApiErrorBoundary(async (request: Request) => {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError(request, 400, "INVALID_PARAM", "请求体不是合法 JSON");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return apiError(request, 400, "INVALID_PARAM", "令牌不能为空");

  const probeHeaders = new Headers(request.headers);
  probeHeaders.set("authorization", `Bearer ${parsed.data.token}`);
  probeHeaders.set("x-csrf-token", parsed.data.csrf_token);
  const denied = authorizeAdmin(new Request(request.url, { headers: probeHeaders }));
  if (denied) return denied;

  const response = apiOk(request, { authenticated: true });
  const cookieOptions = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: new URL(request.url).protocol === "https:",
    path: "/",
    maxAge: 12 * 3600,
  };
  response.cookies.set(ADMIN_TOKEN_COOKIE, parsed.data.token, cookieOptions);
  response.cookies.set(ADMIN_CSRF_COOKIE, parsed.data.csrf_token, cookieOptions);
  response.headers.set("Cache-Control", "no-store");
  return response;

});

// 检查当前 Cookie 会话是否有效（由中间件注入请求头）
export const GET = withApiErrorBoundary(async (request: Request) => {
  const denied = authorizeAdmin(request);
  if (denied) return denied;
  return apiOk(request, { authenticated: true });

});

export const DELETE = withApiErrorBoundary(async (request: Request) => {
  const response = apiOk(request, { authenticated: false });
  response.cookies.set(ADMIN_TOKEN_COOKIE, "", { path: "/", maxAge: 0 });
  response.cookies.set(ADMIN_CSRF_COOKIE, "", { path: "/", maxAge: 0 });
  return response;

});
