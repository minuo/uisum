import { apiError } from "@/lib/http";
import { redis } from "@/lib/rate-limit";
import { recordAffiliateClick } from "@/lib/affiliate-stats";

export const dynamic = "force-dynamic";

interface ChannelConfig {
  target_url_template: string;
  partner_tag: string;
}

// B4-04 §3：联盟跳转只查 Redis KV（go:channel:<id>），不查询业务库；组装参数集中在服务端。
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!/^[a-z0-9-]{1,40}$/.test(id)) return apiError(request, 404, "CHANNEL_NOT_FOUND", "未知联盟渠道");

  let raw: string | null = null;
  try {
    raw = await redis.get(`go:channel:${id}`);
  } catch (error) {
    console.error("[go] Redis 不可用", error);
    return apiError(request, 503, "CHANNEL_UNAVAILABLE", "跳转服务暂不可用");
  }
  if (!raw) return apiError(request, 404, "CHANNEL_NOT_FOUND", "未知联盟渠道");

  let targetUrl: URL;
  try {
    const config = JSON.parse(raw) as ChannelConfig;
    const target = String(config.target_url_template ?? "").replace("{tag}", encodeURIComponent(String(config.partner_tag ?? "")));
    targetUrl = new URL(target);
  } catch {
    return apiError(request, 502, "CHANNEL_CONFIG_INVALID", "联盟渠道配置无效");
  }
  if (targetUrl.protocol !== "https:" && targetUrl.protocol !== "http:") {
    return apiError(request, 502, "CHANNEL_CONFIG_INVALID", "联盟目标仅允许 http/https");
  }

  // 仅写 Redis 计数，不查业务库；内部已捕获异常，不影响跳转。
  await recordAffiliateClick(id);

  return new Response(null, {
    status: 302,
    headers: {
      Location: targetUrl.toString(),
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
