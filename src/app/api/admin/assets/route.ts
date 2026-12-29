import { z } from "zod";
import { authorizeAdmin } from "@/lib/admin-auth";
import { apiError, apiOk } from "@/lib/http";
import { prisma, toJsonId } from "@/lib/prisma";
import { toAssetKind } from "@/lib/kinds";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  title: z.string().min(2).max(160),
  kind: z.enum(["3d", "2d"]),
  category_slugs: z.array(z.string()).min(1).max(3),
  tags: z.array(z.string().min(1).max(40)).max(20),
  source_statement: z.string().min(1),
  license_statement: z.string().min(1),
});

export async function POST(request: Request) {
  const denied = authorizeAdmin(request);
  if (denied) return denied;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError(request, 400, "INVALID_PARAM", "请求体不是合法 JSON");
  }
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(request, 400, "INVALID_PARAM", parsed.error.issues.map((i) => i.message).join("; "));
  }
  const input = parsed.data;

  const asset = await prisma.asset.create({
    data: {
      slug: input.slug,
      title: input.title,
      kind: toAssetKind(input.kind),
      tags: input.tags,
      sourceStatement: input.source_statement,
      licenseStatement: input.license_statement,
      submittedBy: "admin",
      status: "draft",
    },
  });

  for (const categorySlug of input.category_slugs) {
    const category = await prisma.category.findUnique({ where: { slug: categorySlug } });
    if (category) {
      await prisma.assetCategory.create({ data: { assetId: asset.id, categoryId: category.id } });
    }
  }

  return apiOk(request, {
    asset_id: toJsonId(asset.id),
    slug: asset.slug,
    status: asset.status,
    upload_url: `/api/admin/assets/${toJsonId(asset.id)}/bundle`,
  }, 201);
}
