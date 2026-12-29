import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ slug: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

async function loadCategory(slugPath: string) {
  return prisma.category.findUnique({ where: { slug: slugPath } });
}

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const slugPath = slug.join("/");
  const category = await loadCategory(slugPath);
  if (!category) return { title: "分类不存在", robots: { index: false } };
  const filters = await searchParams;
  const hasFilter = Object.keys(filters).length > 0;
  return {
    title: category.name,
    description: `${category.name} 分类下的工业图纸与 3D 模型免费下载`,
    alternates: { canonical: `/categories/${slugPath}/` },
    robots: hasFilter ? { index: false, follow: true } : { index: true, follow: true },
  };
}

export default async function CategoryPage({ params }: PageProps) {
  const { slug } = await params;
  const slugPath = slug.join("/");
  const category = await loadCategory(slugPath);
  if (!category) notFound();

  const assets = await prisma.asset.findMany({
    where: { status: "published", categories: { some: { categoryId: category.id } } },
    select: { id: true, slug: true, title: true, summary: true },
    orderBy: { publishedAt: "desc" },
  });

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{category.name}</h1>
      {assets.length === 0 ? (
        <p className="text-sm text-slate-500">该分类暂无已上架资源。</p>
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
