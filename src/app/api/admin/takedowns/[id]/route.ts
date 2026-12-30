import { z } from "zod";
import { authorizeAdmin } from "@/lib/admin-auth";
import { apiError, apiOk, withApiErrorBoundary } from "@/lib/http";
import { prisma, toJsonId } from "@/lib/prisma";
import { commitAssetEvent, OUTBOX_EVENT } from "@/lib/outbox";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  action: z.enum(["takedown", "reject"]),
  note: z.string().trim().max(500).optional(),
});

export const POST = withApiErrorBoundary(async (request: Request, context: { params: Promise<{ id: string }> }) => {
  const denied = authorizeAdmin(request);
  if (denied) return denied;
  const { id: rawId } = await context.params;
  if (!/^\d+$/.test(rawId)) return apiError(request, 400, "INVALID_PARAM", "id 非法");

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return apiError(request, 400, "INVALID_PARAM", "action 仅支持 takedown/reject");

  const id = BigInt(rawId);
  const ticket = await prisma.takedownRequest.findUnique({ where: { id } });
  if (!ticket) return apiError(request, 404, "TICKET_NOT_FOUND", "投诉工单不存在");

  const { action, note } = parsed.data;
  const adminNote = note || null;

  if (action === "reject") {
    const updated = await prisma.takedownRequest.update({
      where: { id },
      data: { status: "rejected", adminNote: adminNote ?? "经核实暂不构成侵权", handledBy: "admin", resolvedAt: new Date() },
    });
    return apiOk(request, { id: Number(updated.id), status: updated.status, unpublished: false, queued: false });
  }

  // action === "takedown"：若关联资源当前已上架，立即走标准下架 + Outbox 事件
  let unpublished = false;
  let queued = false;
  if (ticket.assetId !== null) {
    const asset = await prisma.asset.findUnique({
      where: { id: ticket.assetId },
      include: { categories: { include: { category: true } }, files: true },
    });
    if (asset && asset.status === "published") {
      const event = await commitAssetEvent(ticket.assetId, OUTBOX_EVENT.UNPUBLISHED, {
        slug: asset.slug,
        category_slugs: asset.categories.map((c) => c.category.slug),
        formats: [...new Set(asset.files.map((f) => f.format))],
      });
      await prisma.assetReview.create({
        data: {
          assetId: ticket.assetId,
          decision: "unpublish",
          reason: `侵权投诉工单 #${Number(ticket.id)}${adminNote ? `：${adminNote}` : ""}`,
          reviewer: "admin",
        },
      });
      unpublished = true;
      queued = Boolean(event.queued);
    }
  }

  const updated = await prisma.takedownRequest.update({
    where: { id },
    data: { status: "actioned", adminNote, handledBy: "admin", resolvedAt: new Date() },
  });

  return apiOk(request, {
    id: Number(updated.id),
    asset_id: ticket.assetId ? toJsonId(ticket.assetId) : null,
    status: updated.status,
    unpublished,
    queued,
  });

});
