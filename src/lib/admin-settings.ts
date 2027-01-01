/**
 * 管理后台系统设置：DB 读写与历史快照（纯校验契约见 src/lib/render-settings.ts）。
 *
 * P0 服务端零渲染，参数不在 Web / Worker 执行，由 `pnpm settings:sync` 下发到
 * `config/render.settings.json` 后供本地 `pnpm preprocess` 消费。
 */
import { prisma } from "./prisma";
import {
  ADMIN_SETTINGS_EXPORT_FILE,
  ADMIN_SETTING_KEYS,
  CONTRACT_CONSTANTS,
  DEFAULT_ADMIN_SETTINGS,
  adminSettingsSchema,
  defaultAdminSettings,
  parseAdminSettings,
  sha256Settings,
  type AdminSettings,
} from "./render-settings";

export {
  ADMIN_SETTINGS_EXPORT_FILE,
  ADMIN_SETTING_KEYS,
  CONTRACT_CONSTANTS,
  DEFAULT_ADMIN_SETTINGS,
  adminSettingsSchema,
  defaultAdminSettings,
  parseAdminSettings,
  sha256Settings,
  type AdminSettings,
};

export interface AdminSettingsState {
  settings: AdminSettings;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
  sha256: string;
  export_file: string;
}

function mergeWithDefaults(stored: Partial<AdminSettings>): AdminSettings {
  return {
    route: { ...DEFAULT_ADMIN_SETTINGS.route, ...(stored.route ?? {}) },
    fast: { ...DEFAULT_ADMIN_SETTINGS.fast, ...(stored.fast ?? {}) },
    studio: { ...DEFAULT_ADMIN_SETTINGS.studio, ...(stored.studio ?? {}) },
    drawing: { ...DEFAULT_ADMIN_SETTINGS.drawing, ...(stored.drawing ?? {}) },
    tools: { ...DEFAULT_ADMIN_SETTINGS.tools, ...(stored.tools ?? {}) },
  };
}

async function readStoredSettings(): Promise<{
  settings: AdminSettings;
  updated_at: string | null;
  updated_by: string | null;
}> {
  const rows = await prisma.adminSetting.findMany();
  const partial: Partial<AdminSettings> = {};
  let updatedAt: Date | null = null;
  let updatedBy: string | null = null;
  for (const row of rows) {
    const key = row.key as (typeof ADMIN_SETTING_KEYS)[number];
    if (!ADMIN_SETTING_KEYS.includes(key)) continue;
    (partial as Record<string, unknown>)[key] = row.value;
    if (!updatedAt || row.updatedAt > updatedAt) {
      updatedAt = row.updatedAt;
      updatedBy = row.updatedBy;
    }
  }
  const merged = mergeWithDefaults(partial);
  const checked = adminSettingsSchema.safeParse(merged);
  // DB 内容异常时回退到内置默认，绝不让坏配置阻断管理端
  return {
    settings: checked.success ? checked.data : defaultAdminSettings(),
    updated_at: updatedAt?.toISOString() ?? null,
    updated_by: updatedBy,
  };
}

export async function getAdminSettings(): Promise<AdminSettingsState> {
  const [{ settings, updated_at, updated_by }, latest] = await Promise.all([
    readStoredSettings(),
    prisma.adminSettingHistory.findFirst({ orderBy: { id: "desc" }, select: { id: true } }),
  ]);
  return {
    settings,
    version: latest ? Number(latest.id) : 0,
    updated_at,
    updated_by,
    sha256: sha256Settings(settings),
    export_file: ADMIN_SETTINGS_EXPORT_FILE,
  };
}

/** 保存前写一份完整历史快照，再逐组 upsert；返回保存后的状态。 */
export async function saveAdminSettings(
  settings: AdminSettings,
  note = "保存设置",
  updatedBy = "console",
): Promise<AdminSettingsState> {
  const current = await getAdminSettings();
  await prisma.$transaction([
    prisma.adminSettingHistory.create({
      data: { snapshot: current.settings as object, note: note.slice(0, 120) },
    }),
    ...ADMIN_SETTING_KEYS.map((key) =>
      prisma.adminSetting.upsert({
        where: { key },
        create: { key, value: settings[key] as object, updatedBy },
        update: { value: settings[key] as object, updatedBy },
      }),
    ),
  ]);
  return getAdminSettings();
}

export interface AdminSettingsHistoryItem {
  version: number;
  snapshot: AdminSettings;
  note: string;
  created_at: string;
}

export async function getAdminSettingsHistory(limit = 20): Promise<AdminSettingsHistoryItem[]> {
  const rows = await prisma.adminSettingHistory.findMany({
    orderBy: { id: "desc" },
    take: Math.min(Math.max(1, limit), 50),
  });
  return rows.map((r) => ({
    version: Number(r.id),
    snapshot: mergeWithDefaults((r.snapshot ?? {}) as Partial<AdminSettings>),
    note: r.note,
    created_at: r.createdAt.toISOString(),
  }));
}
