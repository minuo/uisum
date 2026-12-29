import { NextResponse, type NextRequest } from "next/server";

const COOKIE = "subject_id";
const PATTERN = /^anon:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// B4-04 §1.1：匿名主体在边缘签发，主机作用域，禁止 .uisum.com。
export function middleware(request: NextRequest) {
  const existing = request.cookies.get(COOKIE)?.value;
  if (existing && PATTERN.test(existing)) return NextResponse.next();

  const response = NextResponse.next();
  response.cookies.set(COOKIE, `anon:${crypto.randomUUID()}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 31536000,
  });
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
