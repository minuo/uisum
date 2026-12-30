import { authorizeAdmin } from "@/lib/admin-auth";
import { apiError, apiOk, withApiErrorBoundary } from "@/lib/http";
import { getAdminDashboardStats } from "@/lib/admin-stats";

export const dynamic = "force-dynamic";

export const GET = withApiErrorBoundary(async (request: Request) => {
  const denied = authorizeAdmin(request);
  if (denied) return denied;

  try {
    const data = await getAdminDashboardStats();
    return apiOk(request, data);
  } catch (error) {
    console.error("[admin/stats] 统计查询失败", error);
    return apiError(request, 500, "STATS_FAILED", "统计数据加载失败");
  }

});
