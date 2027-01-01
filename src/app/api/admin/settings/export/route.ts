import { authorizeAdmin } from "@/lib/admin-auth";
import { apiError, apiOk, withApiErrorBoundary } from "@/lib/http";
import { getAdminSettings } from "@/lib/admin-settings";

export const dynamic = "force-dynamic";

// 供 `pnpm settings:sync` 拉取并写入本地 config/render.settings.json
export const GET = withApiErrorBoundary(async (request: Request) => {
  const denied = authorizeAdmin(request);
  if (denied) return denied;
  try {
    const state = await getAdminSettings();
    return apiOk(request, {
      version: state.version,
      sha256: state.sha256,
      export_file: state.export_file,
      settings: state.settings,
    });
  } catch (error) {
    console.error("[admin/settings/export] 读取设置失败", error);
    return apiError(request, 500, "SETTINGS_READ_FAILED", "系统设置读取失败，请确认已执行数据库迁移");
  }
});
