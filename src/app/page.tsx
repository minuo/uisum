import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const assets = await prisma.asset.findMany({
    where: { status: "published" },
    select: { id: true, slug: true, title: true, summary: true, kind: true, publishedAt: true, preview: { select: { sheets: true } } },
    orderBy: { publishedAt: "desc" },
    take: 24,
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">工业图纸与 3D 模型资料库</h1>
        <p className="mt-2 text-sm text-slate-600">全部免费、免登录下载；每个资源附格式、单位与几何参数，先看预览再决定。</p>
      </div>
      {assets.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
          暂无已上架资源。完成本地预处理与 Admin 审核后即可显示。
        </p>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {assets.map((asset) => {
            const sheets = (asset.preview?.sheets as Array<{ url: string }> | undefined) ?? [];
            const cover = sheets[0]?.url;
            return (
              <a key={asset.id.toString()} href={`/assets/${asset.slug}/`} className="group rounded-lg border border-slate-200 bg-white p-3 transition hover:border-slate-400">
                {cover && <img src={cover} alt={asset.title} className="mb-3 aspect-[4/3] w-full rounded object-cover" loading="lazy" />}
                <h2 className="text-sm font-medium group-hover:underline">{asset.title}</h2>
                <p className="mt-1 line-clamp-2 text-xs text-slate-500">{asset.summary}</p>
              </a>
            );
          })}
        </div>
      )}
    </div>
  );
}
