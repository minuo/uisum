import { apiError } from "@/lib/http";
import { redis } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

interface ChannelConfig {
  target_url_template: string;
  partner_tag: string;
}

// B4-04 §3：联盟跳转只查 Redis KV，不查询业务库；组装参数集中在服务端。
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!/^[a-z0-9-]{1,40}$/.test(id)) return apiError(request, 404, "CHANNEL_NOT_FOUND", "未知联盟渠道");

  let raw: string | null = null;
  try {
    raw = await redis.get(`go:channel:${id}`);
  } catch (error) {
    console.error("[go] Redis 不可用", error);
  }
  if (!raw) return apiError(request, 404, "CHANNEL_NOT_FOUND", "未知联盟渠道");

  const config = JSON.parse(raw) as ChannelConfig;
  const target = config.target_url_template.replace("{tag}", encodeURIComponent(config.partner_tag));
  return new Response(null, {
    status: 302,
    headers: {
      Location: target,
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
