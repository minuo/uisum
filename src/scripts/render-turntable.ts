/**
 * 快速路线转台渲染 CLI：从 STL 生成 4 视角 HQ WebP，参数取自管理后台系统设置。
 * 用法：pnpm render:turntable <input.stl> <outDir> [--white] [--size N] [--theme steel|slate|warm|white] [--meta <meta.json>] [--no-settings]
 *
 * 优先级：CLI 参数 > meta.json 的 render 覆盖 > config/render.settings.json > 代码默认。
 * 工作室 PBR 路线（STEP AP214 多材质 + Blender Cycles）保持独立脚本，不绑定仓库依赖。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderTurntableFromTriangles, type Tri, type TurntableOptions, type TurntableTheme, type V3 } from "../lib/cad-kit";
import { ADMIN_SETTINGS_EXPORT_FILE, DEFAULT_ADMIN_SETTINGS, loadLocalRenderSettings } from "../lib/render-settings";
import type { MetaJson } from "../lib/meta-schema";

function readStlTriangles(data: Buffer): Tri[] {
  const tris: Tri[] = [];
  if (data.length >= 84 && data.subarray(0, 4).toString("latin1") !== "solid") {
    const count = data.readUInt32LE(80);
    if (data.length !== 84 + count * 50) throw new Error(`二进制 STL 长度不符：头部声明 ${count} 面，实际 ${data.length} 字节`);
    for (let i = 0; i < count; i++) {
      const base = 84 + i * 50 + 12;
      tris.push([
        [data.readFloatLE(base), data.readFloatLE(base + 4), data.readFloatLE(base + 8)],
        [data.readFloatLE(base + 12), data.readFloatLE(base + 16), data.readFloatLE(base + 20)],
        [data.readFloatLE(base + 24), data.readFloatLE(base + 28), data.readFloatLE(base + 32)],
      ]);
    }
    return tris;
  }
  const matches = data.toString("latin1").matchAll(/^\s*vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s*$/gm);
  const verts: V3[] = [];
  for (const m of matches) verts.push([Number(m[1]), Number(m[2]), Number(m[3])]);
  if (verts.length === 0 || verts.length % 3 !== 0) throw new Error("ASCII STL 顶点数无效");
  for (let i = 0; i < verts.length; i += 3) tris.push([verts[i]!, verts[i + 1]!, verts[i + 2]!]);
  return tris;
}

function boundsOf(tris: Tri[]): { min: V3; max: V3 } {
  const min: V3 = [Infinity, Infinity, Infinity];
  const max: V3 = [-Infinity, -Infinity, -Infinity];
  for (const tri of tris) {
    for (const p of tri) {
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k]!, p[k]!);
        max[k] = Math.max(max[k]!, p[k]!);
      }
    }
  }
  return { min, max };
}

function argValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  return idx >= 0 ? args[idx + 1] : undefined;
}

function main(): void {
  const args = process.argv.slice(2);
  const positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--white" || a === "--no-settings") continue;
    if (a === "--size" || a === "--theme" || a === "--meta") { i++; continue; }
    positional.push(a);
  }
  const [input, outDir] = positional;
  const noSettings = args.includes("--no-settings");
  if (!input || !outDir) {
    throw new Error("用法：pnpm render:turntable <input.stl> <outDir> [--white] [--size N] [--theme ...] [--meta meta.json] [--no-settings]");
  }
  const local = noSettings ? null : loadLocalRenderSettings();
  const settings = local?.settings ?? DEFAULT_ADMIN_SETTINGS;
  const metaPath = argValue(args, "--meta");
  const override: MetaJson["render"] = metaPath ? (JSON.parse(readFileSync(metaPath, "utf8")) as MetaJson).render ?? {} : {};

  const sizeArg = argValue(args, "--size");
  const themeArg = argValue(args, "--theme");
  const white = args.includes("--white");
  const opts: TurntableOptions = {
    size: sizeArg ? Number(sizeArg) : override.size ?? settings.fast.size,
    ssaa: override.ssaa ?? settings.fast.ssaa,
    fill: override.fill ?? settings.fast.fill,
    theme: (themeArg ?? override.theme ?? settings.fast.theme) as TurntableTheme,
    whiteBackground: white || (override.whiteBackground ?? settings.fast.whiteBackground),
  };
  const tris = readStlTriangles(readFileSync(input));
  renderTurntableFromTriangles(tris, boundsOf(tris), path.resolve(outDir), opts);
  console.log(
    `[render:turntable] tris=${tris.length} size=${opts.size} ssaa=${opts.ssaa} fill=${opts.fill} theme=${opts.theme} whiteBackground=${opts.whiteBackground} settings=${local ? `v${local.version}(${ADMIN_SETTINGS_EXPORT_FILE})` : "default"} -> ${outDir}`,
  );
}

main();
