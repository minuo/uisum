/**
 * 标准件尺寸目录批量生产 CLI：从纯函数尺寸目录（src/lib/standard-catalog.ts）生成水密 STL + 4 视角 WebP + meta.json，
 * 经 `pnpm preprocess` 打包后走真实 Admin 上传 → 在线 Worker 校验 → 审核发布 → Outbox 处理链路上架。
 *
 * 用法：
 *   pnpm catalog:build -- --family pl-pn16                    # 上架 PN16 系列（已上架 slug 自动跳过）
 *   pnpm catalog:build -- --family pl-pn10 --rebuild          # 对既有 PN10 走下架→换包→校验→发布重建（ID/slug 不变）
 *   pnpm catalog:build -- --family pl-pn10 --dn 200,250,300   # 仅补缺指定 DN
 *   pnpm catalog:build -- --family all --dry-run              # 仅本地建模、水密/体积/schema 自检，不写库不上传
 */
import "../lib/env";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { env } from "../lib/env";
import { prisma } from "../lib/prisma";
import {
  FLANGE_FAMILIES,
  buildPlFlangeMesh,
  buildPlFlangeMeta,
  flangePlateThickness,
  flangeSlug,
  validateFlangeRow,
  type FlangeFamily,
} from "../lib/standard-catalog";
import { validateMetaJson } from "../lib/meta-schema";

const CATALOG_ROOT = path.resolve(".data", "catalog");
const API_BASE = process.env.PUBLIC_BASE_URL?.replace(/\/$/, "") || "http://localhost:3000";

interface CliOptions {
  families: FlangeFamily[];
  dns: Set<number> | null;
  rebuild: boolean;
  dryRun: boolean;
}

function parseArgs(argv: string[]): CliOptions {
  const getOpt = (name: string): string | undefined => {
    const eq = argv.find((a) => a.startsWith(`${name}=`));
    if (eq) return eq.slice(name.length + 1);
    const idx = argv.indexOf(name);
    return idx >= 0 ? argv[idx + 1] : undefined;
  };
  const famRaw = getOpt("--family") ?? "all";
  const famIds = famRaw === "all" ? (["pn10", "pn16", "pn25"] as const) : famRaw.split(",").map((s) => s.trim().replace(/^pl-/, ""));
  const families: FlangeFamily[] = famIds.map((id) => {
    if (id !== "pn10" && id !== "pn16" && id !== "pn25") throw new Error(`不支持的系列 ${id}，可选 pl-pn10 / pl-pn16 / pl-pn25 / all`);
    return FLANGE_FAMILIES[id];
  });
  const dnRaw = getOpt("--dn");
  const dns = dnRaw ? new Set(dnRaw.split(",").map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n > 0)) : null;
  return { families, dns, rebuild: argv.includes("--rebuild"), dryRun: argv.includes("--dry-run") };
}

async function adminReq(method: string, apiPath: string, body?: BodyInit | Record<string, unknown>, contentType?: string): Promise<{ status: number; data: Record<string, unknown> }> {
  const isObj = body !== undefined && !(body instanceof Uint8Array) && typeof body === "object";
  const headers: Record<string, string> = {
    Authorization: `Bearer ${env.ADMIN_API_TOKEN}`,
    "X-CSRF-Token": env.ADMIN_CSRF_TOKEN,
  };
  if (contentType) headers["Content-Type"] = contentType;
  else if (isObj) headers["Content-Type"] = "application/json";
  const res = await fetch(`${API_BASE}${apiPath}`, {
    method,
    headers,
    body: body === undefined ? undefined : isObj ? JSON.stringify(body) : (body as BodyInit),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, data };
}

async function waitFor<T>(fn: () => Promise<T | null>, timeoutMs: number, label: string): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const r = await fn();
    if (r) return r;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`超时等待：${label}`);
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  console.log(`目录模式：${opts.dryRun ? "DRY-RUN（仅本地自检）" : opts.rebuild ? "补齐缺失 + 重建已有" : "仅补齐缺失（已上架跳过）"}`);

  const summary = { created: 0, rebuilt: 0, skipped: 0, failed: 0 };

  for (const family of opts.families) {
    for (const row of family.rows) {
      if (opts.dns && !opts.dns.has(row.dn)) continue;
      const errors = validateFlangeRow(row);
      if (errors.length > 0) throw new Error(`目录数据不变量校验失败 DN${row.dn}：${errors.join("；")}`);
      const slug = flangeSlug(family, row);

      try {
        const built = buildPlFlangeMesh(row);
        const dir = path.join(CATALOG_ROOT, slug);
        const stlRel = `sources/${slug}.stl`;
        mkdirSync(path.join(dir, "sources"), { recursive: true });
        const stl = built.mesh.toBinaryStl(`UISUM parametric ${slug} mm watertight`);
        const sha256 = createHash("sha256").update(stl).digest("hex");
        writeFileSync(path.join(dir, stlRel), stl);

        const meta = buildPlFlangeMeta(family, row, built, stlRel, sha256, stl.length);
        const preCheck = validateMetaJson(meta);
        if (!preCheck.ok) throw new Error(`meta.json Schema 预检失败：${preCheck.errors.join("; ")}`);
        writeFileSync(path.join(dir, "meta.json"), `${JSON.stringify(meta, null, 2)}\n`);
        built.mesh.renderTurntable(path.join(dir, "previews"), built.info);
        meta.previews = {
          turntable: [1, 2, 3, 4].map((slot) => ({
            file: `previews/turntable_${slot}.webp`,
            width: 400,
            height: 400,
            bytes: readFileSync(path.join(dir, "previews", `turntable_${slot}.webp`)).length,
          })),
        };
        writeFileSync(path.join(dir, "meta.json"), `${JSON.stringify(meta, null, 2)}\n`);
        execFileSync("pnpm", ["preprocess", dir], { stdio: "pipe" });

        const bundleMetaRaw = JSON.parse(readFileSync(path.join(dir, "meta.json"), "utf8")) as unknown;
        const bundleMetaCheck = validateMetaJson(bundleMetaRaw);
        if (!bundleMetaCheck.ok) throw new Error(`打包后 meta.json Schema 校验失败：${bundleMetaCheck.errors.join("; ")}`);

        if (opts.dryRun) {
          console.log(`[dry-ok] ${slug} bbox=${built.info.bbox.join("×")} 盘厚=${flangePlateThickness(row)} 体积=${(built.info.volumeMm3 / 1000).toFixed(2)}cm³`);
          continue;
        }

        const existing = await prisma.asset.findUnique({ where: { slug } });
        if (existing && existing.status === "published" && !opts.rebuild) {
          summary.skipped++;
          console.log(`[skip] ${slug} 已上架 (#${existing.id})，跳过`);
          continue;
        }

        const isRebuild = Boolean(existing && existing.status !== "draft");
        let assetId: number;
        if (existing) {
          assetId = Number(existing.id);
          if (existing.status === "published") {
            const unpub = await adminReq("POST", `/api/admin/assets/${assetId}/unpublish/`, { reason: "尺寸目录口径修正：C 已含 f1，重建精确几何与工程规格" });
            if (unpub.status !== 200) throw new Error(`下架 ${slug} 失败：${unpub.status} ${JSON.stringify(unpub.data)}`);
          } else if (!["draft", "rejected", "unpublished"].includes(existing.status)) {
            throw new Error(`${slug} 当前状态 ${existing.status} 不可重建`);
          }
          console.log(`[rebuild] ${slug} (#${assetId}) 已下架，开始重传修正包`);
        } else {
          const createRes = await adminReq("POST", "/api/admin/assets/", {
            slug,
            title: meta.title.slice(0, 150),
            summary: meta.summary,
            kind: "3d",
            category_slugs: meta.classification.categories,
            tags: meta.classification.tags,
            source_statement: meta.source.statement,
            license_statement: "CC0-1.0",
          });
          if ((createRes.status !== 200 && createRes.status !== 201) || !createRes.data.asset_id) {
            throw new Error(`创建 ${slug} 失败：${createRes.status} ${JSON.stringify(createRes.data)}`);
          }
          assetId = Number(createRes.data.asset_id);
        }

        const zipBuf = readFileSync(path.join(CATALOG_ROOT, `${slug}.bundle.zip`));
        const upRes = await adminReq("POST", `/api/admin/assets/${assetId}/bundle/`, new Uint8Array(zipBuf), "application/zip");
        if (upRes.status !== 200) throw new Error(`上传 ${slug} 失败：${upRes.status} ${JSON.stringify(upRes.data)}`);
        const compRes = await adminReq("POST", `/api/admin/assets/${assetId}/bundle/complete/`, {});
        if (compRes.status !== 200) throw new Error(`投递校验 ${slug} 失败：${compRes.status} ${JSON.stringify(compRes.data)}`);

        await waitFor(async () => {
          const a = await prisma.asset.findUnique({ where: { id: BigInt(assetId) }, select: { status: true, previewFailReason: true } });
          if (a?.status === "reviewed") return true;
          if (a?.status === "rejected") throw new Error(`Worker 校验退回：${a.previewFailReason}`);
          return null;
        }, 90_000, `${slug} Worker 校验通过`);

        const pubRes = await adminReq("POST", `/api/admin/assets/${assetId}/review/`, { decision: "publish" });
        if (pubRes.status !== 200) throw new Error(`发布 ${slug} 失败：${pubRes.status} ${JSON.stringify(pubRes.data)}`);
        const afterPub = await prisma.asset.findUnique({ where: { id: BigInt(assetId) }, select: { version: true, meta: true } });
        await waitFor(async () => {
          const o = await prisma.assetPublishOutbox.findFirst({ where: { assetId: BigInt(assetId), version: BigInt(afterPub?.version ?? 1) } });
          return o?.status === "processed" ? true : null;
        }, 60_000, `${slug} Outbox 处理完成`);

        const afterBbox = ((afterPub?.meta as { geometry?: { bbox?: number[] } })?.geometry?.bbox ?? []).join("×");
        if (isRebuild) summary.rebuilt++; else summary.created++;
        console.log(`[ok] ${slug} (#${assetId}) ${isRebuild ? "重建上架" : "新建上架"} · bbox=${afterBbox} mm · 版本 v${afterPub?.version}`);
      } catch (err) {
        summary.failed++;
        console.error(`[fail] ${slug}：${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  console.log(`\n批次完成：新建 ${summary.created}，重建 ${summary.rebuilt}，跳过 ${summary.skipped}，失败 ${summary.failed}`);
  if (summary.failed > 0) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
