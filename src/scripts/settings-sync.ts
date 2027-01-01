/**
 * 从管理后台拉取系统设置并写入本地 config/render.settings.json。
 * 用法：pnpm settings:sync [--check] [--url http://127.0.0.1:3000]
 *
 * 仅本机运营使用：依赖 .env.local 中的 ADMIN_API_TOKEN / ADMIN_CSRF_TOKEN 与 IP 白名单。
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import "../lib/env";
import { env } from "../lib/env";
import {
  ADMIN_SETTINGS_EXPORT_FILE,
  loadLocalRenderSettings,
  parseAdminSettings,
} from "../lib/render-settings";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const checkOnly = args.includes("--check");
  const urlIdx = args.indexOf("--url");
  const baseUrl = urlIdx >= 0 && args[urlIdx + 1] ? args[urlIdx + 1]! : "http://127.0.0.1:3000";
  const endpoint = `${baseUrl.replace(/\/$/, "")}/api/admin/settings/export/`;

  const res = await fetch(endpoint, {
    headers: {
      Authorization: `Bearer ${env.ADMIN_API_TOKEN}`,
      "X-CSRF-Token": env.ADMIN_CSRF_TOKEN,
    },
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`拉取设置失败：HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  }
  const body = (await res.json()) as Record<string, unknown>;
  const checked = parseAdminSettings(body.settings);
  if (!checked.ok) {
    throw new Error(`后台返回的设置未通过本地契约校验：${checked.errors.join("; ")}`);
  }
  const version = typeof body.version === "number" ? body.version : 0;
  const sha256 = typeof body.sha256 === "string" ? body.sha256 : "";
  const local = loadLocalRenderSettings();

  if (checkOnly) {
    const same = local?.settings && JSON.stringify(local.settings) === JSON.stringify(checked.settings);
    console.log(
      `[settings:sync] remote v${version} sha256=${sha256.slice(0, 12)} local=${local ? `v${local.version}` : "missing"} ${same ? "一致" : "待同步"}`,
    );
    process.exitCode = same ? 0 : 2;
    return;
  }

  const file = path.join(process.cwd(), ADMIN_SETTINGS_EXPORT_FILE);
  const payload = JSON.stringify({ version, sha256, settings: checked.settings }, null, 2) + "\n";
  if (local && local.sha256 === sha256 && local.version === version) {
    console.log(`[settings:sync] 已是最新（v${version}），未改动 ${ADMIN_SETTINGS_EXPORT_FILE}`);
    return;
  }
  writeFileSync(file, payload, "utf8");
  console.log(`[settings:sync] 已同步 v${version} → ${ADMIN_SETTINGS_EXPORT_FILE} (sha256=${sha256.slice(0, 12)})`);
}

main().catch((err) => {
  console.error("[settings:sync] 失败：", err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
