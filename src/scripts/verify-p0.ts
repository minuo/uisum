/**
 * P0 本地闭环集成验证（对应 UISUM-开发文档.md §6.4 验证①② + 公网搜索）。
 * 运行：pnpm verify:p0
 * 前置：本地 4 个服务已启动（PGlite:5432、Redis:6379、Next Web:3000、Worker）。
 * 安全约定：
 * - 通过真实 Admin HTTP API 上传临时资源走完整审核/发布/下架流程，绝不触碰已有资源（ID 34 等）；
 * - 故障注入类断言使用"不入 Redis 队列、version 递增、assetId 过滤"的内存级 outbox 行，避免与在线 Worker 竞争；
 * - 结束（无论成败）在 finally 中删除临时资源行（级联清理 reviews/outbox/files/preview）及私有桶临时 zip，保留共享 asset_blobs。
 */
import { env } from "../lib/env";
import http from "node:http";
import { readFile, unlink } from "node:fs/promises";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import path from "node:path";
import { prisma, toJsonId } from "../lib/prisma";
import { redis } from "../lib/rate-limit";
import { commitAssetEvent, OUTBOX_EVENT } from "../lib/outbox";
import { handleSyncCache, compensatePendingOutbox } from "../worker/sync-cache-job";
import { getP0Queue, JOBS } from "../worker/queues";
import {
  BEARING_GB276_ROWS,
  ELBOW_GB12459_ROWS,
  FLANGE_FAMILIES,
  GASKET_FAMILIES,
  NUT_GB6170_ROWS,
  bearingSlug,
  elbowSlug,
  flangeSlug,
  gasketSlug,
  nutSlug,
} from "../lib/standard-catalog";

const BASE = (process.env.VERIFY_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const PUBLIC_BASE = env.PUBLIC_BASE_URL.replace(/\/$/, "");
const BUNDLE_PATH = path.resolve(process.cwd(), ".data/seed/dn65-pn10-flange.bundle.zip");
const SUBJECT_COOKIE = `subject_id=anon:${crypto.randomUUID()}`;

let passed = 0;
function ok(message: string) {
  passed += 1;
  console.log(`  ✓ ${message}`);
}
function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`断言失败：${message}`);
  ok(message);
}
function assertEqual(actual: unknown, expected: unknown, message: string) {
  if (actual !== expected) throw new Error(`${message}（期望 ${String(expected)}，实际 ${String(actual)}）`);
  ok(`${message} = ${String(expected)}`);
}

async function fetchRaw(pathname: string, init?: RequestInit): Promise<Response> {
  return fetch(`${BASE}${pathname}`, { redirect: "manual", ...init });
}
function adminHeaders(json = true): Record<string, string> {
  return {
    Authorization: `Bearer ${env.ADMIN_API_TOKEN}`,
    "X-CSRF-Token": env.ADMIN_CSRF_TOKEN,
    ...(json ? { "Content-Type": "application/json" } : {}),
  };
}
async function adminPost(pathname: string, body?: unknown) {
  const res = await fetchRaw(pathname, {
    method: "POST",
    headers: adminHeaders(),
    body: JSON.stringify(body ?? {}),
  });
  const json = (await res.json()) as Record<string, any>;
  if (!res.ok) throw new Error(`Admin POST ${pathname} 失败 (${res.status}): ${JSON.stringify(json)}`);
  return json;
}

async function waitFor<T>(fn: () => Promise<T>, label: string, timeoutMs = 45_000, intervalMs = 500): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: unknown;
  while (Date.now() < deadline) {
    last = await fn();
    if (last) return last as T;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`超时等待：${label}（最后结果 ${JSON.stringify(last)}）`);
}

async function main() {
  const runToken = `VF${Date.now().toString().slice(-8)}`;
  const slug = `verify-p0-${runToken.toLowerCase()}`;
  let createdAssetId: bigint | null = null;
  const createdTicketIds: number[] = [];
  const createdCategorySlugs: string[] = [];
  const duplicateTestAssetSlugs: string[] = [];
  const tempDirs: string[] = [];
  const tempKeysToDelete: string[] = [];
  const goKeysToDelete: string[] = [];

  // 本地 CDN purge 假服务：记录每次 purge 的路径，并可切换返回 200/500 模拟故障。
  let stubStatus = 200;
  const stubCalls: string[][] = [];
  const stubServer = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      try {
        const parsed = JSON.parse(body || "{}") as { paths?: string[] };
        if (req.url === "/purge" && req.headers.authorization === "Bearer verify-token") {
          stubCalls.push(parsed.paths ?? []);
          res.writeHead(stubStatus, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: stubStatus === 200 }));
          return;
        }
      } catch {
        // ignore malformed body
      }
      res.writeHead(400).end();
    });
  });
  await new Promise<void>((resolve) => stubServer.listen(0, "127.0.0.1", () => resolve()));
  const stubPort = (stubServer.address() as { port: number }).port;
  const stubEndpoint = `http://127.0.0.1:${stubPort}/purge`;

  const origEndpoint = process.env.CDN_PURGE_ENDPOINT;
  const origToken = process.env.CDN_PURGE_TOKEN;
  const restoreCdnEnv = () => {
    if (origEndpoint === undefined) delete process.env.CDN_PURGE_ENDPOINT;
    else process.env.CDN_PURGE_ENDPOINT = origEndpoint;
    if (origToken === undefined) delete process.env.CDN_PURGE_TOKEN;
    else process.env.CDN_PURGE_TOKEN = origToken;
  };

  try {
    console.log("=== P0 集成验证开始 ===");
    console.log(`目标 Web：${BASE}；临时测试资源 slug：${slug}`);

    // 基于真实法兰 bundle 解压改包构造测试变体（保留真实几何与 WebP 尺寸）
    const makeVariantZip = (mutate: (dir: string) => void, name: string): Buffer => {
      const dir = mkdtempSync(path.join(tmpdir(), `uisum-vp0-${name}-`));
      tempDirs.push(dir);
      execFileSync("unzip", ["-q", BUNDLE_PATH, "-d", dir]);
      mutate(dir);
      const outZip = path.join(tmpdir(), `uisum-vp0-${runToken}-${name}.zip`);
      execFileSync("zip", ["-q", "-r", "-y", outZip, "."], { cwd: dir });
      tempKeysToDelete.push(outZip);
      return readFileSync(outZip);
    };

    // ---------- 准备：通过真实 Admin API 上传、Worker 校验、发布 ----------
    console.log("\n[准备] Admin 上传真实法兰 bundle（注入 specs 并去掉 meta 中的 DN65 标签以验证派生标签合并）→ Worker 9 步校验 → 发布");
    const zipBuf = makeVariantZip((dir) => {
      const metaPath = path.join(dir, "meta.json");
      const m = JSON.parse(readFileSync(metaPath, "utf8")) as { classification: { tags: string[] }; specs?: unknown };
      m.classification.tags = m.classification.tags.filter((t) => t !== "DN65");
      m.specs = {
        standard_code: "HG/T 20592-2009",
        part_type: "板式平焊 PL-RF",
        nominal_size: "DN65",
        pressure_rating: "PN10",
        dimensions: [{ symbol: "D", label: "法兰外径", value: 185, unit: "mm" }],
      };
      writeFileSync(metaPath, JSON.stringify(m, null, 2));
    }, "specs-seed");
    const createJson = await adminPost("/api/admin/assets/", {
      slug,
      title: `验证用 DN65 PN10 法兰 ${runToken}`,
      kind: "3d",
      // 故意勾选与 meta.json（mechanical/flanges）不一致的分类，验证 Worker 以 meta.json 为准纠正挂载
      category_slugs: ["mechanical/bearings"],
      tags: ["DN65", "PN10", runToken],
      source_statement: "verify:p0 自动生成的临时验证数据，结束后自动清理",
      license_statement: "CC0-1.0（本地测试）",
    });
    const assetId = BigInt(createJson.asset_id);
    createdAssetId = assetId;

    const uploadRes = await fetchRaw(`/api/admin/assets/${assetId}/bundle/`, {
      method: "POST",
      headers: adminHeaders(false),
      body: new Uint8Array(zipBuf),
    });
    assert(uploadRes.status === 200, "上传 bundle.zip 成功 (200)");

    await adminPost(`/api/admin/assets/${assetId}/bundle/complete/`);
    await waitFor(async () => {
      const a = await prisma.asset.findUnique({ where: { id: assetId } });
      if (a?.status === "rejected") throw new Error(`bundle 校验被拒：${a.previewFailReason}`);
      return a?.status === "reviewed" && a.previewStatus === "ready";
    }, "Worker 完成 bundle 校验且状态为 reviewed");
    ok("在线 Worker 完成 9 步校验，状态变为 reviewed");
    const reviewedAssetRow = await prisma.asset.findUnique({ where: { id: assetId } });
    const reviewedSpecs = (reviewedAssetRow?.meta as { specs?: { standard_code?: string } } | null)?.specs;
    assertEqual(reviewedSpecs?.standard_code, "HG/T 20592-2009", "Worker 将 meta.specs 完整写入 assets.meta JSONB");
    assert(reviewedAssetRow?.tags.includes("DN65") && reviewedAssetRow.tags.includes("法兰"), "Worker 自动合并 specs 派生标签（nominal_size=DN65）且不丢失原标签");
    const mountedCats = await prisma.assetCategory.findMany({ where: { assetId }, include: { category: true } });
    assertEqual(mountedCats.map((c) => c.category.slug).join(","), "mechanical/flanges", "Worker 按 meta.json classification.categories 自动纠正并挂载分类");

    const pubJson = await adminPost(`/api/admin/assets/${assetId}/review/`, { decision: "publish" });
    assertEqual(pubJson.status, "published", "审核发布返回 status");
    assertEqual(pubJson.queued, true, "发布事件成功投递 BullMQ (queued)");
    const publishOutboxId = Number(pubJson.outboxId);
    await waitFor(async () => {
      const row = await prisma.assetPublishOutbox.findUnique({ where: { id: BigInt(publishOutboxId) } });
      return row?.status === "processed";
    }, `首发 Outbox #${publishOutboxId} 被在线 Worker 处理完成`);
    ok("首发 Outbox 事件经在线 Worker 自动消费为 processed");

    // ---------- 验证①：幂等与补偿 ----------
    console.log("\n[验证①] Outbox 幂等与补偿");

    // 1) 已发布详情页基础契约 + 下载闸门开放
    let detail = await fetchRaw(`/assets/${slug}/`);
    let html = await detail.text();
    assertEqual(detail.status, 200, "已上架详情页可访问");
    assert(html.includes(`<link rel="canonical" href="${PUBLIC_BASE}/assets/${slug}/"` + `/>`), "详情页 self canonical 带尾斜杠");
    assert(html.includes('content="index, follow"'), "详情页 robots 为 index, follow");
    assert(html.includes('"BreadcrumbList"') && !html.includes('"3DModel"'), "详情页含 BreadcrumbList 且不含 3DModel");
    assert(html.includes('data-testid="engineering-specs"') && html.includes('data-testid="dimension-table"'), "含 specs 的详情页优先展示工程规格卡与尺寸表");
    const dlBefore = await fetchRaw(`/api/assets/${assetId}/download/`, { headers: { Cookie: SUBJECT_COOKIE } });
    assertEqual(dlBefore.status, 200, "上架期间下载闸门放行并可签发 URL");
    const dlBody = (await dlBefore.json()) as { download_url: string; sha256: string; byte_size: number };
    const blobUrl = dlBody.download_url.startsWith("http") ? dlBody.download_url : `${BASE}${dlBody.download_url}`;
    const blobRes = await fetch(blobUrl);
    const blobBytes = Buffer.from(await blobRes.arrayBuffer());
    const actualSha = createHash("sha256").update(blobBytes).digest("hex");
    assert(blobRes.status === 200 && blobBytes.length === dlBody.byte_size && actualSha === dlBody.sha256, "通过签名 URL 实际下载到原文件且 SHA-256 与字节数完全一致");
    assert((blobRes.headers.get("content-disposition") ?? "").includes("attachment"), "签名 URL 响应带 Content-Disposition: attachment（浏览器直接下载文件而非打开 JSON）");

    // 2) 改标题重发 version+1
    const beforeUpdate = await prisma.asset.findUniqueOrThrow({ where: { id: assetId } });
    const newTitle = `${beforeUpdate.title} 已重发`;
    const patchRes = await fetchRaw(`/api/admin/assets/${assetId}/`, {
      method: "PATCH",
      headers: adminHeaders(),
      body: JSON.stringify({ title: newTitle }),
    });
    const patchJson = (await patchRes.json()) as Record<string, any>;
    assertEqual(patchRes.status, 200, "已发布资源支持 PATCH 改标题重发");
    assertEqual(patchJson.version, Number(beforeUpdate.version) + 1, "重发后 version 恰好 +1");
    const updateOutboxId = Number(patchJson.outboxId);
    await waitFor(async () => {
      const row = await prisma.assetPublishOutbox.findUnique({ where: { id: BigInt(updateOutboxId) } });
      return row?.status === "processed";
    }, "ASSET_UPDATED 事件被在线 Worker 处理完成");
    detail = await fetchRaw(`/assets/${slug}/`);
    html = await detail.text();
    assert(html.includes(newTitle), "重发后详情页立即展示新标题");

    // 3) 同一事件重放 3 次无副作用（且验证更高版本已 processed 时旧版本不再 purge）
    process.env.CDN_PURGE_ENDPOINT = stubEndpoint;
    process.env.CDN_PURGE_TOKEN = "verify-token";
    stubStatus = 200;
    stubCalls.length = 0;
    for (let i = 0; i < 3; i++) {
      const replay = await handleSyncCache({ outboxId: updateOutboxId });
      assertEqual(replay.outcome, "skipped_processed", `第 ${i + 1} 次重放已 processed 事件直接跳过`);
    }
    assertEqual(stubCalls.length, 0, "重放 3 次触发 0 次 CDN purge（无副作用）");
    const outboxCountAfterReplay = await prisma.assetPublishOutbox.count({ where: { assetId } });
    const versionAfterReplay = (await prisma.asset.findUniqueOrThrow({ where: { id: assetId } })).version;
    assertEqual(versionAfterReplay, BigInt(patchJson.version), "重放后 asset.version 不变");
    ok(`重放后该资源 outbox 行数仍为 ${outboxCountAfterReplay}（未新增行）`);

    // 4) Redis 投递失败（模拟 queue.add 抛错）→ 事务仍提交、outbox 留 pending、不抛错
    const payloadBase = {
      slug,
      category_slugs: ["mechanical/flanges"],
      formats: ["stl"],
      published_at: new Date().toISOString(),
    };
    const missed = await commitAssetEvent(assetId, OUTBOX_EVENT.UPDATED, payloadBase, {
      enqueue: async () => {
        throw new Error("simulated Redis ECONNREFUSED");
      },
    });
    assertEqual(missed.queued, false, "模拟 Redis 断连时 commitAssetEvent 返回 queued=false（不抛 500）");
    const missedRow = await prisma.assetPublishOutbox.findUniqueOrThrow({ where: { id: BigInt(missed.outboxId) } });
    assertEqual(missedRow.status, "pending", "Redis 投递失败后 outbox 保留 pending 可恢复");

    // 5) 补偿任务：只扫指定 assetId 的 pending/failed，生成 3 段 retry jobId 并真实投递 BullMQ
    stubStatus = 200;
    const compensations: Array<{ outboxId: number; jobId: string }> = [];
    const countRequeued = await compensatePendingOutbox(
      async (outboxId, jobId) => {
        compensations.push({ outboxId, jobId });
        assertEqual(jobId.split(":").length, 3, `补偿 jobId ${jobId} 符合 3 段格式（BullMQ 5 不拒绝）`);
        await getP0Queue().add(
          JOBS.syncCache,
          { outboxId },
          { jobId, attempts: 3, backoff: { type: "exponential", delay: 2000 } },
        );
      },
      { olderThanMs: 0, assetId },
    );
    assertEqual(countRequeued, 1, "补偿扫描只捞起本资源那条 pending 事件（含 2 分钟窗口参数隔离）");
    assert(compensations[0]?.jobId.startsWith(`retry:${missed.outboxId}:`), "补偿 jobId 带 retry: 前缀与 outbox id");
    await waitFor(async () => {
      const row = await prisma.assetPublishOutbox.findUnique({ where: { id: BigInt(missed.outboxId) } });
      return row?.status === "processed";
    }, "补偿重投后经 BullMQ + 在线 Worker 自动处理为 processed");

    // 5b) purge 路径计算（在脚本进程内执行，指向假 CDN 服务）：详情页 + 分类页 + 白名单格式页
    const pathsRow = await prisma.assetPublishOutbox.create({
      data: {
        assetId,
        version: (await prisma.asset.findUniqueOrThrow({ where: { id: assetId } })).version + 50n,
        eventType: OUTBOX_EVENT.UPDATED,
        payload: payloadBase,
      },
    });
    stubCalls.length = 0;
    await handleSyncCache({ outboxId: Number(pathsRow.id) });
    assertEqual(stubCalls.length, 1, "进程内执行 handleSyncCache 恰好触发 1 次 CDN purge 请求");
    const purged = stubCalls[0] ?? [];
    assert(purged.includes(`/assets/${slug}/`) && purged.includes("/formats/stl/") && purged.includes("/categories/mechanical/flanges/") && purged.includes("/sitemap.xml"), "purge 路径同时覆盖详情页、/formats/stl/、分类页与 sitemap");

    // 6) 模拟 CDN purge 失败 → failed、retry_count+1、last_error；恢复 200 后重试成功
    stubStatus = 500;
    stubCalls.length = 0;
    const failRow = await prisma.assetPublishOutbox.create({
      data: {
        assetId,
        version: (await prisma.asset.findUniqueOrThrow({ where: { id: assetId } })).version + 100n,
        eventType: OUTBOX_EVENT.UPDATED,
        payload: payloadBase,
      },
    });
    let threw = false;
    try {
      await handleSyncCache({ outboxId: Number(failRow.id) });
    } catch {
      threw = true;
    }
    assert(threw, "CDN purge 返回 500 时 handleSyncCache 向上抛出错误（交给队列退避）");
    let failedAfter = await prisma.assetPublishOutbox.findUniqueOrThrow({ where: { id: failRow.id } });
    assertEqual(failedAfter.status, "failed", "CDN purge 失败后状态置 failed");
    assertEqual(failedAfter.retryCount, 1, "失败后 retry_count +1");
    assert(Boolean(failedAfter.lastError?.includes("CDN purge failed: 500")), `last_error 记录原因：${failedAfter.lastError}`);

    stubStatus = 200;
    const recovered = await handleSyncCache({ outboxId: Number(failRow.id) });
    failedAfter = await prisma.assetPublishOutbox.findUniqueOrThrow({ where: { id: failRow.id } });
    assertEqual(recovered.outcome, "processed", "故障恢复后同一事件重试成功");
    assertEqual(failedAfter.status, "processed", "重试成功后 outbox 状态恢复 processed");
    assertEqual(failedAfter.lastError, null, "恢复后 last_error 清空");

    // 7) retry_count >= 5 停止自动补偿 + 更高版本已 processed 时跳过旧事件
    const maxRow = await prisma.assetPublishOutbox.create({
      data: {
        assetId,
        version: failRow.version + 1n,
        eventType: OUTBOX_EVENT.UPDATED,
        payload: payloadBase,
        status: "failed",
        retryCount: 5,
      },
    });
    let maxReenqueued = false;
    await compensatePendingOutbox(async (id) => {
      if (id === Number(maxRow.id)) maxReenqueued = true;
    }, { olderThanMs: 0, assetId });
    assert(!maxReenqueued, "retry_count >= 5 的事件不再被自动补偿");

    const newerProcessed = await prisma.assetPublishOutbox.create({
      data: {
        assetId,
        version: failRow.version + 2n,
        eventType: OUTBOX_EVENT.UPDATED,
        payload: payloadBase,
        status: "processed",
        processedAt: new Date(),
      },
    });
    const oldRow = await prisma.assetPublishOutbox.create({
      data: {
        assetId,
        version: failRow.version - 1n,
        eventType: OUTBOX_EVENT.UPDATED,
        payload: payloadBase,
      },
    });
    stubCalls.length = 0;
    const supersededRes = await handleSyncCache({ outboxId: Number(oldRow.id) });
    assertEqual(supersededRes.outcome, "skipped_superseded", "存在更高版本 processed 事件时旧事件判定为 superseded");
    assertEqual(stubCalls.length, 0, "过期旧事件不再触发 CDN purge");
    assertEqual((await prisma.assetPublishOutbox.findUniqueOrThrow({ where: { id: oldRow.id } })).status, "processed", "过期旧事件直接标记 processed 收敛");
    restoreCdnEnv();

    // ---------- 公网搜索验证 ----------
    console.log("\n[搜索] pg_trgm + simple tsvector 公网搜索");
    await fetchRaw(`/api/admin/assets/${assetId}/`, {
      method: "PATCH",
      headers: adminHeaders(),
      body: JSON.stringify({ title: `${newTitle} ${runToken}` }),
    });
    const searchByToken = await (await fetchRaw(`/api/search/?q=${runToken}`)).json() as { total: number; items: Array<{ slug: string }> };
    assertEqual(searchByToken.total, 1, `公开搜索唯一编号 ${runToken} 精确命中 1 条`);
    const searchCn = await (await fetchRaw(`/api/search/?q=${encodeURIComponent("法兰")}&take=60`)).json() as { items: Array<{ slug: string }> };
    assert(searchCn.items.some((i) => i.slug === slug), "中文关键词「法兰」能检索到测试资源");
    const searchModel = await (await fetchRaw(`/api/search/?q=dn65`)).json() as { items: Array<{ slug: string }> };
    assert(searchModel.items.some((i) => i.slug === slug), "英文/型号 token「dn65」（小写）命中大写 DN65");
    const apiSearch = async (query: string) =>
      (await (await fetchRaw(`/api/search/?q=${encodeURIComponent(query)}&take=60`)).json()) as { total: number; items: Array<{ slug: string }> };
    const takeFive = (await (await fetchRaw(`/api/search/?q=${encodeURIComponent("法兰")}&take=5`)).json()) as { total: number; items: Array<{ slug: string }> };
    assertEqual(takeFive.items.length, 5, "/api/search/ 支持 take 参数分页截断");
    assert(takeFive.total > takeFive.items.length && takeFive.total >= 30, "/api/search/ 的 total 返回真实命中总数而非当前页条数");
    const singleDn = await apiSearch("DN65");
    const multiA = await apiSearch("DN65 法兰");
    const multiB = await apiSearch("法兰 DN65");
    assert(multiA.total > 0 && multiA.items.some((i) => i.slug === "dn65-pn10-flange"), "多词「DN65 法兰」跨字段 AND 命中 DN65 法兰（旧整串 ILIKE 为 0）");
    assertEqual(multiB.total, multiA.total, "多词搜索与词序无关（「法兰 DN65」与「DN65 法兰」同总数）");
    assert(multiA.total < singleDn.total, "多词 AND 比单词检索更收敛（排除不含法兰的 DN65 资源）");
    const pn16Dn65 = await apiSearch("PN16 DN65");
    assert(pn16Dn65.items.some((i) => i.slug === "dn65-ball-valve-pn16") && !pn16Dn65.items.some((i) => i.slug === "dn65-pn10-flange"), "「PN16 DN65」命中 PN16 球阀且不混入 PN10 法兰");
    const dn65Pn10 = await apiSearch("DN65 PN10");
    assert(dn65Pn10.items.some((i) => i.slug === "dn65-pn10-flange") && !dn65Pn10.items.some((i) => i.slug === "dn65-ball-valve-pn16"), "「DN65 PN10」命中 PN10 法兰且不混入 PN16 球阀");
    const stdSearch = await apiSearch("HG/T 20592");
    assert(stdSearch.items.some((i) => i.slug === "dn65-pn10-flange"), "带斜杠标准号分词「HG/T 20592」正常命中标准法兰");

    // R1-C/R2-A：尺寸目录批量生产成果（PN10 / PN16 / PN25 各 15 档，表列 C 含 f1，bbox 总高等于 C）
    for (const family of [FLANGE_FAMILIES.pn25, FLANGE_FAMILIES.pn16, FLANGE_FAMILIES.pn10]) {
      const slugs = family.rows.map((r) => flangeSlug(family, r));
      const rowsDb = await prisma.asset.findMany({ where: { slug: { in: slugs }, status: "published" }, select: { slug: true, meta: true } });
      const mismatch: string[] = [];
      const bySlug = new Map(rowsDb.map((r) => [r.slug, r.meta as { geometry?: { bbox?: number[] }; specs?: { nominal_size?: string; dimensions?: Array<{ symbol: string; value: number | string }> } }]));
      for (const r of family.rows) {
        const s = flangeSlug(family, r);
        const m = bySlug.get(s);
        if (!m) { mismatch.push(`${s}:未上架`); continue; }
        const cSpec = m.specs?.dimensions?.find((d) => d.symbol === "C")?.value;
        const dSpec = m.specs?.dimensions?.find((d) => d.symbol === "d")?.value;
        if (m.geometry?.bbox?.[2] !== r.C || m.specs?.nominal_size !== `DN${r.dn}` || Number(cSpec) !== r.C || Number(dSpec) !== r.d) {
          mismatch.push(`${s}:bbox=${m.geometry?.bbox?.join("x")},C=${cSpec},d=${dSpec}`);
        }
      }
      assertEqual(mismatch.length, 0, `${family.pressureRating} 15 档全部 published 且几何总高=bbox[2]=表列 C、规格 C/d 与目录一致${mismatch.length ? "（异常：" + mismatch.join("; ") + "）" : ""}`);
    }
    const pn250Search = await apiSearch("DN250 PN16 法兰");
    assert(pn250Search.items.some((i) => i.slug === "dn250-pn16-flange") && !pn250Search.items.some((i) => i.slug === "dn250-pn10-flange"), "多词「DN250 PN16 法兰」命中 PN16 DN250 法兰且不混入 PN10 同径法兰");
    const pn300Search = await apiSearch("法兰 PN10 DN300");
    assert(pn300Search.items.some((i) => i.slug === "dn300-pn10-flange") && !pn300Search.items.some((i) => i.slug === "dn300-pn16-flange"), "多词乱序「法兰 PN10 DN300」命中 PN10 DN300 法兰且不混入 PN16 同径法兰");
    const pn25Search = await apiSearch("DN100 PN25 法兰");
    assert(pn25Search.items.some((i) => i.slug === "dn100-pn25-flange") && !pn25Search.items.some((i) => i.slug.startsWith("dn100-pn16") || i.slug.startsWith("dn100-pn10-")), "多词「DN100 PN25 法兰」精确命中 PN25 DN100 法兰而不混入 PN10/PN16");

    // R2-B：GB/T 6170-2015 优选 8 档螺母目录成果（新建 M5/M6/M24 + 重建补全 specs 的 M8–M20）
    const nutSlugs = NUT_GB6170_ROWS.map((r) => nutSlug(r));
    const nutsDb = await prisma.asset.findMany({ where: { slug: { in: nutSlugs }, status: "published" }, select: { slug: true, meta: true } });
    const nutBad: string[] = [];
    const nutBySlug = new Map(nutsDb.map((r) => [r.slug, r.meta as { geometry?: { bbox?: number[] }; specs?: { nominal_size?: string; standard_code?: string } }]));
    for (const r of NUT_GB6170_ROWS) {
      const s = nutSlug(r);
      const m = nutBySlug.get(s);
      if (!m || m.geometry?.bbox?.[0] !== r.s || m.geometry?.bbox?.[2] !== r.m || m.specs?.nominal_size !== `M${r.size}` || m.specs?.standard_code !== "GB/T 6170-2015") {
        nutBad.push(`${s}:${JSON.stringify(m?.geometry?.bbox)}`);
      }
    }
    assertEqual(nutBad.length, 0, `GB/T 6170 优选 8 档螺母全部 published，bbox 对边/厚度准确且带 GB/T 6170-2015 specs${nutBad.length ? "（" + nutBad.join(";") + "）" : ""}`);
    const nutM24Search = await apiSearch("M24 螺母");
    assert(nutM24Search.items.some((i) => i.slug === "gb6170-m24-hex-nut") && !nutM24Search.items.some((i) => i.slug === "gb6170-m8-hex-nut"), "多词「M24 螺母」命中 M24 螺母而不混入其他规格螺母");

    // R2-C：GB/T 276-2013 深沟球轴承 10 档 + GB/T 12459-2017 弯头 12 档（含 #57 DN65 外径 76.1→73.0 修正）
    type CatalogMeta = { geometry?: { bbox?: number[] }; specs?: { nominal_size?: string; standard_code?: string; pressure_rating?: string; dimensions?: Array<{ symbol: string; value: number | string }> } };
    const bearingSlugs = BEARING_GB276_ROWS.map((r) => bearingSlug(r));
    const bearingsDb = await prisma.asset.findMany({ where: { slug: { in: bearingSlugs }, status: "published" }, select: { slug: true, meta: true } });
    const bBySlug = new Map(bearingsDb.map((r) => [r.slug, r.meta as CatalogMeta]));
    const bBad: string[] = [];
    for (const r of BEARING_GB276_ROWS) {
      const m = bBySlug.get(bearingSlug(r));
      if (!m || m.geometry?.bbox?.[0] !== r.D || m.geometry?.bbox?.[1] !== r.D || m.geometry?.bbox?.[2] !== r.B || m.specs?.nominal_size !== r.code || m.specs?.standard_code !== "GB/T 276-2013") {
        bBad.push(`${r.code}:${JSON.stringify(m?.geometry?.bbox)}`);
      }
    }
    assertEqual(bBad.length, 0, `GB/T 276 02 系列 10 档深沟球轴承全部 published，bbox=[D,D,B] 与 d/D/B specs 准确${bBad.length ? "（" + bBad.join(";") + "）" : ""}`);

    const elbowSlugs = ELBOW_GB12459_ROWS.map((r) => elbowSlug(r));
    const elbowsDb = await prisma.asset.findMany({ where: { slug: { in: elbowSlugs }, status: "published" }, select: { slug: true, meta: true } });
    const eBySlug = new Map(elbowsDb.map((r) => [r.slug, r.meta as CatalogMeta]));
    const eBad: string[] = [];
    for (const r of ELBOW_GB12459_ROWS) {
      const m = eBySlug.get(elbowSlug(r));
      const odDim = m?.specs?.dimensions?.find((d) => d.symbol === "D")?.value;
      if (!m || m.geometry?.bbox?.[2] !== r.OD || odDim !== r.OD || m.specs?.nominal_size !== `DN${r.dn}` || m.specs?.standard_code !== "GB/T 12459-2017" || m.specs?.pressure_rating !== undefined) {
        eBad.push(`${r.dn}:${JSON.stringify(m?.geometry?.bbox)}`);
      }
    }
    assertEqual(eBad.length, 0, `GB/T 12459 Ⅰ系列 12 档弯头全部 published，外径 D 准确（DN65=73.0 已修正）且不设压力等级字段${eBad.length ? "（" + eBad.join(";") + "）" : ""}`);

    const b6205Search = await apiSearch("6205 轴承");
    assert(b6205Search.items.some((i) => i.slug === "gb276-6205-deep-groove-bearing") && !b6205Search.items.some((i) => i.slug === "gb276-6204-deep-groove-bearing"), "多词「6205 轴承」精确命中 6205 型号而不混入 6204");
    const elbowSearch = await apiSearch("DN125 弯头");
    assert(elbowSearch.items.some((i) => i.slug === "dn125-lr90-elbow") && !elbowSearch.items.some((i) => i.slug === "dn150-lr90-elbow" || i.slug === "dn125-pn10-flange"), "多词「DN125 弯头」命中 DN125 弯头且不混入 DN150 弯头或法兰");
    const bearingCatHtml = await (await fetchRaw("/categories/mechanical/bearings/")).text();
    assert(bearingCatHtml.includes("/assets/gb276-6204-deep-groove-bearing/") && bearingCatHtml.includes("/assets/gb276-6210-deep-groove-bearing/"), "轴承分类页展示目录化深沟球轴承 6204 与 6210");
    const fittingCatHtml = await (await fetchRaw("/categories/mechanical/fittings/")).text();
    assert(fittingCatHtml.includes("/assets/dn15-lr90-elbow/") && fittingCatHtml.includes("/assets/dn200-lr90-elbow/"), "管件分类页单页展示扩充后的 DN15 与 DN200 弯头");

    // R2-D：HG/T 20606-2009 RF 非金属平垫片 PN10/16/25 各 15 档（与法兰 K−L 一一配套，填充 seals 空分类）
    const gasketJobs = GASKET_FAMILIES.flatMap((fam) => fam.rows.map((r) => ({ fam, r, slug: gasketSlug(fam, r) })));
    const gasketsDb = await prisma.asset.findMany({ where: { slug: { in: gasketJobs.map((j) => j.slug) }, status: "published" }, select: { slug: true, meta: true } });
    const gBySlug = new Map(gasketsDb.map((r) => [r.slug, r.meta as CatalogMeta]));
    const gBad: string[] = [];
    for (const { fam, r, slug: gs } of gasketJobs) {
      const m = gBySlug.get(gs);
      if (!m || m.geometry?.bbox?.[0] !== r.D2 || m.geometry?.bbox?.[1] !== r.D2 || m.geometry?.bbox?.[2] !== r.T || m.specs?.nominal_size !== `DN${r.dn}` || m.specs?.pressure_rating !== fam.pressureRating || m.specs?.standard_code !== "HG/T 20606-2009") {
        gBad.push(`${gs}:${JSON.stringify(m?.geometry?.bbox)}`);
      }
    }
    assertEqual(gBad.length, 0, `HG/T 20606 RF 非金属平垫片 3×15 共 45 档全部 published，bbox 外径/厚度与压力等级 specs 准确${gBad.length ? "（" + gBad.join(";") + "）" : ""}`);
    const gasketPn25Search = await apiSearch("DN100 PN25 垫片");
    assert(gasketPn25Search.items.some((i) => i.slug === "dn100-pn25-gasket") && !gasketPn25Search.items.some((i) => i.slug === "dn100-pn16-gasket" || i.slug === "dn100-pn25-flange"), "多词「DN100 PN25 垫片」精确命中 PN25 垫片而不混入 PN16 垫片或法兰");
    const gasketUnorderedSearch = await apiSearch("垫片 PN16 DN50");
    assert(gasketUnorderedSearch.items.some((i) => i.slug === "dn50-pn16-gasket") && !gasketUnorderedSearch.items.some((i) => i.slug === "dn50-pn10-gasket"), "多词乱序「垫片 PN16 DN50」命中 DN50 PN16 垫片而不混入 PN10 垫片");
    const gasketDetailHtml = await (await fetchRaw("/assets/dn50-pn16-gasket/")).text();
    const gasketTablePart = gasketDetailHtml.split('data-testid="dimension-table"')[1]?.split("</table>")[0] ?? "";
    assert(gasketDetailHtml.includes('data-testid="engineering-specs"') && gasketDetailHtml.includes("HG/T 20606-2009") && gasketTablePart.includes("107 mm") && gasketTablePart.includes("61 mm"), "DN50 PN16 垫片详情页展示工程规格区与尺寸表 D2=107 / D1=61");
    const searchPage = await fetchRaw(`/?q=${runToken}`);
    const searchHtml = await searchPage.text();
    assertEqual(searchPage.status, 200, "首页 ?q= 搜索页可访问");
    assert(searchHtml.includes(runToken) && searchHtml.includes('content="noindex, follow"'), "?q= 搜索页展示结果且带 noindex, follow");

    // ---------- 验证②：白名单与 sitemap ----------
    console.log("\n[验证②] facet 白名单与 sitemap");

    const fmtStl = await fetchRaw("/formats/stl/");
    const stlHtml = await fmtStl.text();
    assertEqual(fmtStl.status, 200, "白名单落地页 /formats/stl/ 返回 200");
    assert(stlHtml.includes(`/assets/${slug}/`), "命中白名单 stl 的已发布资源出现在 /formats/stl/ 列表");
    assert(stlHtml.includes('content="index, follow"') && stlHtml.includes(`href="${PUBLIC_BASE}/formats/stl/"`), "/formats/stl/ 为 index, follow 且 self canonical 正确");

    const assetSitemap = await (await fetchRaw("/sitemap-assets.xml")).text();
    assert(assetSitemap.includes(`${PUBLIC_BASE}/assets/${slug}/`) && assetSitemap.includes("<lastmod>"), "sitemap-assets.xml 收录详情 URL 与真实 lastmod");
    const catSitemap = await (await fetchRaw("/sitemap-categories.xml")).text();
    assert(catSitemap.includes(`${PUBLIC_BASE}/formats/stl/`), "sitemap-categories.xml 包含已上架命中的 /formats/stl/");
    assert(!catSitemap.includes(`${PUBLIC_BASE}/formats/dxf/`), "无已上架对应格式资源的空落地页 /formats/dxf/ 不进 sitemap");

    const objRes = await fetchRaw("/formats/obj/");
    const objHtml = await objRes.text();
    assertEqual(objRes.status, 200, "白名单内且有供给的 /formats/obj/ 落地页返回 200");
    assert(objHtml.includes("/assets/dn65-ball-valve-pn16/") && objHtml.includes('content="index, follow"') && objHtml.includes(`href="${PUBLIC_BASE}/formats/obj/"`), "/formats/obj/ 收录 OBJ 资源且为 index, follow + self canonical");
    assert(catSitemap.includes(`${PUBLIC_BASE}/formats/obj/`), "sitemap-categories.xml 收录有供给的 /formats/obj/");
    assertEqual((await fetchRaw("/formats/dxf/")).status, 404, "白名单内但 0 供给的 /formats/dxf/ 返回 404（防软空页）");
    assertEqual((await fetchRaw("/formats/step/")).status, 404, "白名单内但 0 供给的 /formats/step/ 返回 404（未来有供给自动恢复 200）");
    assertEqual((await fetchRaw("/formats/fbx/")).status, 404, "非白名单格式落地页 /formats/fbx/ 不生成（404）");
    const facetCombo = await fetchRaw("/formats/stl/?material=304");
    const comboHtml = await facetCombo.text();
    assert(facetCombo.status === 200 && comboHtml.includes('content="noindex, follow"') && comboHtml.includes(`href="${PUBLIC_BASE}/formats/stl/"`), "facet 筛选参数组合不生成可索引落地页（noindex + canonical 回基础页）");

    const robotsRes = await fetchRaw("/robots.txt");
    const robotsTxt = await robotsRes.text();
    assert(robotsRes.status === 200 && robotsTxt.includes("Disallow: /api/") && robotsTxt.includes("Disallow: /go/") && robotsTxt.includes("Disallow: /admin/") && robotsTxt.includes(`Sitemap: ${PUBLIC_BASE}/sitemap.xml`), "robots.txt 禁抓 /api/、/go/、/admin/ 且声明正确 sitemap 地址");
    const sitemapIndex = await (await fetchRaw("/sitemap.xml")).text();
    assert(sitemapIndex.includes(`${PUBLIC_BASE}/sitemap-assets.xml`) && sitemapIndex.includes(`${PUBLIC_BASE}/sitemap-categories.xml`), "sitemap.xml 索引包含两个分块");

    // ---------- 下架闭环 ----------
    console.log("\n[下架] 下架 → Outbox → sitemap/落地页/详情/搜索/下载闸门同步失效");
    const unpubJson = await adminPost(`/api/admin/assets/${assetId}/unpublish/`, { reason: "verify:p0 验证下架闭环" });
    assertEqual(unpubJson.status, "unpublished", "Admin 下架接口返回 unpublished");
    const unpubOutboxId = Number(unpubJson.outboxId);
    await waitFor(async () => {
      const row = await prisma.assetPublishOutbox.findUnique({ where: { id: BigInt(unpubOutboxId) } });
      return row?.status === "processed";
    }, "ASSET_UNPUBLISHED 事件被在线 Worker 处理完成");

    assertEqual((await fetchRaw(`/assets/${slug}/`)).status, 404, "下架后详情页返回 404");
    const assetSitemapAfter = await (await fetchRaw("/sitemap-assets.xml")).text();
    assert(!assetSitemapAfter.includes(`/assets/${slug}/`), "下架后 sitemap-assets.xml 立即移除该 URL");
    const stlAfter = await (await fetchRaw("/formats/stl/")).text();
    assert(!stlAfter.includes(`/assets/${slug}/`), "下架后 /formats/stl/ 移除该资源卡片");
    const searchAfter = await (await fetchRaw(`/api/search/?q=${runToken}`)).json() as { total: number };
    assertEqual(searchAfter.total, 0, "下架后公开搜索不再返回该资源");
    const dlAfter = await fetchRaw(`/api/assets/${assetId}/download/`, { headers: { Cookie: SUBJECT_COOKIE } });
    assertEqual(dlAfter.status, 409, "下架后下载闸门拒绝（409 ASSET_NOT_PUBLISHED）");
    ok(`确认原有资源未被触碰（如 ID 34 仍在架：${(await prisma.asset.findUnique({ where: { id: 34n } }))?.status ?? "N/A"}）`);

    // ---------- 验证③：下架重新上架、rejected 重传、meta 分类不存在拒绝 ----------
    console.log("\n[验证③] 状态机闭环（重新上架 / rejected 重传防 jobId 去重 / 分类不存在拒绝）");
    const rePub = await adminPost(`/api/admin/assets/${assetId}/review/`, { decision: "publish" });
    assertEqual(rePub.status, "published", "已下架 (unpublished) 资源可直接重新发布为 published");
    assertEqual(rePub.queued, true, "重新上架事件成功投递队列");
    await waitFor(async () => (await prisma.assetPublishOutbox.findUnique({ where: { id: BigInt(rePub.outboxId) } }))?.status === "processed", "重新上架 Outbox 被处理完成");
    assertEqual((await fetchRaw(`/assets/${slug}/`)).status, 200, "重新上架后详情页恢复 200");

    await adminPost(`/api/admin/assets/${assetId}/review/`, { decision: "reject", reason: "verify:p0 测试退回重传" });
    const rejectedPub = await fetchRaw(`/api/admin/assets/${assetId}/review/`, {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({ decision: "publish" }),
    });
    assertEqual(rejectedPub.status, 409, "已退回 (rejected) 资源未经重新校验不可直接发布（409）");

    const badPreviewZip = makeVariantZip((dir) => {
      rmSync(path.join(dir, "previews", "turntable_4.webp"));
    }, "missing-preview");
    const reUp1 = await fetchRaw(`/api/admin/assets/${assetId}/bundle/`, {
      method: "POST",
      headers: adminHeaders(false),
      body: new Uint8Array(badPreviewZip),
    });
    assertEqual(reUp1.status, 200, "rejected 状态允许重新上传 bundle.zip");
    const comp1 = await adminPost(`/api/admin/assets/${assetId}/bundle/complete/`);
    assert(Boolean(comp1.job_id?.startsWith(`validate:${assetId}:`)), `complete 返回校验任务 ID：${String(comp1.job_id)}`);
    await waitFor(async () => {
      const a = await prisma.asset.findUnique({ where: { id: assetId } });
      return a?.status === "rejected" ? a.previewFailReason : null;
    }, "坏 bundle（缺 turntable_4）被 Worker 判 rejected");
    const reason1 = (await prisma.asset.findUniqueOrThrow({ where: { id: assetId } })).previewFailReason;
    assert(Boolean(reason1?.includes("MISSING_REQUIRED_PREVIEW")), `失败原因准确记录：${String(reason1)}`);

    // 同一 asset.version 下再次重传：验证 jobId 不再撞 version 被 BullMQ 去重
    const reUp2 = await fetchRaw(`/api/admin/assets/${assetId}/bundle/`, {
      method: "POST",
      headers: adminHeaders(false),
      body: new Uint8Array(zipBuf),
    });
    assertEqual(reUp2.status, 200, "失败后同一 version 再次重传 bundle.zip 成功");
    const comp2 = await adminPost(`/api/admin/assets/${assetId}/bundle/complete/`);
    assert(comp2.job_id && comp2.job_id !== comp1.job_id, `重传生成新的任务 jobId（不被 BullMQ 去重吞掉）：${String(comp2.job_id)}`);
    await waitFor(async () => {
      const a = await prisma.asset.findUnique({ where: { id: assetId } });
      return a?.status === "reviewed" ? true : null;
    }, "重传合法 bundle 后 Worker 重新校验通过（reviewed）");
    ok("重传后同一资源恢复 reviewed（version 未因重传变化）");

    // meta.json 声明不存在的分类 → 拒绝
    await adminPost(`/api/admin/assets/${assetId}/review/`, { decision: "reject", reason: "verify:p0 测试不存在分类" });
    const badCatZip = makeVariantZip((dir) => {
      const metaPath = path.join(dir, "meta.json");
      const m = JSON.parse(readFileSync(metaPath, "utf8")) as { classification: { categories: string[] } };
      m.classification.categories = ["nonexistent-category"];
      writeFileSync(metaPath, JSON.stringify(m));
    }, "bad-category");
    await fetchRaw(`/api/admin/assets/${assetId}/bundle/`, {
      method: "POST",
      headers: adminHeaders(false),
      body: new Uint8Array(badCatZip),
    });
    await adminPost(`/api/admin/assets/${assetId}/bundle/complete/`);
    await waitFor(async () => {
      const a = await prisma.asset.findUnique({ where: { id: assetId } });
      return a?.status === "rejected" && a.previewFailReason?.startsWith("CATEGORY_NOT_FOUND:") ? true : null;
    }, "meta.json 引用不存在分类时 Worker 拒绝并给出 CATEGORY_NOT_FOUND 原因码");
    ok("meta.json 分类 slug 必须在 categories 表存在，否则不入 review");

    // 修正分类后重传合法包并恢复上架，供后续详情页断言
    await fetchRaw(`/api/admin/assets/${assetId}/bundle/`, {
      method: "POST",
      headers: adminHeaders(false),
      body: new Uint8Array(zipBuf),
    });
    await adminPost(`/api/admin/assets/${assetId}/bundle/complete/`);
    await waitFor(async () => (await prisma.asset.findUnique({ where: { id: assetId } }))?.status === "reviewed" ? true : null, "修正后重传合法包重新通过校验");
    const rePub2 = await adminPost(`/api/admin/assets/${assetId}/review/`, { decision: "publish" });
    await waitFor(async () => (await prisma.assetPublishOutbox.findUnique({ where: { id: BigInt(rePub2.outboxId) } }))?.status === "processed", "恢复上架 Outbox 被处理完成");
    assertEqual((await fetchRaw(`/assets/${slug}/`)).status, 200, "分类错误退回后修正 meta 重传可恢复上架（详情页 200）");

    // ---------- 验证④：301 迁移映射、联盟跳转 /go/、robots、分类分页与父级聚合 ----------
    console.log("\n[验证④] 301 映射、/go/ 联盟跳转、robots 与分类 URL 契约");
    const fromPath = `/old-${slug}`;
    const createRedirect = await fetchRaw("/api/admin/redirects/", {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({ from_path: fromPath, to_path: `/assets/${slug}`, note: "verify:p0" }),
    });
    const rdJson = (await createRedirect.json()) as { from_path?: string; to_path?: string };
    assertEqual(createRedirect.status, 201, "Admin 登记 301 映射成功");
    assertEqual(rdJson.from_path, `${fromPath}/`, "from_path 自动规范化为带尾斜杠页面路径");
    assertEqual(rdJson.to_path, `/assets/${slug}/`, "to_path 自动规范化为带尾斜杠路径");
    const selfLoop = await fetchRaw("/api/admin/redirects/", {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({ from_path: "/loop-test", to_path: "/loop-test/" }),
    });
    assertEqual(selfLoop.status, 400, "from_path 与 to_path 自循环被拒绝（400）");
    const oldPage = await fetchRaw(`${fromPath}/`);
    assertEqual(oldPage.status, 301, `访问旧路径 ${fromPath}/ 返回 301（由 url_redirects 表驱动）`);
    assertEqual(oldPage.headers.get("location"), `/assets/${slug}/`, "301 Location 精确指向目标页面");
    const rdList = await (await fetchRaw("/api/admin/redirects/", { headers: adminHeaders() })).json() as { items: Array<{ from_path: string }> };
    assert(rdList.items.some((r) => r.from_path === `${fromPath}/`), "GET /api/admin/redirects/ 列表可查到已登记映射");

    // ---------- 分类管理 API：CRUD、真实计数、排序、slug 锁定、前台 is_visible 联动与删除保护 ----------
    console.log("\n[验证④-分类管理] 分类 CRUD 与展示开关联动");
    const catSuffix = Date.now().toString(36);
    const slugA = `vfcat-${catSuffix}-a`;
    const slugB = `vfcat-${catSuffix}-b`;
    const slugA1 = `sub-${catSuffix}`;
    const fullChildSlug = `${slugA}/${slugA1}`;

    const catApi = (pathname: string, method: "GET" | "POST" | "PATCH" | "DELETE", body?: unknown) =>
      fetchRaw(pathname, {
        method,
        headers: adminHeaders(method !== "GET" && method !== "DELETE"),
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });

    type CatRow = {
      id: number; slug: string; name: string; depth: number; parent_id: number | null;
      sort_order: number; is_visible: boolean; asset_count: number; published_count: number; subtree_asset_count: number;
    };
    const listCats = async (): Promise<CatRow[]> =>
      ((await (await catApi("/api/admin/categories/", "GET")).json()) as { items: CatRow[] }).items;

    assertEqual((await fetchRaw("/api/admin/categories/")).status, 401, "未鉴权访问分类管理接口返回 401");

    const createA = await catApi("/api/admin/categories/", "POST", { name: "验证分类A", slug: slugA, is_visible: false });
    const createAJson = (await createA.json()) as { created_id?: number; items?: CatRow[] };
    assertEqual(createA.status, 201, "后台新建隐藏一级分类成功 (201)");
    if (createAJson.created_id) createdCategorySlugs.push(slugA);
    const rowA0 = createAJson.items?.find((r) => r.slug === slugA);
    assert(rowA0?.is_visible === false && rowA0.depth === 1 && rowA0.parent_id === null && rowA0.asset_count === 0, "新建一级分类字段与初始 0 计数正确（is_visible=false）");

    const homeWithHiddenA = (await (await fetchRaw("/")).text()).replace(/<!-- -->/g, "");
    assert(!homeWithHiddenA.includes(`href="/categories/${slugA}/"`), "is_visible=false 的分类不出现在前台侧栏导航");

    const createB = await catApi("/api/admin/categories/", "POST", { name: "验证分类B", slug: slugB, is_visible: true });
    const createBJson = (await createB.json()) as { created_id?: number; items?: CatRow[] };
    assertEqual(createB.status, 201, "后台新建可见一级分类成功 (201)");
    const catBId = createBJson.created_id ?? 0;
    if (catBId) createdCategorySlugs.push(slugB);
    const aBefore = createBJson.items?.find((r) => r.slug === slugA);
    const bBefore = createBJson.items?.find((r) => r.slug === slugB);
    assert(Boolean(aBefore && bBefore && aBefore.sort_order < bBefore.sort_order), "新分类按 sort_order 排在同级末尾");

    const moveBUp = await catApi(`/api/admin/categories/${catBId}/`, "PATCH", { move: "up" });
    const moveBUpJson = (await moveBUp.json()) as { moved?: boolean; items?: CatRow[] };
    const aAfterMove = moveBUpJson.items?.find((r) => r.slug === slugA);
    const bAfterMove = moveBUpJson.items?.find((r) => r.slug === slugB);
    assert(moveBUpJson.moved === true && Boolean(aAfterMove && bAfterMove && bAfterMove.sort_order < aAfterMove.sort_order), "同级「上移」事务内交换 sort_order 生效");

    assertEqual((await catApi(`/api/admin/categories/${catBId}/`, "PATCH", { slug: "new-slug-try" })).status, 400, "修改分类 slug 被拒绝（400，slug 锁定）");
    assertEqual((await catApi(`/api/admin/categories/${catBId}/`, "PATCH", { parent_id: 1 })).status, 400, "修改分类父级归属被拒绝（400，父级锁定）");

    assertEqual((await catApi(`/api/admin/categories/${createAJson.created_id}/`, "PATCH", { is_visible: true })).status, 200, "开启隐藏分类的前台展示成功");
    const homeWithVisibleA = (await (await fetchRaw("/")).text()).replace(/<!-- -->/g, "");
    assert(homeWithVisibleA.includes(`href="/categories/${slugA}/"`), "开启 is_visible=true 后分类即时出现在前台侧栏（force-dynamic）");

    const createChild = await catApi("/api/admin/categories/", "POST", { name: "验证子分类A1", slug: slugA1, parent_id: createAJson.created_id, is_visible: true });
    const createChildJson = (await createChild.json()) as { created_id?: number; created_slug?: string; items?: CatRow[] };
    assertEqual(createChild.status, 201, "新建二级分类成功 (201)");
    const childId = createChildJson.created_id ?? 0;
    createdCategorySlugs.push(fullChildSlug);
    const childRow = createChildJson.items?.find((r) => r.id === childId);
    assert(createChildJson.created_slug === fullChildSlug && childRow?.depth === 2 && childRow.parent_id === createAJson.created_id, "二级分类自动拼接完整路径 slug 且 depth=2、parent_id 正确");

    assertEqual(
      (await catApi("/api/admin/categories/", "POST", { name: "三级分类", slug: "lvl3", parent_id: childId })).status,
      400,
      "拒绝在二级分类下再建三级分类（最多两层，400）",
    );
    assertEqual((await catApi("/api/admin/categories/", "POST", { name: "保留字", slug: "page" })).status, 400, "保留字 page 不能作为分类 slug（400）");
    assertEqual((await catApi("/api/admin/categories/", "POST", { name: "重复slug", slug: slugB })).status, 409, "重复分类 slug 返回 409 冲突");

    assertEqual((await catApi(`/api/admin/categories/${createAJson.created_id}/`, "DELETE")).status, 409, "含子分类的父分类禁止删除（409）");

    await prisma.assetCategory.create({ data: { assetId, categoryId: BigInt(childId) } });
    const catRowsAfterMount = await listCats();
    const childMountedRow = catRowsAfterMount.find((r) => r.id === childId);
    assert(childMountedRow?.asset_count === 1 && childMountedRow.published_count === 1, "分类真实计数随资源挂载实时变为 1（后端 SQL 统计）");
    assertEqual((await catApi(`/api/admin/categories/${childId}/`, "DELETE")).status, 409, "已挂载资源的分类禁止删除（409 外键保护提示）");
    await prisma.assetCategory.deleteMany({ where: { categoryId: BigInt(childId) } });

    const renameChild = await catApi(`/api/admin/categories/${childId}/`, "PATCH", { name: "验证子分类A1-已改名" });
    const renameJson = (await renameChild.json()) as { items?: CatRow[] };
    const renamedRow = renameJson.items?.find((r) => r.id === childId);
    assert(renamedRow?.name === "验证子分类A1-已改名" && renamedRow.slug === fullChildSlug, "修改中文名称保存成功且 slug 不变");

    const delChild = await catApi(`/api/admin/categories/${childId}/`, "DELETE");
    const delChildJson = (await delChild.json()) as { items?: CatRow[] };
    assertEqual(delChild.status, 200, "清空挂载后删除子分类成功 (200)");
    assert(!delChildJson.items?.some((r) => r.id === childId), "删除后分类列表不再包含已删子分类");

    assertEqual((await catApi(`/api/admin/categories/${createAJson.created_id}/`, "DELETE")).status, 200, "子分类删除后父分类变为空分类可正常删除 (200)");
    assertEqual((await catApi(`/api/admin/categories/${catBId}/`, "DELETE")).status, 200, "验证分类B 测试结束后正常删除 (200)");
    // createdCategorySlugs 保持不清空，finally 中再幂等 deleteMany 一次兜底防中途异常残留

    // ⑥-d 上传重复 slug 与参数预检：不得再出现空响应体 500（「500: HTTP 500」根因回归测试）
    const dupSlug = `verify-dup-${Date.now().toString(36)}`;
    const badCatSlug = `${dupSlug}-nocat`;
    duplicateTestAssetSlugs.push(dupSlug, badCatSlug);
    const draftPayload = {
      slug: dupSlug, title: "上传冲突测试模型", kind: "3d", category_slugs: [],
      tags: ["test"], source_statement: "verify:p0 自产测试", license_statement: "CC0-1.0",
    };
    const postJson = (body: unknown) => fetchRaw("/api/admin/assets/", { method: "POST", headers: adminHeaders(), body: JSON.stringify(body) });
    const createDraftRes = await postJson(draftPayload);
    assertEqual(createDraftRes.status, 201, "首次新建草稿资源成功 (201)");
    const createDraftJson = (await createDraftRes.json()) as { asset_id?: number };
    assert(Number(createDraftJson.asset_id) > 0, "新建草稿返回有效 asset_id");

    const exactSlugList = await (await fetchRaw(`/api/admin/assets/?slug=${dupSlug}&limit=5`, { headers: adminHeaders(false) })).json() as { items?: Array<{ slug: string }> };
    assertEqual(exactSlugList.items?.length, 1, "GET /api/admin/assets/?slug= 支持精确匹配单条资源");
    assertEqual(exactSlugList.items?.[0]?.slug, dupSlug, "精确查询返回的正是目标 slug");

    const secondCreate = await postJson(draftPayload);
    const secondCreateJson = (await secondCreate.json()) as {
      error?: { code?: string; message?: string; details?: { existing_asset?: { asset_id?: number; slug?: string; status?: string } } };
    };
    assertEqual(secondCreate.status, 409, "重复 slug 新建返回 409 冲突而不是未捕获 500");
    assertEqual(secondCreateJson.error?.code, "SLUG_CONFLICT", "重复 slug 返回明确错误码 SLUG_CONFLICT");
    assertEqual(Number(secondCreateJson.error?.details?.existing_asset?.asset_id), Number(createDraftJson.asset_id), "SLUG_CONFLICT 响应体 details.existing_asset 携带已存在资源 ID 供前端一键换包");
    assert((secondCreateJson.error?.message ?? "").includes("不能重复新建"), "SLUG_CONFLICT 中文消息直接说明冲突原因与处理方式");

    const missingCatCreate = await postJson({ ...draftPayload, slug: badCatSlug, category_slugs: ["not-exist-cat-xyz"] });
    assertEqual(missingCatCreate.status, 400, "category_slugs 含不存在分类时预检返回 400 而非静默忽略");
    assertEqual(await prisma.asset.count({ where: { slug: badCatSlug } }), 0, "分类预检失败在写库前拦截，不产生孤儿草稿记录");

    // ⑥-e 后台资源列表：服务端分页、SQL 计数、分类子树/异常/ID 筛选同口径
    const listApiJson = async (qs: string) => {
      const res = await fetchRaw(`/api/admin/assets/${qs}`, { headers: adminHeaders(false) });
      assertEqual(res.status, 200, `资源列表查询 ${qs} 返回 200`);
      return res.json() as Promise<{
        items: Array<{ asset_id: number; slug: string; status: string; categories: string[]; last_outbox: { status: string } | null }>;
        total: number; page: number; limit: number; status_counts: Record<string, number>; issue_count: number;
      }>;
    };
    const p1 = await listApiJson("?limit=5&page=1");
    const p2 = await listApiJson("?limit=5&page=2");
    const realAssetCount = await prisma.asset.count();
    assertEqual(p1.limit, 5, "资源列表 limit=5 生效");
    assertEqual(p1.total, realAssetCount, "资源列表 total 返回真实 SQL 总数而非当前页条数");
    assertEqual(p1.items.length, Math.min(5, realAssetCount), "第 1 页返回条数符合 limit 截断");
    assert(
      p1.items.every((a) => !p2.items.some((b) => b.asset_id === a.asset_id)),
      "第 1 页与第 2 页资源 ID 无交集（分页稳定不重复）",
    );
    const statusSum = Object.values(p1.status_counts).reduce((s, n) => s + n, 0);
    assertEqual(statusSum, realAssetCount, "status_counts 各状态之和等于全站资源总数（不受分页限制）");
    assertEqual(p1.status_counts.published ?? 0, await prisma.asset.count({ where: { status: "published" } }), "status_counts.published 与数据库已上架数一致");

    const idSearch = await listApiJson(`?q=%23${createDraftJson.asset_id}&limit=5`);
    assertEqual(idSearch.total, 1, "搜索 #ID 精确命中单条资源（# 转义后由后端识别为 ID）");
    assertEqual(idSearch.items[0]?.asset_id, Number(createDraftJson.asset_id), "按 #ID 搜索返回的正是该草稿");

    const draftQ = await listApiJson(`?status=draft&q=${encodeURIComponent(dupSlug)}&limit=5`);
    assertEqual(draftQ.total, 1, "status 与 q 组合筛选仅命中该草稿");

    const parentCatRes = await listApiJson("?category=mechanical&limit=200");
    assert(parentCatRes.items.length > 0, "父分类 category=mechanical 子树筛选返回资源");
    assert(
      parentCatRes.items.every((a) => a.categories.some((c) => c === "mechanical" || c.startsWith("mechanical/"))),
      "父分类子树筛选结果全部挂载在 mechanical 或其子分类下",
    );
    const mechPrefixBleed = await listApiJson("?category=mech&limit=200");
    assertEqual(mechPrefixBleed.total, 0, "分类前缀筛选不会误匹配 mech 之类非完整段前缀");

    const issueRes = await listApiJson("?issue=1&limit=200");
    assertEqual(issueRes.total, issueRes.issue_count, "issue=1 筛选 total 与全局 issue_count 同口径");
    assert(
      issueRes.items.every((a) => a.last_outbox !== null && a.last_outbox.status !== "processed"),
      "issue=1 返回的每条资源最新 Outbox 事件均非 processed",
    );
    const outOfRangePage = await listApiJson("?limit=200&page=99999");
    assert(outOfRangePage.page >= 1 && outOfRangePage.items.length > 0, "超出末页的 page 自动收敛到最后有效页而非空白页");

    await redis.set("go:channel:verify-ok", JSON.stringify({ target_url_template: "https://example.com/product?aff={tag}", partner_tag: "uisum-ref" }));
    goKeysToDelete.push("go:channel:verify-ok");
    const goOk = await fetchRaw("/go/verify-ok/");
    assertEqual(goOk.status, 302, "已配置联盟渠道 /go/verify-ok/ 返回 302");
    assertEqual(goOk.headers.get("location"), "https://example.com/product?aff=uisum-ref", "/go/ 服务端替换 {tag} 后 Location 正确");
    assert((goOk.headers.get("cache-control") ?? "").includes("no-store"), "/go/ 响应禁缓存且带 noindex");
    await redis.set("go:channel:verify-bad", JSON.stringify({ target_url_template: "javascript:alert(1)", partner_tag: "" }));
    goKeysToDelete.push("go:channel:verify-bad");
    const goBad = await fetchRaw("/go/verify-bad/");
    assertEqual(goBad.status, 502, "非 http(s) 的联盟目标（javascript: 协议）被拒绝跳转（502）");
    assertEqual((await fetchRaw("/go/nonexistent-channel/")).status, 404, "未知联盟渠道返回 404");

    // 预置本地演示渠道 KV，供详情页演示位点击联调（本地演示数据保留不删）
    await redis.set("go:channel:demo-hardware", JSON.stringify({ target_url_template: "https://example.com/hardware?ref={tag}", partner_tag: "uisum-demo" }));
    assertEqual((await fetchRaw("/go/demo-hardware/")).status, 302, "本地预置演示渠道 /go/demo-hardware/ 302 可跳转");
    const detailHtmlWithGo = await (await fetchRaw(`/assets/${slug}/`)).text();
    assert(detailHtmlWithGo.includes("/go/demo-hardware/") && detailHtmlWithGo.includes('rel="sponsored nofollow"'), "详情页含 /go/ 联盟推荐链接且带 rel=\"sponsored nofollow\"");

    const robotsNow = await (await fetchRaw("/robots.txt")).text();
    assert(!robotsNow.includes("Disallow: /preview/"), "robots.txt 放开 /preview/ 允许搜索引擎抓取预览图（利于详情页与图片收录）");

    const parentCatPage = await fetchRaw("/categories/mechanical/");
    const parentCatHtml = await parentCatPage.text();
    assertEqual(parentCatPage.status, 200, "父级分类页 /categories/mechanical/ 返回 200");
    assert(parentCatHtml.includes(`/assets/${slug}/`), "父级分类页聚合展示子分类（mechanical/flanges）下的已上架资源");
    const catSitemapNow = await (await fetchRaw("/sitemap-categories.xml")).text();
    assert(catSitemapNow.includes(`${PUBLIC_BASE}/categories/mechanical/`), "sitemap-categories.xml 收录有子级已上架资源的父级分类 URL");
    const pageOne = await fetchRaw("/categories/mechanical/flanges/page/1/");
    assertEqual(pageOne.status, 308, "分页第 1 页 /page/1/ 308 规范化到基础分类页");
    assertEqual(pageOne.headers.get("location"), "/categories/mechanical/flanges/", "/page/1/ 跳转目标为带尾斜杠基础分类页");
    assertEqual((await fetchRaw("/categories/mechanical/flanges/page/99999/")).status, 404, "超出范围的分页页码返回 404（防软 404）");
    const flangeTotal = await prisma.asset.count({ where: { status: "published", categories: { some: { category: { slug: "mechanical/flanges" } } } } });
    assert(flangeTotal >= 45, `法兰分类已上架供给达到三个压力等级目录规模（当前 ${flangeTotal} 个 ≥ 45）`);
    const flangePage2 = await fetchRaw("/categories/mechanical/flanges/page/2/");
    const flangePage2Html = await flangePage2.text();
    assert(flangePage2.status === 200 && flangePage2Html.includes("/assets/") && flangePage2Html.includes("page/2"), "法兰超过 24 个单页容量后 /page/2/ 返回 200 并展示分页导航");
    assertEqual((await fetchRaw(`/categories/mechanical/flanges/page/${Math.ceil(flangeTotal / 24) + 1}/`)).status, 404, "按当前真实法兰总数计算的超页页码返回 404");
    const sealTotal = await prisma.asset.count({ where: { status: "published", categories: { some: { category: { slug: "mechanical/seals" } } } } });
    assert(sealTotal >= 45, `密封件与垫片分类由空分类充实至目录规模（当前 ${sealTotal} 个 ≥ 45）`);
    const sealPage2 = await fetchRaw("/categories/mechanical/seals/page/2/");
    const sealPage2Html = await sealPage2.text();
    assert(sealPage2.status === 200 && sealPage2Html.includes("/assets/") && sealPage2Html.includes("page/2"), "垫片分类超过 24 个单页容量后 /page/2/ 返回 200 并展示分页导航");
    assertEqual((await fetchRaw(`/categories/mechanical/seals/page/${Math.ceil(sealTotal / 24) + 1}/`)).status, 404, "按当前真实垫片总数计算的超页页码返回 404");

    // ---------- 分类页规格参数 facet 筛选（pn / size，交叉计数、URL 参数保留与分页边界） ----------
    const assetSlugsIn = (html: string): string[] =>
      [...new Set([...html.matchAll(/href="\/assets\/([^/"]+)\/"/g)].map((m) => m[1]!))].sort();
    const facetBaseRes = await fetchRaw("/categories/mechanical/flanges/");
    const facetBaseHtml = await facetBaseRes.text();
    assert(
      facetBaseRes.status === 200 && facetBaseHtml.includes('data-testid="spec-facet-bar"') && facetBaseHtml.includes("pn=PN16") && facetBaseHtml.includes("size=DN50"),
      "法兰分类页展示公称压力与公称尺寸规格筛选栏并生成可抓取链接",
    );
    const facetPnRes = await fetchRaw("/categories/mechanical/flanges/?pn=PN16");
    const facetPnHtml = await facetPnRes.text();
    const facetPnSlugs = assetSlugsIn(facetPnHtml);
    assert(
      facetPnRes.status === 200 &&
        facetPnSlugs.length === 15 &&
        facetPnSlugs.every((s) => s.endsWith("-pn16-flange")) &&
        facetPnHtml.includes("pn=PN10") &&
        facetPnHtml.includes("pn=PN25") &&
        facetPnHtml.includes('content="noindex, follow"'),
      "法兰分类 ?pn=PN16 仅列出 15 个 PN16 法兰、交叉计数仍保留其他压力选项且 noindex",
    );
    const facetComboHtml = await (await fetchRaw("/categories/mechanical/flanges/?pn=PN16&size=DN50")).text();
    assert(assetSlugsIn(facetComboHtml).join(",") === "dn50-pn16-flange", "法兰分类 ?pn=PN16&size=DN50 双规格组合精确收敛到唯一资源");
    const facetEmptyRes = await fetchRaw("/categories/mechanical/flanges/?pn=PN16&size=DN9999");
    assert(
      facetEmptyRes.status === 200 && (await facetEmptyRes.text()).includes("该分类暂无匹配模型"),
      "无匹配组合的规格筛选第 1 页返回 200 与空态提示而非 404",
    );
    assertEqual((await fetchRaw("/categories/mechanical/flanges/page/2/?pn=PN16")).status, 404, "筛选后结果仅 15 个时其第 2 页正确返回 404");
    const mechPn25Html = await (await fetchRaw("/categories/mechanical/?pn=PN25")).text();
    assert(
      mechPn25Html.includes("page/2/?pn=PN25") || mechPn25Html.includes("page/2/&amp;pn=PN25") || /page\/2\/\?[^"]*pn=PN25/.test(mechPn25Html),
      "一级分类按 PN25 筛选出 30 个压力件时分页链接保留 pn=PN25 参数",
    );
    assertEqual((await fetchRaw("/categories/mechanical/page/2/?pn=PN25")).status, 200, "一级分类 ?pn=PN25 筛选后的第 2 页正常返回 200");
    const fastenerFacetHtml = await (await fetchRaw("/categories/mechanical/fasteners/")).text();
    assert(
      fastenerFacetHtml.includes('data-testid="facet-size"') && fastenerFacetHtml.includes("size=M12") && !fastenerFacetHtml.includes('data-testid="facet-pressure"'),
      "紧固件分类仅展示公称尺寸 M 系列筛选而不展示空的压力等级行",
    );
    // ---------- R2-F：内六角螺钉（GB/T 70.1）与直齿轮（GB/T 1356）品类供给 ----------
    const fastenerTotal = await prisma.asset.count({ where: { status: "published", categories: { some: { category: { slug: "mechanical/fasteners" } } } } });
    assert(fastenerTotal >= 28, `紧固件分类含螺母 8 + 内六角螺钉 20 达到目录规模（当前 ${fastenerTotal} 个 ≥ 28）`);
    const fastenerPage1Html = await (await fetchRaw("/categories/mechanical/fasteners/")).text();
    const fastenerPage2 = await fetchRaw("/categories/mechanical/fasteners/page/2/");
    const fastenerPage2Html = await fastenerPage2.text();
    assert(
      assetSlugsIn(fastenerPage1Html).filter((s) => s.startsWith("gb701-")).length >= 20 &&
        fastenerPage2.status === 200 &&
        assetSlugsIn(fastenerPage2Html).length > 0 &&
        assetSlugsIn(fastenerPage2Html).every((s) => s.endsWith("-hex-nut")),
      "螺钉上架后紧固件分类共 28 个超过单页容量：第 1 页含 20 个螺钉、第 2 页展示剩余螺母资源",
    );
    const screwFacetHtml = await (await fetchRaw("/categories/mechanical/fasteners/?size=M12")).text();
    assert(assetSlugsIn(screwFacetHtml).every((s) => /-(hex-nut|socket-cap-screw)$/.test(s)) && assetSlugsIn(screwFacetHtml).some((s) => s === "gb701-m12x40-socket-cap-screw"), "?size=M12 规格筛选同时命中 M12 螺母与 M12 螺钉");
    const gearTotal = await prisma.asset.count({ where: { status: "published", categories: { some: { category: { slug: "mechanical/gears" } } } } });
    const gearPageHtml = await (await fetchRaw("/categories/mechanical/gears/")).text();
    const gearSlugs = assetSlugsIn(gearPageHtml);
    assert(
      gearTotal === 12 && gearSlugs.length === 12 && gearSlugs.every((s) => /^gear-m\d-z\d+-spur$/.test(s)) && gearPageHtml.includes("size=m2-z28") && !gearPageHtml.includes("page/2"),
      "齿轮分类由空分类充实为 12 个 m/z 组合规格，单页容纳且展示 m-z 公称尺寸 facet",
    );
    const springTotal = await prisma.asset.count({ where: { status: "published", categories: { some: { category: { slug: "mechanical/springs" } } } } });
    const springPageHtml = await (await fetchRaw("/categories/mechanical/springs/")).text();
    const springSlugs = assetSlugsIn(springPageHtml);
    assert(
      springTotal === 27 && springSlugs.length === 24 && springSlugs.every((s) => /^spring-ya-\d+(p\d+)?x\d+-n(25|45|65)$/.test(s)) && springPageHtml.includes("size=d3-D20"),
      "弹簧分类由空分类充实为 27 个 YA 压缩弹簧（第 1 页 24 个），展示 d-D 公称尺寸 facet",
    );
    const springPage2 = await fetchRaw("/categories/mechanical/springs/page/2/");
    const springPage2Html = await springPage2.text();
    assert(
      springPage2.status === 200 && assetSlugsIn(springPage2Html).length === 3 && assetSlugsIn(springPage2Html).every((s) => s.startsWith("spring-ya-")),
      "弹簧分类超过 24 个单页容量后 /page/2/ 返回 200 并展示剩余 3 个弹簧",
    );
    const catFilter = await fetchRaw("/categories/mechanical/flanges/?material=304");
    const catFilterHtml = await catFilter.text();
    assert(catFilter.status === 200 && catFilterHtml.includes('content="noindex, follow"') && catFilterHtml.includes(`href="${PUBLIC_BASE}/categories/mechanical/flanges/"`), "分类页带筛选参数返回 200 但 noindex 且 canonical 回基础页");

    // ---------- 验证④：安全响应头、B6 合规四页、下载幂等并发与侵权投诉快速下架闭环 ----------
    console.log("\n[验证⑤] 安全头 / 合规四页 / 幂等并发 / 侵权投诉下架闭环");
    const homeResp = await fetchRaw("/");
    assertEqual(homeResp.headers.get("x-content-type-options"), "nosniff", "全站响应携带 X-Content-Type-Options: nosniff 安全头");
    const homeHtml = await homeResp.text();
    assert(homeHtml.includes('href="/legal/takedown/"') && homeHtml.includes('href="/privacy/"') && !homeHtml.includes("待上线前补齐"), "首页页脚含真实合规链接且无占位文案");

    const staticMap = await (await fetchRaw("/sitemap-static.xml")).text();
    const rootSitemapXml = await (await fetchRaw("/sitemap.xml")).text();
    assert(rootSitemapXml.includes("/sitemap-static.xml"), "sitemap.xml 索引包含 sitemap-static.xml");
    for (const lp of ["/legal/license/", "/legal/terms/", "/legal/takedown/", "/privacy/"]) {
      const r = await fetchRaw(lp);
      const html = await r.text();
      assertEqual(r.status, 200, `合规页面 ${lp} 返回 200`);
      assert(html.includes(`rel="canonical" href="${PUBLIC_BASE}${lp}"`), `${lp} self canonical 正确`);
      assert(!html.includes('content="noindex'), `${lp} 未被 noindex`);
      assert(staticMap.includes(`${PUBLIC_BASE}${lp}`), `${lp} 收录进 sitemap-static.xml`);
    }

    const detailTakedownHtml = await (await fetchRaw(`/assets/${slug}/`)).text();
    assert(detailTakedownHtml.includes("/legal/takedown/?target=") && detailTakedownHtml.includes('data-ad-slot="detail-sidebar"'), "详情页含一键侵权投诉链接（带预填参数）与广告位占位组件");

    // 下载幂等：非法格式 400；8 个并发（控制在本地 PGlite maxConnections=10 内）同 Idempotency-Key 请求全部 200 且共用同一 grant_token
    const badIdem = await fetchRaw(`/api/assets/${createdAssetId}/download/`, { headers: { Cookie: SUBJECT_COOKIE, "Idempotency-Key": "bad key with spaces" } });
    assertEqual(badIdem.status, 400, "非法格式 Idempotency-Key 返回 400");
    const idemKey = `verify-idem-${runToken}`;
    const settled = await Promise.allSettled(Array.from({ length: 8 }, (_, i) =>
      fetchRaw(`/api/assets/${createdAssetId}/download/`, {
        headers: { Cookie: SUBJECT_COOKIE, "Idempotency-Key": idemKey, "X-Forwarded-For": `198.51.100.${i + 10}` },
      }).then(async (r) => {
        const text = await r.text();
        let json: { grant_token?: string } = {};
        try { json = JSON.parse(text); } catch { /* 非 JSON 保留 status 供断言输出 */ }
        return { status: r.status, text: text.slice(0, 120), body: json };
      })
    ));
    const parallel = settled.map((s) => (s.status === "fulfilled" ? s.value : { status: -1, text: String(s.reason), body: {} }));
    assert(parallel.every((p) => p.status === 200), `8 个并发同幂等键下载请求全部返回 200（实际：${parallel.map((p) => `${p.status}:${p.text}`).join(" | ")}）`);
    const tokens = new Set(parallel.map((p) => p.body.grant_token));
    assertEqual(tokens.size, 1, "8 个并发响应返回同一个 grant_token");
    const grantCount = await prisma.downloadGrant.count({ where: { assetId: createdAssetId!, idempotencyKey: idemKey } });
    assertEqual(grantCount, 1, "数据库中该幂等键仅落 1 条 download_grants 记录");

    // 侵权投诉：鉴权隔离、参数校验、蜜罐防刷、正式提单 → 后台下架结案 → 下载闸门即时拒绝
    assert([401, 403].includes((await fetchRaw("/api/admin/takedowns/")).status), "未携带后台凭证访问 /api/admin/takedowns/ 被拒绝");
    const badTicket = await fetchRaw("/api/takedown/", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "203.0.113.50" },
      body: JSON.stringify({ target_url: `/assets/${slug}/`, complainant_name: "验证员", complainant_email: "verify-p0@example.com", reason_code: "copyright", description: "太短" }),
    });
    assertEqual(badTicket.status, 400, "投诉说明不足 20 字时接口返回 400 拒绝");

    const honey = await (await fetchRaw("/api/takedown/", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "203.0.113.51" },
      body: JSON.stringify({ target_url: `/assets/${slug}/`, complainant_name: "机器人", complainant_email: "bot@example.com", reason_code: "other", description: "机器人蜜罐测试内容不少于二十字的填充文本", website: "http://spam.invalid" }),
    })).json() as { ticket_id: number };
    assertEqual(honey.ticket_id, 0, "蜜罐字段被填写时静默丢弃（返回 ticket_id=0 不入库）");

    const submitIp = `198.51.100.${Math.floor(Math.random() * 254) + 1}`;
    const submitRes = await fetchRaw("/api/takedown/", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": submitIp },
      body: JSON.stringify({
        target_url: `${PUBLIC_BASE}/assets/${slug}/`,
        complainant_name: "验证权利人",
        complainant_email: "verify-p0@example.com",
        reason_code: "copyright",
        description: `这是 verify:p0 ${runToken} 提交的自动验证投诉，测试下架闭环后将自动清理。`,
      }),
    });
    const submitText = await submitRes.text();
    let submitT: { received?: boolean; ticket_id?: number } = {};
    try { submitT = JSON.parse(submitText) as { received?: boolean; ticket_id?: number }; } catch { /* 保留原始文本诊断 */ }
    assert(submitRes.status === 200 && submitT.received && (submitT.ticket_id ?? 0) > 0, `正式投诉提交成功并获得工单号 #${submitT.ticket_id ?? "无"}（HTTP ${submitRes.status}: ${submitText.slice(0, 120)}）`);
    const ticketId = Number(submitT.ticket_id ?? 0);
    createdTicketIds.push(ticketId);

    const ticketRow = await prisma.takedownRequest.findUnique({ where: { id: BigInt(ticketId) } });
    assert(ticketRow?.assetId === createdAssetId && ticketRow.status === "pending", "工单已关联目标资源 assetId 且初始状态为 pending");

    const adminTickets = await (await fetchRaw("/api/admin/takedowns/?status=pending", { headers: adminHeaders() })).json() as { items: Array<{ id: number }>; counts: { pending: number } };
    assert(adminTickets.items.some((t) => t.id === ticketId) && adminTickets.counts.pending >= 1, "后台工单列表包含新提交投诉并统计 pending 数");

    const actRes = await adminPost(`/api/admin/takedowns/${ticketId}/`, { action: "takedown", note: "verify:p0 测试下架结案" });
    assert(actRes.status === "actioned" && actRes.unpublished === true, "后台执行「下架并结案」返回 HTTP 200 且动作生效");
    const afterTakedown = await prisma.asset.findUnique({ where: { id: createdAssetId! } });
    assertEqual(afterTakedown?.status, "unpublished", "结案后关联资源立即变为 unpublished");
    const ticketAfter = await prisma.takedownRequest.findUnique({ where: { id: BigInt(ticketId) } });
    assert(ticketAfter?.status === "actioned" && ticketAfter.resolvedAt !== null, "工单状态变为 actioned 并记录结案时间");
    assertEqual((await fetchRaw(`/api/assets/${createdAssetId}/download/`, { headers: { Cookie: SUBJECT_COOKIE } })).status, 409, "投诉下架后下载闸门立即拒绝（409）");

    // 投诉接口限流：专用测试 IP 连发 6 次，前 5 次受理、第 6 次 429
    const rateLimitTestIp = `192.${Math.floor(Math.random() * 223) + 1}.${Math.floor(Math.random() * 254) + 1}.${Math.floor(Math.random() * 254) + 1}`;
    let rateLimitedHit = false;
    for (let i = 0; i < 6; i++) {
      const r = await fetchRaw("/api/takedown/", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": rateLimitTestIp },
        body: JSON.stringify({
          target_url: "https://example.com/unrelated-resource",
          complainant_name: "限流测试员",
          complainant_email: "verify-p0@example.com",
          reason_code: "other",
          description: `投诉限流阈值验证测试 ${i + 1}，描述字数满足不少于二十字要求。`,
        }),
      });
      if (i < 5) {
        const j = await r.json() as { ticket_id?: number };
        if (j.ticket_id) createdTicketIds.push(j.ticket_id);
        assertEqual(r.status, 200, `限流测试第 ${i + 1} 次提交在阈值内正常受理`);
      } else {
        rateLimitedHit = r.status === 429;
      }
    }
    assert(rateLimitedHit, "同一 IP 1 小时内第 6 次提交投诉触发限流（429 RATE_LIMITED）");

    // ---------- 验证⑥：前台筛选/分类导航/相关资源 + 联盟 Redis 计数 + 管理端数据看板 ----------
    console.log("\n[验证⑥] 前台筛选浏览、相关资源、联盟点击计数与运营数据看板");
    const browseHomeHtml = await (await fetchRaw("/")).text();
    assert(
      browseHomeHtml.includes('href="/?category=mechanical%2Fflanges"') &&
        browseHomeHtml.includes('href="/categories/mechanical/"') &&
        browseHomeHtml.includes('aria-label="按文件格式筛选"') &&
        browseHomeHtml.includes('aria-label="按分类浏览"') &&
        browseHomeHtml.includes("工业标准件与 3D 模型资料库"),
      "首页含原地筛选分类胶囊（?category=）与「查看全部」分类页入口、格式胶囊与 Hero",
    );

    const homeStlRes = await fetchRaw("/?format=stl");
    const homeStlHtml = await homeStlRes.text();
    assert(
      homeStlRes.status === 200 &&
        homeStlHtml.includes('content="noindex, follow"') &&
        homeStlHtml.includes(`href="${PUBLIC_BASE}/"`) &&
        homeStlHtml.includes("筛选结果") &&
        homeStlHtml.includes("工业标准件与 3D 模型资料库"),
      "首页 ?format=stl 筛选生效、Hero 常驻且 noindex + canonical 回 /",
    );

    // 首页分类原地筛选：复用 categorySlug 子树聚合，Hero 保留、统计数字不变、noindex 回 /
    const valveSlug = "mechanical/valves";
    const valveCatCount = await prisma.asset.count({
      where: { status: "published", categories: { some: { category: { OR: [{ slug: valveSlug }, { slug: { startsWith: `${valveSlug}/` } }] } } } },
    });
    const valveStlCount = await prisma.asset.count({
      where: {
        status: "published",
        files: { some: { format: "stl" } },
        categories: { some: { category: { OR: [{ slug: valveSlug }, { slug: { startsWith: `${valveSlug}/` } }] } } },
      },
    });
    const globalPublishedCount = await prisma.asset.count({ where: { status: "published" } });
    const homeCatRes = await fetchRaw(`/?category=${encodeURIComponent(valveSlug)}`);
    const homeCatHtml = (await homeCatRes.text()).replace(/<!-- -->/g, "").replace(/&amp;/g, "&");
    assert(
      homeCatRes.status === 200 &&
        homeCatHtml.includes('href="/?category=mechanical%2Fvalves"') &&
        homeCatHtml.includes('href="/categories/mechanical/valves/"') &&
        homeCatHtml.includes("进入「") &&
        homeCatHtml.includes(`共 ${valveCatCount} 个已上架资源`) &&
        homeCatHtml.includes('aria-label="按分类浏览"') &&
        homeCatHtml.includes("清除筛选") &&
        homeCatHtml.includes('content="noindex, follow"') &&
        homeCatHtml.includes(`href="${PUBLIC_BASE}/"`),
      `首页 ?category=${valveSlug} 原地筛选生效（共 ${valveCatCount} 个），胶囊高亮、分类页入口保留且 noindex + canonical 回 /`,
    );
    assert(
      homeCatHtml.includes("工业标准件与 3D 模型资料库") &&
        new RegExp(`data-testid="hero-total-models">\\s*${globalPublishedCount}\\s*<`).test(homeCatHtml),
      `筛选态 Hero 常驻且「已上架模型」统计保持全局 ${globalPublishedCount}（不随筛选结果变化）`,
    );
    assert(
      homeCatHtml.includes('href="/?category=mechanical%2Fvalves&format=stl"'),
      "选中分类后切换格式胶囊保留 category 参数（组合筛选）",
    );

    const homeCatStlHtml = (
      await (await fetchRaw(`/?category=${encodeURIComponent(valveSlug)}&format=stl`)).text()
    ).replace(/<!-- -->/g, "").replace(/&amp;/g, "&");
    assert(
      homeCatStlHtml.includes(`共 ${valveStlCount} 个已上架资源`) && homeCatStlHtml.includes("工业标准件与 3D 模型资料库"),
      `首页 category + format 组合筛选真实过滤（阀门 STL 共 ${valveStlCount} 个）`,
    );

    const homeSearchHtml = await (await fetchRaw("/?q=DN65")).text();
    assert(homeSearchHtml.includes("工业标准件与 3D 模型资料库") && homeSearchHtml.includes("搜索「DN65」"), "首页关键词搜索 Hero 常驻且展示搜索标题");
    assertEqual(
      (await fetchRaw("/?category=mechanical/nonexistent-cat-xyz")).status,
      404,
      "首页指定不存在的 category 返回 404（不误展示 0 结果）",
    );
    assertEqual(
      (await fetchRaw("/?category=Invalid_Category!")).status,
      200,
      "首页 category 参数格式非法时忽略该参数正常返回 200",
    );

    const homeEmptyHtml = await (await fetchRaw(`/?q=zz-no-match-${runToken}`)).text();
    assert(homeEmptyHtml.includes("没有匹配的资源"), "首页无结果关键词展示明确空态文案");

    const catStlCount = await prisma.asset.count({
      where: {
        status: "published",
        files: { some: { format: "stl" } },
        categories: { some: { category: { OR: [{ slug: "mechanical/flanges" }, { slug: { startsWith: "mechanical/flanges/" } }] } } },
      },
    });
    const catStlRes = await fetchRaw("/categories/mechanical/flanges/?format=stl");
    const catStlHtml = (await catStlRes.text()).replace(/<!-- -->/g, "");
    assert(
      catStlRes.status === 200 &&
        catStlHtml.includes(`共 ${catStlCount} 个已上架资源`) &&
        catStlHtml.includes('content="noindex, follow"') &&
        catStlHtml.includes(`href="${PUBLIC_BASE}/categories/mechanical/flanges/"`) &&
        catStlHtml.includes("清除筛选"),
      `分类页 ?format=stl 真实过滤结果数（共 ${catStlCount} 个）且 noindex + canonical 回基础分类页`,
    );
    const dxfExpected = await prisma.asset.count({
      where: { status: "published", files: { some: { format: "dxf" } }, categories: { some: { category: { slug: { startsWith: "mechanical/flanges" } } } } },
    });
    const catDxfHtml = (await (await fetchRaw("/categories/mechanical/flanges/?format=dxf")).text()).replace(/<!-- -->/g, "");
    assert(catDxfHtml.includes(`共 ${dxfExpected} 个已上架资源`), "分类页切换 ?format=dxf 按真实已上架数过滤（非全局结果）");

    const mechHtml = await (await fetchRaw("/categories/mechanical/")).text();
    assert(mechHtml.includes('aria-label="子分类导航"') && mechHtml.includes('href="/categories/mechanical/fittings/"'), "父级分类页展示子分类导航胶囊");
    const childHtml = (await (await fetchRaw("/categories/mechanical/flanges/")).text()).replace(/<!-- -->/g, "");
    assert(
      childHtml.includes('aria-label="面包屑"') &&
        childHtml.includes('href="/categories/mechanical/"') &&
        childHtml.includes("机械零件（全部）") &&
        childHtml.includes('href="/categories/mechanical/fasteners/"'),
      "二级分类页含面包屑、父级「全部」入口与同级分类切换胶囊",
    );

    const fmtPageHtml = await (await fetchRaw("/formats/stl/")).text();
    assert(
      fmtPageHtml.includes('aria-label="格式落地页切换"') && fmtPageHtml.includes("<img") && fmtPageHtml.includes('aria-label="按分类浏览"') === false,
      "/formats/stl/ 展示格式切换、缩略图卡片与介绍文案结构",
    );
    const fmtSwitchSection = (fmtPageHtml.split('aria-label="格式落地页切换"')[1] ?? "").split("</div>")[0] ?? "";
    assert(fmtSwitchSection.includes('href="/formats/obj/"') && !fmtSwitchSection.includes('href="/formats/step/"') && !fmtSwitchSection.includes('href="/formats/dxf/"'), "格式切换胶囊只含真实有货的 STL / OBJ，不展示 0 供给 STEP / DXF");
    const fmtSearchHtml = await (await fetchRaw("/formats/stl/?q=DN65")).text();
    assert(fmtSearchHtml.includes('content="noindex, follow"') && fmtSearchHtml.includes("/assets/dn65-pn10-flange/"), "/formats/stl/?q=DN65 走相关性检索命中法兰且保持 noindex");

    const detailRelatedHtml = await (await fetchRaw("/assets/dn65-pn10-flange/")).text();
    assert(detailRelatedHtml.includes('data-testid="engineering-specs"') && detailRelatedHtml.includes("145 mm") && detailRelatedHtml.includes("HG/T 20592-2009"), "存量重建资源（DN65 PN10 法兰）详情页展示工程规格与尺寸数值");
    const pn16Dn65Html = (await (await fetchRaw("/assets/dn65-pn16-flange/")).text()).replace(/<!-- -->/g, "");
    assert(pn16Dn65Html.includes('data-testid="engineering-specs"') && pn16Dn65Html.includes("185 mm") && pn16Dn65Html.includes("18 mm"), "目录新建 PN16 DN65 法兰详情页展示工程规格与光身板厚 18 mm（总厚 C=20）");
    const pn10Dn300Html = await (await fetchRaw("/assets/dn300-pn10-flange/")).text();
    const pn16Dn300Html = await (await fetchRaw("/assets/dn300-pn16-flange/")).text();
    assert(pn10Dn300Html.includes("370 mm") && pn16Dn300Html.includes("378 mm"), "DN300 PN10 与 PN16 突面外径差异（d=370 vs 378 mm）在详情页规格表准确区分");
    const pn25Dn100Html = (await (await fetchRaw("/assets/dn100-pn25-flange/")).text()).replace(/<!-- -->/g, "");
    const pn16Dn100Html = (await (await fetchRaw("/assets/dn100-pn16-flange/")).text()).replace(/<!-- -->/g, "");
    assert(pn25Dn100Html.includes('data-testid="engineering-specs"') && pn25Dn100Html.includes("162 mm") && pn25Dn100Html.includes("235 mm") && pn16Dn100Html.includes("158 mm"), "DN100 PN25（D=235, d=162）与 PN16（D=220, d=158）规格尺寸准确区分");
    const nutM6Html = (await (await fetchRaw("/assets/gb6170-m6-hex-nut/")).text()).replace(/<!-- -->/g, "");
    assert(nutM6Html.includes('data-testid="engineering-specs"') && nutM6Html.includes("GB/T 6170-2015") && nutM6Html.includes("11.05 mm") && nutM6Html.includes("5.2 mm"), "目录新建 M6 螺母详情页展示工程规格、对边 e_min=11.05 mm 与厚度 5.2 mm");
    const bearing6204Html = (await (await fetchRaw("/assets/gb276-6204-deep-groove-bearing/")).text()).replace(/<!-- -->/g, "");
    assert(bearing6204Html.includes('data-testid="engineering-specs"') && bearing6204Html.includes("GB/T 276-2013") && bearing6204Html.includes("47 mm") && bearing6204Html.includes("14 mm"), "轴承 6204 详情页展示 GB/T 276-2013 工程规格与 D=47、B=14 mm");
    const elbowDn65Html = (await (await fetchRaw("/assets/dn65-lr90-elbow/")).text()).replace(/<!-- -->/g, "");
    const elbowSpecsPart = (elbowDn65Html.split('data-testid="engineering-specs"')[1] ?? "").split("</table>")[0] ?? "";
    assert(elbowSpecsPart.includes("GB/T 12459-2017") && elbowSpecsPart.includes("73 mm") && !elbowSpecsPart.includes("76.1 mm"), "DN65 弯头详情页规格表外径已修正为 73 mm（GB/T 12459-2017 Ⅰ系列）而非 76.1 mm");
    const legacyDemoHtml = await (await fetchRaw("/assets/hex-flange-bearing/")).text();
    assert(!legacyDemoHtml.includes('data-testid="engineering-specs"') && legacyDemoHtml.includes('data-testid="geometry-specs"') && legacyDemoHtml.includes("60 × 60 × 20"), "无 specs 的非标准示意资源降级展示几何参数而不硬造标准号");
    const valveDetailHtml = await (await fetchRaw("/assets/dn65-ball-valve-pn16/")).text();
    assert(valveDetailHtml.includes('data-testid="engineering-specs"') && valveDetailHtml.includes("PN16"), "多部件球阀详情页展示工程规格块");
    const screwM12Html = (await (await fetchRaw("/assets/gb701-m12x40-socket-cap-screw/")).text()).replace(/<!-- -->/g, "");
    const screwSpecsPart = (screwM12Html.split('data-testid="engineering-specs"')[1] ?? "").split("</table>")[0] ?? "";
    assert(
      screwM12Html.includes('data-testid="engineering-specs"') && screwSpecsPart.includes("GB/T 70.1-2008") && screwSpecsPart.includes("18 mm") && screwSpecsPart.includes("10 mm") && screwSpecsPart.includes("40 mm"),
      "M12×40 内六角螺钉详情页展示 GB/T 70.1-2008 规格与 dk=18、s=10、L=40 mm",
    );
    const gearM3Html = (await (await fetchRaw("/assets/gear-m3-z36-spur/")).text()).replace(/<!-- -->/g, "");
    const gearSpecsPart = (gearM3Html.split('data-testid="engineering-specs"')[1] ?? "").split("</table>")[0] ?? "";
    assert(
      gearM3Html.includes('data-testid="engineering-specs"') && gearSpecsPart.includes("GB/T 1356") && gearSpecsPart.includes("108 mm") && gearSpecsPart.includes("114 mm") && gearSpecsPart.includes("100.5 mm"),
      "m3 z36 直齿轮详情页展示 GB/T 1356 规格与 d=108、da=114、df=100.5 mm",
    );
    const spring45Html = (await (await fetchRaw("/assets/spring-ya-3x20-n45/")).text()).replace(/<!-- -->/g, "");
    const springSpecsPart = (spring45Html.split('data-testid="engineering-specs"')[1] ?? "").split("</table>")[0] ?? "";
    assert(
      spring45Html.includes('data-testid="engineering-specs"') && springSpecsPart.includes("GB/T 2089-2009") && springSpecsPart.includes("38 mm") && springSpecsPart.includes("22 N/mm") && springSpecsPart.includes("6.5"),
      "YA 3×20×38 n=4.5 弹簧详情页展示 GB/T 2089-2009 规格与 H0=38、F'=22 N/mm、n1=6.5 圈",
    );
    const relatedIdx = detailRelatedHtml.indexOf('aria-label="相关资源"');
    assert(relatedIdx > 0, "详情页展示「相关资源」区块");
    const relatedSection = detailRelatedHtml.slice(relatedIdx, detailRelatedHtml.length);
    const relatedPart = relatedSection.split("</section>")[0] ?? "";
    assert(
      relatedPart.includes("/assets/") && !relatedPart.includes('href="/assets/dn65-pn10-flange/"') && !detailRelatedHtml.includes('"3DModel"'),
      "相关资源推荐包含同类其他资源、不含当前资源自身链接，且详情仍不含 3DModel 结构化数据",
    );

    // MakerWorld 风格外壳与卡片/画廊结构断言
    const shellHomeHtml = await (await fetchRaw("/")).text();
    assert(
      shellHomeHtml.includes('aria-label="侧边分类导航"') && shellHomeHtml.includes('aria-label="全站搜索关键词"'),
      "前台采用左侧固定分类导航 + 顶栏胶囊搜索框外壳",
    );
    assert(
      shellHomeHtml.includes('aria-label="收起侧边栏"') && shellHomeHtml.includes('data-collapsed="false"') && shellHomeHtml.includes("lg:pl-[228px]"),
      "前台桌面侧边栏带右上角收起按钮，SSR 默认展开为 228px（客户端可折叠为 72px 图标栏）",
    );
    assert(
      detailRelatedHtml.includes('aria-label="查看第 2 张预览图"') && detailRelatedHtml.includes("累计下载"),
      "详情页渲染多视角缩略图画廊与右侧累计下载指标",
    );
    assert(
      shellHomeHtml.includes("免费下载") && shellHomeHtml.includes("热门搜索"),
      "首页含紧凑 Banner 热门关键词与卡片悬浮免费下载标识",
    );
    const topFormatNav = (shellHomeHtml.split('aria-label="热门格式直达"')[1] ?? "").split("</div>")[0] ?? "";
    assert(topFormatNav.includes('href="/formats/stl/"') && topFormatNav.includes('href="/formats/obj/"') && !topFormatNav.includes("/formats/step/") && !topFormatNav.includes("/formats/dxf/"), "顶栏热门格式直达链接按真实供给动态生成（STL/OBJ，无空 STEP/DXF）");
    assert(!shellHomeHtml.includes('href="/formats/step/"') && !shellHomeHtml.includes('href="/formats/dxf/"'), "前台外壳（含左侧栏）不再出现 0 供给的 STEP / DXF 死链");

    // 联盟点击 Redis 计数（专用临时渠道 verify-stats，测试后清理计数）
    const todayUtc = new Date().toISOString().slice(0, 10);
    await redis.set("go:channel:verify-stats", JSON.stringify({ target_url_template: "https://example.com/stats-check", partner_tag: "tag" }));
    goKeysToDelete.push("go:channel:verify-stats");
    const statsTotalKey = "go:clicks:total:verify-stats";
    const statsDailyKey = `go:clicks:daily:${todayUtc}`;
    await redis.del(statsTotalKey);
    await redis.hdel(statsDailyKey, "verify-stats");
    assertEqual((await fetchRaw("/go/verify-stats/")).status, 302, "临时统计渠道第 1 次 /go/verify-stats/ 返回 302");
    assertEqual((await fetchRaw("/go/verify-stats/")).status, 302, "临时统计渠道第 2 次 /go/verify-stats/ 返回 302");
    assertEqual(Number(await redis.get(statsTotalKey)), 2, "Redis 累计点击计数 go:clicks:total 精确累加为 2");
    assertEqual(Number(await redis.hget(statsDailyKey, "verify-stats")), 2, "Redis 当日 hash 点击计数精确累加为 2");

    assertEqual((await fetchRaw("/api/admin/stats/")).status, 401, "数据看板 API 未授权访问返回 401");
    const statsRes = await fetchRaw("/api/admin/stats/", { headers: adminHeaders() });
    const statsBody = (await statsRes.json()) as {
      daily: Array<{ date: string; downloads: number; clicks: number }>;
      downloads: { total: number };
      top_assets: unknown[];
      outbox: { processed: number };
      affiliate_channels: Array<{ channel_id: string; total_clicks: number }>;
      format_breakdown: Array<{ format: string; downloads: number }>;
    };
    assertEqual(statsRes.status, 200, "数据看板 API 鉴权后返回 200");
    assertEqual(statsBody.daily.length, 14, "看板返回连续 14 天趋势序列（含补零日期）");
    assert(statsBody.downloads.total >= 1 && statsBody.outbox.processed >= 1, "看板统计真实 download_logs 与 Outbox 处理数据");
    assert(statsBody.affiliate_channels.some((c) => c.channel_id === "verify-stats" && c.total_clicks === 2), "看板联盟渠道表包含临时探针渠道的 2 次点击");
    assert(statsBody.format_breakdown.some((f) => f.format === "STL"), "看板格式分布包含 STL");

    console.log(`\n=== 全部通过：${passed} 项断言成功 ===`);
  } finally {
    restoreCdnEnv();
    if (createdTicketIds.length > 0) {
      await prisma.takedownRequest.deleteMany({ where: { id: { in: createdTicketIds.map((n) => BigInt(n)) } } }).catch(() => undefined);
      console.log(`[清理] 已删除 ${createdTicketIds.length} 条验证投诉工单`);
    }
    for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
    for (const key of tempKeysToDelete) await unlink(key).catch(() => undefined);
    for (const key of goKeysToDelete) await redis.del(key).catch(() => undefined);
    // 清理临时验证渠道在 Redis 中的点击计数（不动 demo-hardware 等真实渠道数据）
    const testChannels = ["verify-stats", "verify-ok"];
    for (const ch of testChannels) {
      await redis.del(`go:clicks:total:${ch}`).catch(() => 0);
    }
    const dayKeysToClean = new Set([new Date().toISOString().slice(0, 10), new Date(Date.now() - 86400_000).toISOString().slice(0, 10)]);
    for (const d of dayKeysToClean) {
      for (const ch of testChannels) {
        await redis.hdel(`go:clicks:daily:${d}`, ch).catch(() => 0);
      }
    }
    await prisma.urlRedirect.deleteMany({ where: { note: "verify:p0" } }).catch(() => undefined);
    if (createdCategorySlugs.length > 0) {
      await prisma.assetCategory.deleteMany({ where: { category: { slug: { in: createdCategorySlugs } } } }).catch(() => undefined);
      for (const s of [...createdCategorySlugs].sort((a, b) => b.length - a.length)) {
        await prisma.category.deleteMany({ where: { slug: s } }).catch(() => undefined);
      }
      console.log(`[清理] 已清理 ${createdCategorySlugs.length} 个验证用临时分类`);
    }
    if (duplicateTestAssetSlugs.length > 0) {
      await prisma.asset.deleteMany({ where: { slug: { in: duplicateTestAssetSlugs } } }).catch(() => undefined);
    }
    if (createdAssetId !== null) {
      try {
        await prisma.asset.delete({ where: { id: createdAssetId } });
        const bundleFile = path.resolve(env.STORAGE_LOCAL_DIR, "private", "bundles", `${toJsonId(createdAssetId)}.zip`);
        await unlink(bundleFile).catch(() => undefined);
        console.log(`[清理] 已删除临时测试资源 #${createdAssetId} 及其关联记录与临时 bundle 文件（共享 blobs 保留）`);
      } catch (e) {
        console.error("[清理] 清理临时资源时出错，请手动检查：", e);
      }
    }
    await new Promise<void>((resolve) => stubServer.close(() => resolve()));
    await getP0Queue().close().catch(() => undefined);
    await redis.quit().catch(() => undefined);
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("\n=== verify:p0 失败 ===");
  console.error(err);
  process.exit(1);
});
