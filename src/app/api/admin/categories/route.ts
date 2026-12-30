import { authorizeAdmin } from "@/lib/admin-auth";
import { apiOk } from "@/lib/http";
import { prisma, toJsonId } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const denied = authorizeAdmin(request);
  if (denied) return denied;
  const categories = await prisma.category.findMany({ orderBy: [{ depth: "asc" }, { sortOrder: "asc" }] });
  return apiOk(request, {
    items: categories.map((c) => ({
      id: toJsonId(c.id),
      slug: c.slug,
      name: c.name,
      depth: c.depth,
    })),
  });
}
