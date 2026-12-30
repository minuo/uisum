import { env } from "./env";

export interface AffiliateChannel {
  id: string;
  title: string;
  desc: string;
}

// AFFILIATE_CHANNELS 格式：id:标题:描述;id2:标题2:描述2
// 仅声明在页面展示哪些渠道；跳转目标 URL 与 partner_tag 只存 Redis KV（go:channel:<id>）。
export function getAffiliateChannels(): AffiliateChannel[] {
  const raw = env.AFFILIATE_CHANNELS.trim();
  if (!raw) return [];
  const out: AffiliateChannel[] = [];
  for (const part of raw.split(";")) {
    const [id, title, desc] = part.split(":").map((s) => (s ?? "").trim());
    if (id && title && /^[a-z0-9-]{1,40}$/.test(id)) {
      out.push({ id, title, desc: desc ?? "" });
    }
  }
  return out;
}
