import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

const STATIC_PATHS = [
  "/",
  "/legal/license/",
  "/legal/terms/",
  "/legal/takedown/",
  "/privacy/",
];

export async function GET() {
  const base = env.PUBLIC_BASE_URL.replace(/\/$/, "");
  const entries = STATIC_PATHS.map((p) => `  <url><loc>${base}${p}</loc></url>`);
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join("\n")}\n</urlset>\n`;
  return new Response(xml, {
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=300" },
  });
}
