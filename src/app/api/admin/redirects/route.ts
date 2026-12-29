import { z } from "zod";
import { authorizeAdmin } from "@/lib/admin-auth";
import { apiError, apiOk } from "@/lib/http";
import { prisma, toJsonId } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const schema = z.object({
  from_path: z.string().startsWith("/").refine((s) => !s.includes("*") && !s.includes("?"), "禁止通配与查询参数"),
  to_path: z.string().startsWith("/"),
  note: z.string().max(200).optional(),
});

// B4-04 §4.3：登记 301 映射；目标页必须 200，写入前由调用方/脚本验证。
export async function POST(request: Request) {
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

  const row = await prisma.urlRedirect.create({
    data: {
      fromPath: parsed.data.from_path,
      toPath: parsed.data.to_path,
      note: parsed.data.note,
    },
  });
  return apiOk(request, { id: toJsonId(row.id), from_path: row.fromPath, to_path: row.toPath, http_status: row.httpStatus }, 201);
}
