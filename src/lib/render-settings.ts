/**
 * 系统设置的纯契约与本地快照读取（无 Prisma 依赖，供 preprocess / CLI 使用）。
 *
 * 唯一配置源为管理后台 DB；`pnpm settings:sync` 将其导出到 `config/render.settings.json`。
 * 本文件只做严格校验与读取，不负责数据库访问。
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { BUNDLE_LIMITS } from "./bundle";
import { DRAWING_PREVIEW } from "./drawing-preview";
import { SOURCE_FORMATS } from "./magic";

export const ADMIN_SETTINGS_EXPORT_FILE = "config/render.settings.json";
export const ADMIN_SETTING_KEYS = ["route", "fast", "studio", "drawing", "tools"] as const;

const materialEnum = z.enum(["paint", "rubber", "steel", "chrome", "cast_iron"]);
const safePath = z
  .string()
  .max(400)
  .refine((s) => !/[\x00-\x1f\x7f]/.test(s), "路径不能包含控制字符");

export const adminSettingsSchema = z
  .object({
    route: z
      .object({
        default: z.enum(["auto", "fast", "studio"]),
      })
      .strict(),
    fast: z
      .object({
        size: z.number().int().min(400).max(2400),
        ssaa: z.number().int().min(1).max(4),
        fill: z.number().min(0.3).max(0.95),
        theme: z.enum(["steel", "slate", "warm", "white"]),
        whiteBackground: z.boolean(),
        whiteFill: z.number().min(0.3).max(0.95),
      })
      .strict(),
    studio: z
      .object({
        size: z.number().int().min(600).max(2400),
        samples: z.number().int().min(8).max(128),
        fill: z.number().min(0.3).max(0.95),
        primaryViews: z.number().int().min(1).max(4),
        background: z.enum(["gradient", "white"]),
        denoise: z.boolean(),
        materialMap: z
          .array(
            z
              .object({
                name: z.string().min(1).max(40),
                keywords: z.array(z.string().min(1).max(40)).min(1).max(8),
                material: materialEnum,
                rgb: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
              })
              .strict(),
          )
          .max(40),
      })
      .strict(),
    drawing: z
      .object({
        width: z.number().int().min(400).max(800),
        maxBytes: z.number().int().min(32768).max(153600),
        maxPages: z.number().int().min(1).max(40),
        qualityLadder: z
          .array(z.number().int().min(30).max(95))
          .min(2)
          .max(20)
          .refine((arr) => arr.every((v, i) => i === 0 || arr[i - 1]! > v), "质量阶梯须严格递减"),
      })
      .strict(),
    tools: z
      .object({
        blenderPath: safePath,
        pythonPath: safePath,
      })
      .strict(),
  })
  .strict();

export type AdminSettings = z.infer<typeof adminSettingsSchema>;

export const DEFAULT_ADMIN_SETTINGS: AdminSettings = {
  route: { default: "auto" },
  fast: {
    size: 1200,
    ssaa: 2,
    fill: 0.82,
    theme: "steel",
    whiteBackground: false,
    whiteFill: 0.74,
  },
  studio: {
    size: 1200,
    samples: 32,
    fill: 0.8,
    primaryViews: 1,
    background: "gradient",
    denoise: true,
    materialMap: [
      { name: "阀体/手柄红漆", keywords: ["阀体", "handle", "body"], material: "paint", rgb: "#c62828" },
      { name: "密封橡胶", keywords: ["橡胶", "epdm", "seal", "gasket"], material: "rubber" },
      { name: "不锈钢板/壳体", keywords: ["不锈钢", "steel", "板"], material: "steel" },
      { name: "镀铬阀杆/螺栓", keywords: ["镀铬", "阀杆", "bolt", "chrome"], material: "chrome" },
      { name: "铸铁底座", keywords: ["铸铁", "底座", "cast"], material: "cast_iron" },
    ],
  },
  drawing: {
    width: DRAWING_PREVIEW.width,
    maxBytes: DRAWING_PREVIEW.maxBytes,
    maxPages: DRAWING_PREVIEW.maxPages,
    qualityLadder: [...DRAWING_PREVIEW.qualityLadder],
  },
  tools: { blenderPath: "", pythonPath: "" },
};

/** 契约常量只读展示：与代码冻结值同源，设置页禁止修改。 */
export const CONTRACT_CONSTANTS = {
  maxBundleBytes: BUNDLE_LIMITS.maxSingleFileBytes,
  maxSourceBytes: BUNDLE_LIMITS.maxSingleFileBytes,
  maxTotalUncompressedBytes: BUNDLE_LIMITS.maxTotalUncompressedBytes,
  maxEntries: BUNDLE_LIMITS.maxEntries,
  maxFormats: 20,
  maxPages: 40,
  allowedFormats: [...SOURCE_FORMATS],
} as const;

export function defaultAdminSettings(): AdminSettings {
  return JSON.parse(JSON.stringify(DEFAULT_ADMIN_SETTINGS)) as AdminSettings;
}

export function sha256Settings(settings: AdminSettings): string {
  return createHash("sha256").update(JSON.stringify(settings)).digest("hex");
}

export function parseAdminSettings(value: unknown): { ok: true; settings: AdminSettings } | { ok: false; errors: string[] } {
  const parsed = adminSettingsSchema.safeParse(value);
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map((i) => `${i.path.join(".") || "/"} ${i.message}`) };
  }
  return { ok: true, settings: parsed.data };
}

export interface LocalRenderSettings {
  version: number;
  sha256: string;
  settings: AdminSettings;
}

/** 读取本地同步快照；不存在返回 null，存在但非法则明确报错（提示重新 sync）。 */
export function loadLocalRenderSettings(file = path.join(process.cwd(), ADMIN_SETTINGS_EXPORT_FILE)): LocalRenderSettings | null {
  if (!existsSync(file)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Error(`${ADMIN_SETTINGS_EXPORT_FILE} 不是合法 JSON，请执行 pnpm settings:sync 重新同步`);
  }
  const obj = raw as Record<string, unknown>;
  const checked = parseAdminSettings(obj?.settings);
  if (!checked.ok) {
    throw new Error(`${ADMIN_SETTINGS_EXPORT_FILE} 校验失败：${checked.errors.join("; ")}；请执行 pnpm settings:sync 重新同步`);
  }
  return {
    version: typeof obj.version === "number" ? obj.version : 0,
    sha256: typeof obj.sha256 === "string" ? obj.sha256 : sha256Settings(checked.settings),
    settings: checked.settings,
  };
}
