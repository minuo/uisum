import { apiError, apiOk } from "@/lib/http";
import { searchPublishedAssets } from "@/lib/search";

export const dynamic = "force-dynamic";

const FORMAT_PATTERN = /^[a-z0-9]{1,12}$/;

export async function GET(request: Request) {
  const url = new URL(request.url);
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 100);
  const format = url.searchParams.get("format") ?? "";
  if (format && !FORMAT_PATTERN.test(format)) {
    return apiError(request, 400, "INVALID_PARAM", "format 格式非法");
  }

  const items = await searchPublishedAssets({ q, format, take: 24 });
  return apiOk(request, {
    q,
    format: format || null,
    total: items.length,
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
