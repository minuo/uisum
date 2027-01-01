import { z } from "zod";
import { authorizeAdmin, clientIp } from "@/lib/admin-auth";
import { apiError, apiOk, withApiErrorBoundary } from "@/lib/http";
import {
  CONTRACT_CONSTANTS,
  DEFAULT_ADMIN_SETTINGS,
  getAdminSettings,
  getAdminSettingsHistory,
  parseAdminSettings,
  saveAdminSettings,
} from "@/lib/admin-settings";

export const dynamic = "force-dynamic";

const putSchema = z.object({
  action: z.enum(["save", "reset", "rollback"]).optional(),
  settings: z.unknown().optional(),
  version: z.number().int().positive().optional(),
  note: z.string().max(120).optional(),
});

export const GET = withApiErrorBoundary(async (request: Request) => {
  const denied = authorizeAdmin(request);
  if (denied) return denied;
  const [state, history] = await Promise.all([getAdminSettings(), getAdminSettingsHistory(20)]);
  return apiOk(request, {
    ...state,
    defaults: DEFAULT_ADMIN_SETTINGS,
    contract: CONTRACT_CONSTANTS,
    history,
  });
});

export const PUT = withApiErrorBoundary(async (request: Request) => {
  const denied = authorizeAdmin(request);
  if (denied) return denied;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError(request, 400, "INVALID_PARAM", "请求体不是合法 JSON");
  }
  const parsed = putSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(request, 400, "INVALID_PARAM", parsed.error.issues.map((i) => i.message).join("; "));
  }

  const action = parsed.data.action ?? "save";
  let settings;
  let note = parsed.data.note?.trim() || "保存设置";
  if (action === "reset") {
    settings = DEFAULT_ADMIN_SETTINGS;
    note = parsed.data.note?.trim() || "恢复默认设置";
  } else if (action === "rollback") {
    if (!parsed.data.version) return apiError(request, 400, "INVALID_PARAM", "rollback 需要指定 version");
    const history = await getAdminSettingsHistory(50);
    const hit = history.find((h) => h.version === parsed.data.version);
    if (!hit) return apiError(request, 404, "SETTINGS_VERSION_NOT_FOUND", `历史版本 #${parsed.data.version} 不存在`);
    settings = hit.snapshot;
    note = parsed.data.note?.trim() || `回滚到版本 #${parsed.data.version}`;
  } else {
    if (parsed.data.settings === undefined) return apiError(request, 400, "INVALID_PARAM", "缺少 settings 字段");
    const checked = parseAdminSettings(parsed.data.settings);
    if (!checked.ok) return apiError(request, 400, "INVALID_PARAM", checked.errors.join("; "));
    settings = checked.settings;
  }

  const updatedBy = `admin:${clientIp(request)}`;
  const state = await saveAdminSettings(settings, note, updatedBy);
  return apiOk(request, state);
});
