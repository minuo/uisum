/**
 * 本地预处理脚本（B4-06 §3.3 / ADR-001 §5）
 * 用法：pnpm preprocess <asset-dir>
 *
 * 自动生成可推导字段（SHA-256、字节数、预览图尺寸、STL 面数与包围盒）并打包 bundle.zip；
 * 不可推导字段（软件版本、来源与授权声明、分类与标签、可打印性）须人工填写，脚本绝不编造。
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, renameSync, rmSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { imageSize } from "image-size";
import { extensionOf } from "../lib/magic";
import { validateMetaJson, type MetaJson } from "../lib/meta-schema";
import { BUNDLE_LIMITS } from "../lib/bundle";
import { renderPdfPagesToPreviews, resolveDrawingPreviewOptions, screenshotToPreview, type DrawingPreview } from "../lib/drawing-preview";
import { inspectDrawingZip, inspectModelZip } from "../lib/drawing-archive";
import { ADMIN_SETTINGS_EXPORT_FILE, DEFAULT_ADMIN_SETTINGS, loadLocalRenderSettings } from "../lib/render-settings";

function sha256(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

function stlGeometry(data: Buffer): { poly_count: number; bbox: [number, number, number] } | null {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const update = (x: number, y: number, z: number) => {
    minX = Math.min(minX, x); minY = Math.min(minY, y); minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); maxZ = Math.max(maxZ, z);
  };
  const bbox = (): [number, number, number] => [
    Number((maxX - minX).toFixed(4)),
    Number((maxY - minY).toFixed(4)),
    Number((maxZ - minZ).toFixed(4)),
  ];

  if (data.length >= 84 && data.subarray(0, 4).toString("latin1") !== "solid") {
    const count = data.readUInt32LE(80);
    if (data.length !== 84 + count * 50) return null;
    for (let i = 0; i < count; i++) {
      const base = 84 + i * 50 + 12;
      for (let v = 0; v < 3; v++) {
        const off = base + v * 12;
        update(data.readFloatLE(off), data.readFloatLE(off + 4), data.readFloatLE(off + 8));
      }
    }
    return { poly_count: count, bbox: bbox() };
  }

  const ascii = data.toString("latin1");
  let count = 0;
  const numbers = ascii.matchAll(/^\s*vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s*$/gm);
  for (const m of numbers) {
    update(Number(m[1]), Number(m[2]), Number(m[3]));
    count++;
  }
  if (count === 0 || count % 3 !== 0) return null;
  return { poly_count: count / 3, bbox: bbox() };
}

/** 多页截图源：previews/shot_1.png、shot_2.png…（须从 1 连续编号，每页一个文件） */
function listShotSources(previewsDir: string): Array<{ full: string; n: number }> {
  const found = readdirSync(previewsDir)
    .map((f) => {
      const match = /^shot_(\d+)\.(png|jpe?g)$/i.exec(f);
      return match ? { full: path.join(previewsDir, f), short: f, n: Number(match[1]) } : null;
    })
    .filter((x): x is { full: string; short: string; n: number } => x !== null)
    .sort((a, b) => a.n - b.n);
  for (let i = 0; i < found.length; i++) {
    if (found[i]!.n !== i + 1) {
      throw new Error(`多页截图须从 shot_1 起连续编号（每页一个文件），当前：${found.map((x) => x.short).join("、")}`);
    }
  }
  return found.map((x) => ({ full: x.full, n: x.n }));
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const noSettings = args.includes("--no-settings");
  const dir = args.find((a) => !a.startsWith("--"));
  if (!dir || !existsSync(dir)) {
    console.error("用法：pnpm preprocess [--no-settings] <asset-dir>");
    process.exit(1);
  }
  const localSettings = noSettings ? null : loadLocalRenderSettings();
  const settings = localSettings?.settings ?? DEFAULT_ADMIN_SETTINGS;
  const drawingOpts = resolveDrawingPreviewOptions(settings.drawing);
  const settingsOrigin = localSettings
    ? `v${localSettings.version}（${ADMIN_SETTINGS_EXPORT_FILE}）`
    : noSettings
      ? "--no-settings（内置默认）"
      : `内置默认（未同步，可执行 pnpm settings:sync 拉取后台设置）`;
  console.log(
    `生效设置：${settingsOrigin}；默认路线 ${settings.route.default}，快速 ${settings.fast.size}px/${settings.fast.ssaa}×/fill ${settings.fast.fill}，2D ${drawingOpts.width}px/≤${drawingOpts.maxBytes}B/≤${drawingOpts.maxPages}页`,
  );
  const slug = path.basename(path.resolve(dir));
  const metaPath = path.join(dir, "meta.json");
  const meta: MetaJson = existsSync(metaPath)
    ? JSON.parse(readFileSync(metaPath, "utf8"))
    : {
        schema_version: 1,
        title: "",
        kind: "3d",
        source: { statement: "", origin: "self" },
        license: { statement: "" },
        formats: [],
        units: "mm",
        geometry: null,
        classification: { categories: [], tags: [] },
        previews: {},
      };
  if (meta.render) {
    console.log(`资源级 render 覆盖：${JSON.stringify(meta.render)}（优先级高于全局设置）`);
  }

  const sourcesDir = path.join(dir, "sources");
  const sourceFiles = existsSync(sourcesDir)
    ? readdirSync(sourcesDir)
        .filter((f) => !f.startsWith("."))
        .sort()
    : [];
  if (sourceFiles.length > 20) {
    throw new Error(`sources/ 内文件过多（${sourceFiles.length} 个）：多零件/多图纸须打包为一个 ZIP，下载变体最多 20 个`);
  }
  // 源 ZIP 包（2D 多 DWG / 3D 多零件装配体）：至多一个；2D 归一为 <slug>.zip，3D 归一为 <slug>-solidworks.zip
  let renamedFrom: string | null = null;
  const zipSources = sourceFiles.filter((f) => extensionOf(f) === "zip");
  if (zipSources.length > 1) {
    throw new Error(`sources/ 最多只能放一个 ZIP 源包，当前有 ${zipSources.length} 个：${zipSources.join("、")}`);
  }
  if (zipSources.length === 1) {
    if (meta.kind === "2d" && sourceFiles.length > 1) {
      throw new Error(`2D 资源使用 ZIP 图纸包时，sources/ 内只放这一个 zip（其余文件请并入压缩包）：${sourceFiles.join("、")}`);
    }
    const zipName = zipSources[0]!;
    const targetName = meta.kind === "2d" ? `${slug}.zip` : `${slug}-solidworks.zip`;
    if (zipName !== targetName) {
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(slug)) {
        throw new Error("slug 需为 ASCII（字母/数字/点/下划线/连字符），ZIP 下载变体名依赖 slug");
      }
      renamedFrom = zipName;
      renameSync(path.join(sourcesDir, zipName), path.join(sourcesDir, targetName));
      sourceFiles[sourceFiles.indexOf(zipName)] = targetName;
      sourceFiles.sort();
      console.log(`ZIP 已重命名为规范下载名：${zipName} → ${targetName}`);
    }
    const zipData = readFileSync(path.join(sourcesDir, targetName));
    if (meta.kind === "2d") {
      const inspection = await inspectDrawingZip(zipData);
      const ignoredNote =
        inspection.ignored.length > 0 ? `；忽略 ${inspection.ignored.length} 个随附文件：${inspection.ignored.join("、")}` : "";
      console.log(
        `ZIP 图纸包校验通过：${inspection.dwgs.length} 个 DWG（${inspection.dwgs.map((d) => d.name).join("、")}）${ignoredNote}`,
      );
    } else {
      const inspection = await inspectModelZip(zipData);
      const ignoredNote =
        inspection.ignored.length > 0 ? `；忽略 ${inspection.ignored.length} 个随附文件：${inspection.ignored.slice(0, 5).join("、")}${inspection.ignored.length > 5 ? "…" : ""}` : "";
      console.log(
        `3D 装配体包校验通过：${inspection.models.length} 个模型文件（${inspection.sldasm} 个 .sldasm、${inspection.sldprt} 个 .sldprt，保留相对目录结构）${ignoredNote}`,
      );
    }
  }
  meta.formats = sourceFiles.map((file) => {
    const data = readFileSync(path.join(sourcesDir, file));
    if (data.length > BUNDLE_LIMITS.maxSingleFileBytes) {
      throw new Error(`单文件超过 50 MB：${file}`);
    }
    const existing =
      meta.formats.find((f) => f.file === `sources/${file}`) ??
      (renamedFrom ? meta.formats.find((f) => f.file === `sources/${renamedFrom}`) : undefined);
    return {
      format: extensionOf(file),
      file: `sources/${file}`,
      software: existing?.software ?? "",
      software_version: existing?.software_version ?? "",
      sha256: sha256(data),
      byte_size: data.length,
    };
  });

  const previewsDir = path.join(dir, "previews");
  if (meta.kind === "3d") {
    const previews: NonNullable<MetaJson["previews"]> = { ...(meta.previews ?? {}) };
    previews.turntable = [1, 2, 3, 4].map((slot) => {
      const file = `previews/turntable_${slot}.webp`;
      const data = readFileSync(path.join(previewsDir, `turntable_${slot}.webp`));
      const dims = imageSize(data);
      return {
        file,
        width: dims.width ?? 0,
        height: dims.height ?? 0,
        bytes: data.length,
      };
    });
    const stl = sourceFiles.find((f) => extensionOf(f) === "stl");
    if (stl && (!meta.geometry || typeof meta.geometry !== "object")) {
      const g = stlGeometry(readFileSync(path.join(sourcesDir, stl)));
      if (g) meta.geometry = g;
    }
    meta.previews = previews;
  } else {
    // 2D v2：预览只由人工提供的「真实 CAD 打印 PDF（可多页，一页一图框）」或「整张图纸截图」派生，不接受手工成图。
    // 优先级：previews/drawing.pdf（逐页 → page_N）> 多张截图 previews/shot_N.* > 单张截图 previews/first_page.*。
    if (!existsSync(previewsDir)) {
      throw new Error("2D 资源缺少 previews/ 目录：请放入真实打印的 previews/drawing.pdf 或整张图纸截图");
    }
    for (const f of readdirSync(previewsDir)) {
      // 清掉上一轮派生与旧版单图产物，确保每次都从源重新生成
      if (/^page_\d+\.webp$/.test(f) || f === "first_page.webp") rmSync(path.join(previewsDir, f), { force: true });
    }
    const pdfPath = path.join(previewsDir, "drawing.pdf");
    const shots = listShotSources(previewsDir);
    const singleShot = ["first_page.png", "first_page.jpg", "first_page.jpeg"]
      .map((f) => path.join(previewsDir, f))
      .find((p) => existsSync(p));
    if (shots.length > 0 && singleShot) {
      throw new Error("截图源二选一：多页用 previews/shot_1.png、shot_2.png…（连续编号），单页用 previews/first_page.png/.jpg");
    }
    if (shots.length > drawingOpts.maxPages) {
      throw new Error(`截图共 ${shots.length} 张，超过单资源预览页数上限 ${drawingOpts.maxPages}`);
    }
    let renderedPages: DrawingPreview[];
    let source: string;
    if (existsSync(pdfPath)) {
      renderedPages = await renderPdfPagesToPreviews(readFileSync(pdfPath), drawingOpts);
      source = `previews/drawing.pdf（${renderedPages.length} 页）`;
    } else if (shots.length > 0) {
      renderedPages = [];
      for (const shot of shots) {
        const data = readFileSync(shot.full);
        renderedPages.push(
          await screenshotToPreview(data, shot.full.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg", drawingOpts),
        );
      }
      source = `${shots.length} 张截图（${shots.map((s) => path.basename(s.full)).join("、")}）`;
    } else if (singleShot) {
      const data = readFileSync(singleShot);
      renderedPages = [
        await screenshotToPreview(data, singleShot.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg", drawingOpts),
      ];
      source = path.basename(singleShot);
    } else {
      throw new Error(
        "2D 资源缺少预览源：请提供真实 CAD 打印的 previews/drawing.pdf，或多张截图 previews/shot_1.png…，或单张截图 previews/first_page.png / .jpg",
      );
    }
    if (renderedPages.length > drawingOpts.maxPages) {
      throw new Error(`预览共 ${renderedPages.length} 页，超过单资源预览页数上限 ${drawingOpts.maxPages}，请拆分图纸资源`);
    }
    const pages = renderedPages.map((rendered, i) => {
      const file = `previews/page_${i + 1}.webp`;
      writeFileSync(path.join(dir, file), rendered.webp);
      return { file, width: rendered.width, height: rendered.height, bytes: rendered.bytes };
    });
    const next: NonNullable<MetaJson["previews"]> = { pages };
    if (existsSync(pdfPath)) next.pdf = "previews/drawing.pdf";
    meta.previews = next;
    const totalBytes = pages.reduce((sum, p) => sum + p.bytes, 0);
    console.log(
      `2D 预览已派生：${pages.length} 页 → previews/page_1..${pages.length}.webp（宽 ${drawingOpts.width}，合计 ${totalBytes} B，源：${source}）`,
    );
  }
  writeFileSync(metaPath, `${JSON.stringify(meta, null, 2)}\n`);

  const check = validateMetaJson(meta);
  if (!check.ok) {
    console.error("meta.json 预校验未通过，请补齐人工字段后重试：");
    for (const err of check.errors) console.error(` - ${err}`);
    if (meta.formats.some((f) => !f.software || !f.software_version)) {
      console.error("   提示：formats[] 每项都须人工填写 software 与 software_version（如 SOLIDWORKS / 2023），脚本不会编造。");
    }
    process.exit(1);
  }

  const bundlePath = path.resolve(dir, "..", `${slug}.bundle.zip`);
  const excludes = ["*.bundle.zip"];
  // 人工截图只作派生预览的输入，不进 bundle（bundle 内仅保留派生出的 previews/page_*.webp）
  if (meta.kind === "2d") {
    excludes.push(
      "previews/first_page.png",
      "previews/first_page.jpg",
      "previews/first_page.jpeg",
      "previews/shot_*.png",
      "previews/shot_*.jpg",
      "previews/shot_*.jpeg",
    );
  }
  execFileSync("zip", ["-q", "-r", "-y", bundlePath, ".", "-x", ...excludes], { cwd: dir });
  console.log(`bundle 已生成：${bundlePath}`);
  console.log(`bundle sha256：${sha256(readFileSync(bundlePath))}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
