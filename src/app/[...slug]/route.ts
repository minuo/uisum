import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

// 未匹配现有静态/动态路由的兜底请求：查询 url_redirects 表执行页面级 301 迁移映射。
// 精确路由（/assets/...、/sitemap.xml 等）优先于本 catch-all，不会在此被拦截。
export async function GET(request: Request, context: { params: Promise<{ slug: string[] }> }) {
  const { slug } = await context.params;
  const rawPath = `/${(slug ?? []).join("/")}`;
  if (rawPath.startsWith("/api/") || rawPath.startsWith("/_next/")) {
    return new Response("Not Found", { status: 404, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
  }

  const withSlash = rawPath.endsWith("/") || /\.[a-z0-9]{2,5}$/i.test(rawPath) ? rawPath : `${rawPath}/`;
  const withoutSlash = withSlash !== "/" && withSlash.endsWith("/") ? withSlash.slice(0, -1) : withSlash;
  const candidates = [...new Set([rawPath, withSlash, withoutSlash])];

  const row = await prisma.urlRedirect.findFirst({
    where: { fromPath: { in: candidates } },
    orderBy: { id: "desc" },
  });

  if (row && row.fromPath !== row.toPath) {
    return new Response(null, {
      status: row.httpStatus === 301 ? 301 : row.httpStatus,
      headers: {
        Location: row.toPath,
        "Cache-Control": "public, max-age=3600",
        "X-Robots-Tag": "noindex, nofollow",
      },
    });
  }

  return new Response(
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>404 页面不存在 - UISUM</title><body style="font-family:sans-serif;padding:48px;text-align:center"><h1>404</h1><p>页面不存在或已移除。</p><a href="/">返回 UISUM 首页</a></body></html>',
    {
      status: 404,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" },
    },
  );
}
