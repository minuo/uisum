/**
 * 标准件尺寸目录批量生产 CLI（品类通用）：从纯函数尺寸目录（src/lib/standard-catalog.ts）生成水密 STL + 4 视角 WebP + meta.json，
 * 经 `pnpm preprocess` 打包后走真实 Admin 上传 → 在线 Worker 校验 → 审核发布 → Outbox 处理链路上架。
 *
 * 支持品类（--family）：
 * - pl-pn10 / pl-pn16 / pl-pn25：HG/T 20592-2009 PL-RF A 系列法兰（各 DN10–DN300 15 档）
 * - nut-6170（兼容别名 gbt6170-nut）：GB/T 6170-2015 优选 8 档 1 型六角螺母
 * - bearing-276（兼容别名 gbt276-bearing）：GB/T 276-2013 02 系列深沟球轴承 6201–6210 共 10 档
 * - elbow-12459（兼容别名 gbt12459-elbow）：GB/T 12459-2017 Ⅰ系列 90° LR 弯头 DN15–DN200 共 12 档
 * - gasket-pn10 / gasket-pn16 / gasket-pn25（组合别名 gaskets）：HG/T 20606-2009 RF 非金属平垫片（各 DN10–DN300 15 档）
 * - screw-701（兼容别名 gbt701-screw）：GB/T 70.1-2008 内六角圆柱头螺钉 M6–M16 × 4 常用长度共 20 档
 * - gear-1356（兼容别名 gbt1356-gear）：GB/T 1356-2001 标准齿廓直齿圆柱齿轮 m=1/2/3/4 × z=20/28/36 共 12 档
 * - spring-2089（兼容别名 gbt2089-spring）：GB/T 2089-2009 YA 型压缩弹簧 9 组 (d,D) × n=2.5/4.5/6.5 共 27 档
 * - all：以上全部（无 --rebuild 时已上架自动跳过，只补缺）
 *
 * 其他参数：
 *   --dn 15,65     按公称尺寸数字过滤（法兰/弯头/垫片按 DN，螺母按 M 值，轴承按型号数字如 6204，螺钉按 M 值，齿轮按模数）
 *   --rebuild      对已上架同 slug 资源先下架再换包重建（保持原 ID/slug 不变）
 *   --dry-run      仅本地建模、水密/体积/schema 自检，不写库不上传
 *
 * 示例：
 *   pnpm catalog:build -- --family pl-pn25
 *   pnpm catalog:build -- --family nut-6170 --rebuild
 *   pnpm catalog:build -- --family all --dry-run
 */
import "../lib/env";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { env } from "../lib/env";
import { prisma } from "../lib/prisma";
import { MeshBuilder } from "../lib/cad-kit";
import {
  BEARING_FAMILY_276,
  ELBOW_FAMILY_12459,
  FLANGE_FAMILIES,
  GASKET_FAMILIES,
  NUT_FAMILY_6170,
  SCREW_FAMILY_701,
  SPUR_GEAR_FAMILY,
  SPRING_FAMILY_2089,
  bearingSlug,
  buildDeepGrooveBearingMesh,
  buildDeepGrooveBearingMeta,
  buildElbowMesh,
  buildElbowMeta,
  buildGearMesh,
  buildGearMeta,
  buildGasketMesh,
  buildGasketMeta,
  buildHexNutMesh,
  buildHexNutMeta,
  buildPlFlangeMesh,
  buildPlFlangeMeta,
  buildScrewMesh,
  buildScrewMeta,
  buildSpringMesh,
  buildSpringMeta,
  elbowSlug,
  flangeSlug,
  gasketSlug,
  gearSlug,
  nutSlug,
  screwSlug,
  springSlug,
  validateBearingRow,
  validateElbowRow,
  validateFlangeRow,
  validateGasketRow,
  validateGearRow,
  validateNutRow,
  validateScrewRow,
  validateSpringRow,
} from "../lib/standard-catalog";
import { validateMetaJson, type MetaJson } from "../lib/meta-schema";

const CATALOG_ROOT = path.resolve(".data", "catalog");
const API_BASE = process.env.PUBLIC_BASE_URL?.replace(/\/$/, "") || "http://localhost:3000";

type BuildInfo = { volumeMm3: number; bbox: [number, number, number]; min: [number, number, number]; max: [number, number, number]; polyCount: number };

interface CatalogJob {
  family: string;
  slug: string;
  dn: number;
  validate: () => string[];
  build: () => { mesh: MeshBuilder; info: BuildInfo; meta: (stlFile: string, sha256: string, byteSize: number) => MetaJson };
}

function allCatalogJobs(): CatalogJob[] {
  const jobs: CatalogJob[] = [];
  for (const family of Object.values(FLANGE_FAMILIES)) {
    for (const r of family.rows) {
      jobs.push({
        family: `pl-${family.id}`,
        slug: flangeSlug(family, r),
        dn: r.dn,
        validate: () => validateFlangeRow(r),
        build: () => {
          const b = buildPlFlangeMesh(r);
          return { mesh: b.mesh, info: b.info, meta: (f, sha, bytes) => buildPlFlangeMeta(family, r, b, f, sha, bytes) };
        },
      });
    }
  }
  for (const r of NUT_FAMILY_6170.rows) {
    jobs.push({
      family: NUT_FAMILY_6170.id,
      slug: nutSlug(r),
      dn: r.size,
      validate: () => validateNutRow(r),
      build: () => {
        const b = buildHexNutMesh(r);
        return { mesh: b.mesh, info: b.info, meta: (f, sha, bytes) => buildHexNutMeta(r, b, f, sha, bytes) };
      },
    });
  }
  for (const r of BEARING_FAMILY_276.rows) {
    jobs.push({
      family: BEARING_FAMILY_276.id,
      slug: bearingSlug(r),
      dn: Number(r.code),
      validate: () => validateBearingRow(r),
      build: () => {
        const b = buildDeepGrooveBearingMesh(r);
        return { mesh: b.mesh, info: b.info, meta: (f, sha, bytes) => buildDeepGrooveBearingMeta(r, b, f, sha, bytes) };
      },
    });
  }
  for (const r of ELBOW_FAMILY_12459.rows) {
    jobs.push({
      family: ELBOW_FAMILY_12459.id,
      slug: elbowSlug(r),
      dn: r.dn,
      validate: () => validateElbowRow(r),
      build: () => {
        const b = buildElbowMesh(r);
        return { mesh: b.mesh, info: b.info, meta: (f, sha, bytes) => buildElbowMeta(r, b, f, sha, bytes) };
      },
    });
  }
  for (const family of GASKET_FAMILIES) {
    for (const r of family.rows) {
      jobs.push({
        family: family.id,
        slug: gasketSlug(family, r),
        dn: r.dn,
        validate: () => validateGasketRow(family, r),
        build: () => {
          const b = buildGasketMesh(family, r);
          return { mesh: b.mesh, info: b.info, meta: (f, sha, bytes) => buildGasketMeta(family, r, b, f, sha, bytes) };
        },
      });
    }
  }
  for (const r of SCREW_FAMILY_701.rows) {
    jobs.push({
      family: SCREW_FAMILY_701.id,
      slug: screwSlug(r),
      dn: r.size,
      validate: () => validateScrewRow(r),
      build: () => {
        const b = buildScrewMesh(r);
        return { mesh: b.mesh, info: b.info, meta: (f, sha, bytes) => buildScrewMeta(r, b, f, sha, bytes) };
      },
    });
  }
  for (const r of SPUR_GEAR_FAMILY.rows) {
    jobs.push({
      family: SPUR_GEAR_FAMILY.id,
      slug: gearSlug(r),
      dn: r.m,
      validate: () => validateGearRow(r),
      build: () => {
        const b = buildGearMesh(r);
        return { mesh: b.mesh, info: b.info, meta: (f, sha, bytes) => buildGearMeta(r, b, f, sha, bytes) };
      },
    });
  }
  for (const r of SPRING_FAMILY_2089.rows) {
    jobs.push({
      family: SPRING_FAMILY_2089.id,
      slug: springSlug(r),
      dn: r.d,
      validate: () => validateSpringRow(r),
      build: () => {
        const b = buildSpringMesh(r);
        return { mesh: b.mesh, info: b.info, meta: (f, sha, bytes) => buildSpringMeta(r, b, f, sha, bytes) };
      },
    });
  }
  return jobs;
}

function parseFamilies(raw: string): Set<string> | null {
  if (raw === "all") return null;
  const valid = new Set(["pl-pn10", "pl-pn16", "pl-pn25", "nut-6170", "bearing-276", "elbow-12459", "gasket-pn10", "gasket-pn16", "gasket-pn25", "screw-701", "gear-1356", "spring-2089"]);
  const aliases: Record<string, string> = {
    "gbt6170-nut": "nut-6170",
    "gbt276-bearing": "bearing-276",
    "gbt12459-elbow": "elbow-12459",
    "gbt701-screw": "screw-701",
    "gbt1356-gear": "gear-1356",
    "gbt2089-spring": "spring-2089",
  };
  const groups: Record<string, string[]> = {
    gaskets: ["gasket-pn10", "gasket-pn16", "gasket-pn25"],
  };
  const out = new Set<string>();
  for (const token of raw.split(",").map((s) => s.trim()).filter(Boolean)) {
    if (groups[token]) {
      for (const g of groups[token]) out.add(g);
      continue;
    }
    const mapped = aliases[token] ?? token;
    const norm = valid.has(mapped) ? mapped : `pl-${mapped}`;
    if (!valid.has(norm)) throw new Error(`不支持的系列 ${token}，可选 pl-pn10 / pl-pn16 / pl-pn25 / nut-6170 / bearing-276 / elbow-12459 / gasket-pn10 / gasket-pn16 / gasket-pn25 / screw-701 / gear-1356 / spring-2089 / gaskets / all`);
    out.add(norm);
  }
  return out.size > 0 ? out : null;
}

function parseArgs(argv: string[]) {
  const getOpt = (name: string): string | undefined => {
    const eq = argv.find((a) => a.startsWith(`${name}=`));
    if (eq) return eq.slice(name.length + 1);
    const idx = argv.indexOf(name);
    return idx >= 0 ? argv[idx + 1] : undefined;
  };
  const families = parseFamilies(getOpt("--family") ?? "all");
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
  const jobs = allCatalogJobs().filter((j) => (!opts.families || opts.families.has(j.family)) && (!opts.dns || opts.dns.has(j.dn)));
  console.log(`目录模式：${opts.dryRun ? "DRY-RUN（仅本地自检）" : opts.rebuild ? "补齐缺失 + 重建已有" : "仅补齐缺失（已上架跳过）"}，待处理作业 ${jobs.length} 个`);

  const summary = { created: 0, rebuilt: 0, skipped: 0, failed: 0 };

  for (const job of jobs) {
    const { slug } = job;
    try {
      const errors = job.validate();
      if (errors.length > 0) throw new Error(`目录数据不变量校验失败：${errors.join("；")}`);
      const built = job.build();
      const dir = path.join(CATALOG_ROOT, slug);
      const stlRel = `sources/${slug}.stl`;
      mkdirSync(path.join(dir, "sources"), { recursive: true });
      const stl = built.mesh.toBinaryStl(`UISUM parametric ${slug} mm watertight`);
      const sha256 = createHash("sha256").update(stl).digest("hex");
      writeFileSync(path.join(dir, stlRel), stl);

      const meta = built.meta(stlRel, sha256, stl.length);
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
        console.log(`[dry-ok] ${slug} bbox=${built.info.bbox.join("×")} 体积=${(built.info.volumeMm3 / 1000).toFixed(2)}cm³`);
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
          const unpub = await adminReq("POST", `/api/admin/assets/${assetId}/unpublish/`, { reason: "尺寸目录参数化建模与工程规格参数更新" });
          if (unpub.status !== 200) throw new Error(`下架 ${slug} 失败：${unpub.status} ${JSON.stringify(unpub.data)}`);
        } else if (!["draft", "rejected", "unpublished"].includes(existing.status)) {
          throw new Error(`${slug} 当前状态 ${existing.status} 不可重建`);
        }
        console.log(`[rebuild] ${slug} (#${assetId}) 已下架，开始重传更新包`);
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

  console.log(`\n批次完成：新建 ${summary.created}，重建 ${summary.rebuilt}，跳过 ${summary.skipped}，失败 ${summary.failed}`);
  if (summary.failed > 0) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
