import { z } from "zod";
import { authorizeAdmin } from "@/lib/admin-auth";
import { apiError, apiOk, withApiErrorBoundary } from "@/lib/http";
import { prisma, toJsonId } from "@/lib/prisma";

export const dynamic = "force-dynamic";

function normalizePagePath(p: string): string {
  if (p === "/" || /\.[a-z0-9]{2,5}$/i.test(p)) return p;
  return p.endsWith("/") ? p : `${p}/`;
}

const schema = z.object({
  from_path: z
    .string()
    .startsWith("/")
    .refine((s) => !s.includes("*") && !s.includes("?") && !s.includes("..") && !s.startsWith("/api/"), "禁止通配、查询参数、.. 或 /api/ 路径")
    .transform(normalizePagePath),
  to_path: z
    .string()
    .refine((s) => s.startsWith("/") || /^https?:\/\//i.test(s), "目标须为站内绝对路径或 http(s) URL")
    .refine((s) => !s.includes("..") && !s.startsWith("//"), "非法目标地址")
    .transform((s) => (s.startsWith("/") ? normalizePagePath(s) : s)),
  note: z.string().max(200).optional(),
}).refine((v) => v.from_path !== v.to_path, { message: "源路径与目标路径不能相同（防自循环）" });

export const GET = withApiErrorBoundary(async (request: Request) => {
  const denied = authorizeAdmin(request);
  if (denied) return denied;
  const rows = await prisma.urlRedirect.findMany({ orderBy: { id: "desc" }, take: 200 });
  return apiOk(request, {
    items: rows.map((r) => ({
      id: toJsonId(r.id),
      from_path: r.fromPath,
      to_path: r.toPath,
      http_status: r.httpStatus,
      note: r.note,
    })),
  });

});

// B4-04 §4.3：登记 301 映射；未匹配现有路由的旧 URL 由 src/app/[...slug]/route.ts 查询本表返回 301。
export const POST = withApiErrorBoundary(async (request: Request) => {
  const denied = authorizeAdmin(request);
  if (denied) return denied;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError(request, 400, "INVALID_PARAM", "请求体不是合法 JSON");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return apiError(request, 400, "INVALID_PARAM", parsed.error.issues.map((i) => i.message).join("; "));

  try {
    const row = await prisma.urlRedirect.create({
      data: {
        fromPath: parsed.data.from_path,
        toPath: parsed.data.to_path,
        note: parsed.data.note,
      },
    });
    return apiOk(request, { id: toJsonId(row.id), from_path: row.fromPath, to_path: row.toPath, http_status: row.httpStatus }, 201);
  } catch {
    return apiError(request, 409, "REDIRECT_CONFLICT", "from_path 已存在或违反约束");
  }

});
