import { authorizeAdmin } from "@/lib/admin-auth";
import { apiError, apiOk, withApiErrorBoundary } from "@/lib/http";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export const GET = withApiErrorBoundary(async (request: Request) => {
  const denied = authorizeAdmin(request);
  if (denied) return denied;

  const url = new URL(request.url);
  const status = url.searchParams.get("status") ?? "all";
  if (!["all", "pending", "actioned", "rejected"].includes(status)) {
    return apiError(request, 400, "INVALID_PARAM", "status 仅支持 all/pending/actioned/rejected");
  }

  const [items, pending, actioned, rejected] = await Promise.all([
    prisma.takedownRequest.findMany({
      where: status === "all" ? {} : { status },
      orderBy: { createdAt: "desc" },
      take: 200,
      include: { asset: { select: { id: true, slug: true, title: true, status: true } } },
    }),
    prisma.takedownRequest.count({ where: { status: "pending" } }),
    prisma.takedownRequest.count({ where: { status: "actioned" } }),
    prisma.takedownRequest.count({ where: { status: "rejected" } }),
  ]);

  return apiOk(request, {
    items: items.map((t) => ({
      id: Number(t.id),
      asset_id: t.asset ? Number(t.asset.id) : (t.assetId ? Number(t.assetId) : null),
      asset_slug: t.asset?.slug ?? t.assetSlug,
      asset_title: t.asset?.title ?? null,
      asset_status: t.asset?.status ?? null,
      target_url: t.targetUrl,
      complainant_name: t.complainantName,
      complainant_email: t.complainantEmail,
      reason_code: t.reasonCode,
      description: t.description,
      evidence_url: t.evidenceUrl,
      status: t.status,
      admin_note: t.adminNote,
      created_at: t.createdAt,
      resolved_at: t.resolvedAt,
    })),
    counts: { pending, actioned, rejected, total: pending + actioned + rejected },
  });

});
