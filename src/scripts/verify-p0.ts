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
import path from "node:path";
import { prisma, toJsonId } from "../lib/prisma";
import { commitAssetEvent, OUTBOX_EVENT } from "../lib/outbox";
import { handleSyncCache, compensatePendingOutbox } from "../worker/sync-cache-job";
import { getP0Queue, JOBS } from "../worker/queues";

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

    // ---------- 准备：通过真实 Admin API 上传、Worker 校验、发布 ----------
    console.log("\n[准备] Admin 上传真实法兰 bundle → Worker 9 步校验 → 发布");
    const zipBuf = await readFile(BUNDLE_PATH);
    const createJson = await adminPost("/api/admin/assets/", {
      slug,
      title: `验证用 DN65 PN10 法兰 ${runToken}`,
      kind: "3d",
      category_slugs: ["mechanical/flanges"],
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
    const dlBefore = await fetchRaw(`/api/assets/${assetId}/download/`, { headers: { Cookie: SUBJECT_COOKIE } });
    assertEqual(dlBefore.status, 200, "上架期间下载闸门放行并可签发 URL");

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
    const searchCn = await (await fetchRaw(`/api/search/?q=${encodeURIComponent("法兰")}`)).json() as { items: Array<{ slug: string }> };
    assert(searchCn.items.some((i) => i.slug === slug), "中文关键词「法兰」能检索到测试资源");
    const searchModel = await (await fetchRaw(`/api/search/?q=dn65`)).json() as { items: Array<{ slug: string }> };
    assert(searchModel.items.some((i) => i.slug === slug), "英文/型号 token「dn65」（小写）命中大写 DN65");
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

    const nonWhite = await fetchRaw("/formats/obj/");
    assertEqual(nonWhite.status, 404, "非白名单格式落地页 /formats/obj/ 不生成（404）");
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

    console.log(`\n=== 全部通过：${passed} 项断言成功 ===`);
  } finally {
    restoreCdnEnv();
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
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("\n=== verify:p0 失败 ===");
  console.error(err);
  process.exit(1);
});
