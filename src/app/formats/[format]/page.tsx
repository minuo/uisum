import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import whitelist from "../../../../config/facet-whitelist.json";

export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ format: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function isWhitelisted(format: string): boolean {
  return whitelist.landing_pages.some((lp) => lp.filter === `formats = ${format}`);
}

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const { format } = await params;
  const filters = await searchParams;
  const hasFilter = Object.keys(filters).length > 0;
  const indexable = isWhitelisted(format);
  return {
    title: `${format.toUpperCase()} 格式图纸与模型`,
    alternates: { canonical: `/formats/${format}/` },
    robots: indexable && !hasFilter ? { index: true, follow: true } : { index: false, follow: true },
  };
}

export default async function FormatLandingPage({ params, searchParams }: PageProps) {
  const { format } = await params;
  if (!isWhitelisted(format)) notFound();
  const filters = await searchParams;
  const q = typeof filters.q === "string" ? filters.q.trim() : "";

  const assets = await prisma.asset.findMany({
    where: {
      status: "published",
      files: { some: { format } },
      ...(q
        ? { OR: [{ title: { contains: q, mode: "insensitive" } }, { summary: { contains: q, mode: "insensitive" } }] }
        : {}),
    },
    select: { id: true, slug: true, title: true, summary: true },
    orderBy: { publishedAt: "desc" },
    take: 24,
  });

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{format.toUpperCase()} 格式资源</h1>
      {assets.length === 0 ? (
        <p className="text-sm text-slate-500">暂无该格式资源。</p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {assets.map((a) => (
            <li key={a.id.toString()} className="rounded-lg border border-slate-200 bg-white p-4">
              <a href={`/assets/${a.slug}/`} className="text-sm font-medium hover:underline">{a.title}</a>
              <p className="mt-1 line-clamp-2 text-xs text-slate-500">{a.summary}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
