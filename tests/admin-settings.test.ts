import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { validateMetaJson } from "../src/lib/meta-schema";
import { loadLocalRenderSettings } from "../src/lib/render-settings";
import {
  ADMIN_SETTING_KEYS,
  CONTRACT_CONSTANTS,
  DEFAULT_ADMIN_SETTINGS,
  adminSettingsSchema,
  defaultAdminSettings,
  parseAdminSettings,
  sha256Settings,
} from "../src/lib/admin-settings";
import { BUNDLE_LIMITS } from "../src/lib/bundle";
import { DRAWING_PREVIEW } from "../src/lib/drawing-preview";

describe("管理后台系统设置契约", () => {
  it("默认配置通过严格校验且与渲染内核默认值一致", () => {
    expect(parseAdminSettings(DEFAULT_ADMIN_SETTINGS).ok).toBe(true);
    expect(DEFAULT_ADMIN_SETTINGS.fast.size).toBe(1200);
    expect(DEFAULT_ADMIN_SETTINGS.fast.ssaa).toBe(2);
    expect(DEFAULT_ADMIN_SETTINGS.fast.fill).toBe(0.82);
    expect(DEFAULT_ADMIN_SETTINGS.fast.whiteFill).toBe(0.74);
    expect(DEFAULT_ADMIN_SETTINGS.studio.primaryViews).toBe(1);
    expect(DEFAULT_ADMIN_SETTINGS.drawing.maxPages).toBe(DRAWING_PREVIEW.maxPages);
    expect(ADMIN_SETTING_KEYS).toEqual(["route", "fast", "studio", "drawing", "tools"]);
  });

  it("默认配置为深拷贝，修改不会污染常量", () => {
    const copy = defaultAdminSettings();
    copy.fast.size = 1800;
    copy.studio.materialMap[0]!.name = "changed";
    expect(DEFAULT_ADMIN_SETTINGS.fast.size).toBe(1200);
    expect(DEFAULT_ADMIN_SETTINGS.studio.materialMap[0]!.name).toBe("阀体/手柄红漆");
  });

  it("sha256 对相同配置稳定、对不同配置变化", () => {
    const a = sha256Settings(DEFAULT_ADMIN_SETTINGS);
    expect(a).toMatch(/^[a-f0-9]{64}$/);
    expect(sha256Settings(defaultAdminSettings())).toBe(a);
    const changed = defaultAdminSettings();
    changed.fast.ssaa = 3;
    expect(sha256Settings(changed)).not.toBe(a);
  });

  it("契约常量与代码中冻结的限额同源", () => {
    expect(CONTRACT_CONSTANTS.maxBundleBytes).toBe(BUNDLE_LIMITS.maxSingleFileBytes);
    expect(CONTRACT_CONSTANTS.maxSourceBytes).toBe(BUNDLE_LIMITS.maxSingleFileBytes);
    expect(CONTRACT_CONSTANTS.maxTotalUncompressedBytes).toBe(BUNDLE_LIMITS.maxTotalUncompressedBytes);
    expect(CONTRACT_CONSTANTS.maxEntries).toBe(BUNDLE_LIMITS.maxEntries);
    expect(CONTRACT_CONSTANTS.maxPages).toBe(40);
    expect(CONTRACT_CONSTANTS.allowedFormats).toContain("zip");
  });

  it("拒绝未知键、越界值、非法主题与非递减质量阶梯", () => {
    const unknown = { ...defaultAdminSettings(), contract: { maxPages: 999 } };
    const res = parseAdminSettings(unknown);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errors.join(" ")).toContain("Unrecognized key");

    const badSize = defaultAdminSettings();
    badSize.fast.size = 100;
    expect(parseAdminSettings(badSize).ok).toBe(false);

    const badTheme = defaultAdminSettings();
    // @ts-expect-error 故意注入非法主题
    badTheme.fast.theme = "neon";
    expect(parseAdminSettings(badTheme).ok).toBe(false);

    const badLadder = defaultAdminSettings();
    badLadder.drawing.qualityLadder = [70, 80, 60];
    expect(parseAdminSettings(badLadder).ok).toBe(false);

    const badPath = defaultAdminSettings();
    badPath.tools.blenderPath = "/tmp/blender\nrm -rf /";
    expect(parseAdminSettings(badPath).ok).toBe(false);
  });

  it("边界合法值全部通过", () => {
    const edge = defaultAdminSettings();
    edge.route.default = "studio";
    edge.fast = { size: 400, ssaa: 4, fill: 0.3, theme: "white", whiteBackground: true, whiteFill: 0.95 };
    edge.studio = { size: 2400, samples: 128, fill: 0.95, primaryViews: 4, background: "white", denoise: false, materialMap: [] };
    edge.drawing = { width: 800, maxBytes: 153600, maxPages: 40, qualityLadder: [95, 30] };
    edge.tools = { blenderPath: "/Applications/Blender.app/Contents/MacOS/Blender", pythonPath: "" };
    expect(adminSettingsSchema.safeParse(edge).success).toBe(true);
  });

  it("本地同步快照读取：缺失返回 null、合法读取、非法明确报错", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "uisum-settings-"));
    try {
      const file = path.join(dir, "render.settings.json");
      expect(loadLocalRenderSettings(file)).toBeNull();

      const settings = defaultAdminSettings();
      settings.fast.size = 1500;
      writeFileSync(file, JSON.stringify({ version: 7, sha256: sha256Settings(settings), settings }));
      const loaded = loadLocalRenderSettings(file);
      expect(loaded?.version).toBe(7);
      expect(loaded?.settings.fast.size).toBe(1500);

      writeFileSync(file, JSON.stringify({ version: 8, settings: { ...settings, fast: { ...settings.fast, ssaa: 99 } } }));
      expect(() => loadLocalRenderSettings(file)).toThrow(/settings:sync/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("meta.json 可选 render 覆盖通过 schema 且拒绝未知键", () => {
    const base = {
      schema_version: 1,
      title: "测试模型",
      kind: "3d",
      source: { statement: "自产", origin: "self" },
      license: { statement: "CC0-1.0" },
      formats: [{ format: "stl", file: "sources/a.stl", software: "CAD", software_version: "1" }],
      units: "mm",
      geometry: { poly_count: 100, bbox: [10, 10, 10], is_watertight: true, is_printable: true },
      classification: { categories: ["mechanical"], tags: ["test"] },
      previews: { turntable: [
        { file: "previews/turntable_1.webp", width: 1200, height: 1200, bytes: 100 },
        { file: "previews/turntable_2.webp", width: 1200, height: 1200, bytes: 100 },
        { file: "previews/turntable_3.webp", width: 1200, height: 1200, bytes: 100 },
        { file: "previews/turntable_4.webp", width: 1200, height: 1200, bytes: 100 },
      ] },
    };
    expect(validateMetaJson({ ...base, render: { route: "studio", theme: "white", whiteBackground: true, fill: 0.74 } }).ok).toBe(true);
    expect(validateMetaJson({ ...base, render: { unknownKey: true } }).ok).toBe(false);
  });
});
