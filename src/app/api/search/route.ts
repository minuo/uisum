import { apiError, apiOk } from "@/lib/http";
import { queryPublicAssets } from "@/lib/search";

export const dynamic = "force-dynamic";

const FORMAT_PATTERN = /^[a-z0-9]{1,12}$/;

export async function GET(request: Request) {
  const url = new URL(request.url);
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 100);
  const format = (url.searchParams.get("format") ?? "").trim().toLowerCase();
  if (format && !FORMAT_PATTERN.test(format)) {
    return apiError(request, 400, "INVALID_PARAM", "format 格式非法");
  }
  const takeRaw = Number(url.searchParams.get("take") ?? "24");
  const take = Number.isFinite(takeRaw) ? Math.min(Math.max(Math.floor(takeRaw), 1), 60) : 24;

  const { items, total } = await queryPublicAssets({ q, format, take });
  return apiOk(request, {
    q,
    format: format || null,
    total,
    items: items.map((item) => ({
      slug: item.slug,
      title: item.title,
      summary: item.summary,
      kind: item.kind,
      url: `/assets/${item.slug}/`,
      published_at: item.publishedAt,
    })),
  });
}
