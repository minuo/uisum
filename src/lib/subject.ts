import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { prisma } from "./prisma";

export const SUBJECT_COOKIE = "subject_id";
const SUBJECT_PATTERN = /^anon:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function isValidSubjectId(value: string | undefined): value is string {
  return typeof value === "string" && SUBJECT_PATTERN.test(value);
}

export function newSubjectId(): string {
  return `anon:${randomUUID()}`;
}

export function readSubjectId(request: Request): string | null {
  const cookie = request.headers.get("cookie") ?? "";
  for (const part of cookie.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SUBJECT_COOKIE) {
      const value = decodeURIComponent(rest.join("="));
      return isValidSubjectId(value) ? value : null;
    }
  }
  return null;
}

// 严格只认 Cookie，绝不信任请求体或查询参数中的 subject_id（B4-04 §1.1）。
export function setSubjectCookie(response: NextResponse, subjectId: string): void {
  // 主机作用域，禁止 .uisum.com；生产环境由 HTTPS 传输。
  response.cookies.set(SUBJECT_COOKIE, subjectId, {
    httpOnly: true,
    sameSite: "lax",
    // 与 middleware 一致：按部署站点协议决定，避免本地 HTTP + production build 时 Cookie 被浏览器丢弃。
    secure: (process.env.PUBLIC_BASE_URL ?? "").startsWith("https://"),
    path: "/",
    maxAge: 31536000,
  });
}

// P0 首次落库自映射；P2 轻账号上线后把 canonical_subject_id 指向 usr:xxx。
export async function ensureSubjectAlias(subjectId: string): Promise<void> {
  await prisma.subjectAlias.upsert({
    where: { aliasId: subjectId },
    create: { aliasId: subjectId, canonicalSubjectId: subjectId },
    update: {},
  });
}
