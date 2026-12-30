import { z } from "zod";
import { apiError, apiOk } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { clientIp } from "@/lib/admin-auth";
import { checkTakedownRateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const REASON_CODES = ["copyright", "trademark", "patent", "privacy", "other"] as const;

const schema = z.object({
  target_url: z.string().trim().min(2).max(500),
  complainant_name: z.string().trim().min(2).max(80),
  complainant_email: z.string().trim().email().max(160),
  reason_code: z.enum(REASON_CODES),
  description: z.string().trim().min(20).max(2000),
  evidence_url: z.string().trim().max(500).optional().or(z.literal("")),
  // 蜜罐字段：正常用户不可见不填写，机器人填写后静默丢弃。
  website: z.string().max(200).optional(),
});

function extractSlug(target: string): string | null {
  const trimmed = target.trim();
  const fromPath = trimmed.match(/\/assets\/([a-z0-9]+(?:-[a-z0-9]+)*)\/?/);
  if (fromPath?.[1]) return fromPath[1];
  if (/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(trimmed)) return trimmed;
  return null;
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError(request, 400, "INVALID_PARAM", "请求体必须是合法 JSON");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return apiError(request, 400, "INVALID_PARAM", "请完整填写投诉信息：描述需 20–2000 字，邮箱格式须正确");
  }
  const input = parsed.data;

  // 蜜罐命中：返回通用成功但不入库，不提示机器人原因。
  if (input.website) {
    return apiOk(request, { received: true, ticket_id: 0 });
  }

  if (input.evidence_url && !/^https?:\/\//i.test(input.evidence_url)) {
    return apiError(request, 400, "INVALID_PARAM", "权属证明链接须以 http:// 或 https:// 开头");
  }

  try {
    const limit = await checkTakedownRateLimit(clientIp(request));
    if (!limit.allowed) {
      return apiError(request, 429, "RATE_LIMITED", "提交过于频繁，请稍后再试", {
        "Retry-After": String(limit.retryAfter),
      });
    }
  } catch (error) {
    console.error("[takedown] Redis 不可用", error);
    return apiError(request, 503, "RATE_LIMIT_UNAVAILABLE", "投诉通道暂不可用，请稍后重试");
  }

  const slug = extractSlug(input.target_url);
  const asset = slug
    ? await prisma.asset.findUnique({ where: { slug }, select: { id: true, slug: true } })
    : null;

  const row = await prisma.takedownRequest.create({
    data: {
      assetId: asset?.id ?? null,
      assetSlug: asset?.slug ?? slug,
      targetUrl: input.target_url,
      complainantName: input.complainant_name,
      complainantEmail: input.complainant_email.toLowerCase(),
      reasonCode: input.reason_code,
      description: input.description,
      evidenceUrl: input.evidence_url || null,
      status: "pending",
    },
    select: { id: true },
  });

  // 对外只回执编号，不泄露目标资源是否存在或当前内部状态。
  return apiOk(request, { received: true, ticket_id: Number(row.id) });
}
