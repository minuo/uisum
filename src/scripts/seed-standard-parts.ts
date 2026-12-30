/**
 * 批量生成真实标准尺寸标准件（参数化解析网格，逐边水密自检），走完整 Admin 上传→Worker 9 步校验→发布→Outbox 流程上架。
 * 幂等：已存在同 slug 的资源自动跳过，不会重复创建。
 *
 * 数据来源（已多源交叉核对）：
 * - HG/T 20592-2009 PN10 板式平焊法兰 PL-RF（A 系列钢管外径）：D、K、L、n、C、d、f1、B1
 * - GB/T 6170-2015 1 型六角螺母：公称对边 s、最大厚度 m、螺距 P（内螺纹按小径 D1 = d - 1.08253·P 光孔简化建模）
 * - GB/T 12459 90° 长半径对焊弯头（Ⅰ系列外径）：端面外径 OD、中心至端面 A（弯曲半径 R=A）；壁厚 t 为显式建模参数（非标准强制值）
 *
 * 用法：pnpm seed:parts（需 Web 3000、Worker、PG、Redis 在线）
 */
import "../lib/env";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { env } from "../lib/env";
import { prisma } from "../lib/prisma";
import { MeshBuilder, circle, polygon, type V2 } from "../lib/cad-kit";

const SEED_ROOT = path.resolve(".data", "seed-parts");
const API_BASE = process.env.PUBLIC_BASE_URL?.replace(/\/$/, "") || "http://localhost:3000";

interface PartJob {
  slug: string;
  build: () => { mesh: MeshBuilder; meta: Record<string, unknown>; bboxHint?: string };
}

// HG/T 20592-2009 PN10 PL-RF A 系列：dn, pipeOD, D, K, L, n, bolt, C, d, f1, B1
const PN10_FLANGES: Array<[number, number, number, number, number, number, string, number, number, number, number]> = [
  [15, 21.3, 95, 65, 14, 4, "M12", 14, 45, 2, 22.5],
  [20, 26.9, 105, 75, 14, 4, "M12", 16, 58, 2, 27.5],
  [25, 33.7, 115, 85, 14, 4, "M12", 16, 68, 2, 34.5],
  [32, 42.4, 140, 100, 18, 4, "M16", 18, 78, 2, 43.5],
  [40, 48.3, 150, 110, 18, 4, "M16", 18, 88, 3, 49.5],
  [50, 60.3, 165, 125, 18, 4, "M16", 19, 102, 3, 61.5],
  // DN65（D=185,K=145,8-φ18,C=20,d=122,f1=3,B1=77.5）已作为 ID=34 种子上架
  [80, 88.9, 200, 160, 18, 8, "M16", 20, 138, 3, 90.5],
  [100, 114.3, 220, 180, 18, 8, "M16", 22, 158, 3, 116],
  [125, 139.7, 250, 210, 18, 8, "M16", 22, 188, 3, 143.5],
  [150, 168.3, 285, 240, 22, 8, "M20", 24, 212, 3, 170.5],
];

// GB/T 6170-2015：规格 d、螺距 P、对边 s、最大厚度 m
const HEX_NUTS: Array<[number, number, number, number]> = [
  [8, 1.25, 13, 6.8],
  [10, 1.5, 16, 8.4],
  [12, 1.75, 18, 10.8],
  [16, 2.0, 24, 14.8],
  [20, 2.5, 30, 18.0],
];

// GB/T 12459 90° 长半径弯头（Ⅰ系列）：DN、外径 OD、中心至端面 A（=弯曲半径 R）、建模壁厚 t
const LR_ELBOWS: Array<[number, number, number, number]> = [
  [50, 60.3, 76, 3.2],
  [65, 76.1, 95, 3.2],
  [80, 88.9, 114, 3.2],
  [100, 114.3, 152, 3.6],
];

const PARTS: PartJob[] = [];

for (const [dn, pipeOD, D, K, L, n, bolt, C, d, f1, B1] of PN10_FLANGES) {
  const slug = `dn${dn}-pn10-flange`;
  PARTS.push({
    slug,
    build: () => {
      const H = C + f1;
      const bolt2ds: V2[][] = [];
      for (let j = 0; j < n; j++) {
        const phase = Math.PI / n + (2 * Math.PI * j) / n;
        bolt2ds.push(circle((K / 2) * Math.cos(phase), (K / 2) * Math.sin(phase), L / 2, 60));
      }
      const mesh = new MeshBuilder();
      mesh.addSteppedRing(D / 2, B1 / 2, d / 2, bolt2ds, C, H, 360, 360);
      const info = mesh.inspect();
      const volCm3 = info.volumeMm3 / 1000;
      const massKg = (volCm3 * 7.85) / 1000;
      return {
        mesh,
        meta: buildMeta({
          title: `DN${dn} PN10 板式平焊法兰 PL-RF（HG/T 20592 A 系列）3D 模型`,
          summary:
            `按 HG/T 20592-2009 PN10 板式平焊（PL）突面（RF）法兰 A 系列尺寸精确建模：法兰外径 D=${D} mm，` +
            `螺栓孔中心圆 K=${K} mm，${n}-φ${L} mm 螺栓通孔（配 ${bolt}，跨中对称布置），法兰厚度 C=${C} mm，` +
            `RF 突面密封面外径 d=${d} mm、高 f1=${f1} mm（总高 ${H} mm），法兰内径 B1=${B1} mm（配 φ${pipeOD} mm 钢管）。` +
            `网格体积 ${volCm3.toFixed(2)} cm³，按 20# 钢密度 7.85 g/cm³ 计理论体积净重约 ${massKg.toFixed(2)} kg（未扣坡口与倒角）。` +
            `解析网格逐边配对水密，仅作装配参考与 CAD 设计示意。`,
          sourceStatement: `自产参数化解析建模，几何尺寸取自公开标准 HG/T 20592-2009 PN10 DN${dn} PL-RF（A 系列）尺寸表`,
          categories: ["mechanical/flanges"],
          tags: ["法兰", "平板法兰", `DN${dn}`, "PN10", "PL-RF", "平焊法兰", "HG/T20592", "管件", "stl"],
        }, info),
      };
    },
  });
}

for (const [d, P, s, m] of HEX_NUTS) {
  const d1 = Number((d - 1.082532 * P).toFixed(3));
  const slug = `gb6170-m${d}-hex-nut`;
  PARTS.push({
    slug,
    build: () => {
      const rHex = s / Math.sqrt(3);
      const hex2d: V2[] = [];
      for (let k = 0; k < 6; k++) {
        const a = Math.PI / 6 + (Math.PI / 3) * k;
        hex2d.push([rHex * Math.cos(a), rHex * Math.sin(a)]);
      }
      const mesh = new MeshBuilder();
      // 1 型螺母上下两面倒角近似以圆柱沉台外切体现会复杂化，这里以公称对边 s、厚度 m 的六棱柱精确拉伸 + 小径光孔
      mesh.addPrism(polygon(hex2d), [circle(0, 0, d1 / 2, 120)], 0, m);
      const info = mesh.inspect();
      const volCm3 = info.volumeMm3 / 1000;
      const massG = volCm3 * 7.85;
      return {
        mesh,
        meta: buildMeta({
          title: `M${d} 1型六角螺母（GB/T 6170）3D 模型`,
          summary:
            `按 GB/T 6170-2015 1 型六角螺母公称尺寸建模：螺纹规格 M${d}（粗牙螺距 P=${P} mm），对边宽度 s=${s} mm，` +
            `螺母厚度 m=${m} mm（最大尺寸），内螺纹按底孔小径 φ${d1} mm 光孔简化建模（未建螺旋牙型与 30° 外倒角）。` +
            `六方棱柱解析网格封闭水密，体积 ${volCm3.toFixed(2)} cm³，钢质参考重量约 ${massG.toFixed(1)} g。适用于装配占位、紧固件搭配与 3D 打印螺母样件参考。`,
          sourceStatement: `自产参数化解析建模，对边与厚度取自 GB/T 6170-2015 公称尺寸（M${d}：s=${s}, m=${m}），内螺纹为小径光孔简化`,
          categories: ["mechanical/fasteners"],
          tags: ["螺母", "六角螺母", "GB/T6170", `M${d}`, "紧固件", "1型六角螺母", "stl"],
        }, info),
      };
    },
  });
}

for (const [dn, OD, A, t] of LR_ELBOWS) {
  const slug = `dn${dn}-lr90-elbow`;
  PARTS.push({
    slug,
    build: () => {
      const ID = Number((OD - 2 * t).toFixed(2));
      const mesh = new MeshBuilder();
      mesh.addElbow(A, OD, ID, 48, 72);
      const info = mesh.inspect();
      const volCm3 = info.volumeMm3 / 1000;
      return {
        mesh,
        meta: buildMeta({
          title: `DN${dn} 90° 长半径对焊弯头（GB/T 12459 Ⅰ系列）3D 模型`,
          summary:
            `按 GB/T 12459 通用Ⅰ系列外径建模的 90° 长半径（LR）对焊弯头：端面外径 D=${OD} mm，中心至端面距离 A=${A} mm（弯曲半径 R=${A} mm），` +
            `本模型采用壁厚 t=${t} mm（内径 φ${ID} mm，壁厚为建模设定值，工程订货壁厚应按 Sch 等级另行选定），未建焊接坡口。` +
            `弯管段由 48 段圆弧扫掠解析生成，内外壁与两端环面逐边配对水密，总体积 ${volCm3.toFixed(2)} cm³。`,
          sourceStatement: `自产参数化解析建模，端面外径与中心至端面 A 取自 GB/T 12459 90° LR 弯头（Ⅰ系列，DN${dn}）公开尺寸`,
          categories: ["mechanical/fittings"],
          tags: ["弯头", "90度弯头", "长半径弯头", `DN${dn}`, "GB/T12459", "对焊管件", "管件", "stl"],
        }, info),
      };
    },
  });
}

function buildMeta(opts: { title: string; summary: string; sourceStatement: string; categories: string[]; tags: string[] }, info: { polyCount: number; bbox: [number, number, number] }) {
  return {
    schema_version: 1,
    title: opts.title,
    summary: opts.summary,
    kind: "3d",
    source: { statement: opts.sourceStatement, origin: "self", author: "UISUM" },
    license: { statement: "CC0-1.0 公有领域奉献（几何尺寸源自国家标准公开参数）", spdx: "CC0-1.0", attribution_required: false },
    formats: [{ format: "stl", file: "", software: "UISUM Parametric CAD (TypeScript + earcut)", software_version: "1.0.0", sha256: "", byte_size: 0 }],
    units: "mm",
    geometry: { poly_count: info.polyCount, bbox: info.bbox, is_watertight: true, is_printable: true },
    classification: { categories: opts.categories, tags: opts.tags },
    previews: {},
  };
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
  const filter = process.argv[2]; // 可选只跑某类前缀，如 flange / nut / elbow
  const jobs = filter ? PARTS.filter((p) => p.slug.includes(filter)) : PARTS;
  mkdirSync(SEED_ROOT, { recursive: true });

  const results: Array<{ slug: string; status: string; detail: string }> = [];

  for (const job of jobs) {
    const existing = await prisma.asset.findUnique({ where: { slug: job.slug } });
    if (existing && existing.status === "published") {
      console.log(`[skip] ${job.slug} 已上架（ID=${existing.id}），跳过`);
      results.push({ slug: job.slug, status: "skipped", detail: `已上架 #${existing.id}` });
      continue;
    }

    const dir = path.join(SEED_ROOT, job.slug);
    mkdirSync(path.join(dir, "sources"), { recursive: true });
    const { mesh, meta } = job.build();
    const info = mesh.inspect(); // 内部已做水密与正体积断言
    const stl = mesh.toBinaryStl(`UISUM parametric ${job.slug} mm watertight`);
    const sha256 = createHash("sha256").update(stl).digest("hex");
    writeFileSync(path.join(dir, "sources", `${job.slug}.stl`), stl);

    meta.formats = [{
      format: "stl",
      file: `sources/${job.slug}.stl`,
      software: "UISUM Parametric CAD (TypeScript + earcut)",
      software_version: "1.0.0",
      sha256,
      byte_size: stl.length,
    }];
    writeFileSync(path.join(dir, "meta.json"), `${JSON.stringify(meta, null, 2)}\n`);

    mesh.renderTurntable(path.join(dir, "previews"), info);
    execFileSync("pnpm", ["preprocess", dir], { stdio: "pipe" });
    const zipPath = path.join(SEED_ROOT, `${job.slug}.bundle.zip`);
    const zipBuf = readFileSync(zipPath);

    let assetId: number;
    if (existing) {
      if (!["draft", "rejected", "unpublished", "uploaded", "reviewed"].includes(existing.status)) {
        throw new Error(`${job.slug} 已存在但处于不可续传状态 ${existing.status}`);
      }
      assetId = Number(existing.id);
      console.log(`[resume] 复用已有草稿 ${job.slug} (#${assetId}, ${existing.status})`);
    } else {
      const createRes = await adminReq("POST", "/api/admin/assets/", {
        slug: job.slug,
        title: (meta.title as string).slice(0, 150),
        summary: "",
        kind: "3d",
        category_slugs: (meta.classification as { categories: string[] }).categories,
        tags: (meta.classification as { tags: string[] }).tags,
        source_statement: (meta.source as { statement: string }).statement,
        license_statement: "CC0-1.0",
      });
      if (createRes.status < 200 || createRes.status >= 300 || !createRes.data.asset_id) {
        throw new Error(`创建 ${job.slug} 失败：${createRes.status} ${JSON.stringify(createRes.data)}`);
      }
      assetId = Number(createRes.data.asset_id);
    }

    const upRes = await adminReq("POST", `/api/admin/assets/${assetId}/bundle/`, new Uint8Array(zipBuf), "application/zip");
    if (upRes.status < 200 || upRes.status >= 300) throw new Error(`上传 ${job.slug} 失败：${JSON.stringify(upRes.data)}`);
    const compRes = await adminReq("POST", `/api/admin/assets/${assetId}/bundle/complete/`, {});
    if (compRes.status < 200 || compRes.status >= 300) throw new Error(`投递校验 ${job.slug} 失败：${JSON.stringify(compRes.data)}`);

    await waitFor(async () => {
      const a = await prisma.asset.findUnique({ where: { id: BigInt(assetId) }, select: { status: true, previewFailReason: true } });
      if (a?.status === "reviewed") return true;
      if (a?.status === "rejected") throw new Error(`Worker 校验退回：${a.previewFailReason}`);
      return null;
    }, 60_000, `${job.slug} 校验通过`);

    const pubRes = await adminReq("POST", `/api/admin/assets/${assetId}/review/`, { decision: "publish" });
    if (pubRes.status < 200 || pubRes.status >= 300) throw new Error(`发布 ${job.slug} 失败：${JSON.stringify(pubRes.data)}`);
    const published = await prisma.asset.findUnique({ where: { id: BigInt(assetId) }, select: { version: true } });
    await waitFor(async () => {
      const o = await prisma.assetPublishOutbox.findFirst({ where: { assetId: BigInt(assetId), version: BigInt(published?.version ?? 1) } });
      return o?.status === "processed" ? true : null;
    }, 30_000, `${job.slug} Outbox 处理完成`);

    console.log(`[ok] ${job.slug} (#${assetId}) 已上架 · ${info.polyCount} 面 · bbox ${info.bbox.join("×")} mm`);
    results.push({ slug: job.slug, status: "published", detail: `#${assetId}` });
  }

  const publishedCount = await prisma.asset.count({ where: { status: "published" } });
  console.log(`\n完成：新建上架 ${results.filter((r) => r.status === "published").length} 个，跳过 ${results.filter((r) => r.status === "skipped").length} 个；当前全站已上架总数 ${publishedCount}。`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
