# B4-05 Outbox 事件格式与 P0 集成验证（ADR-001 验证期口径）

基线：`技术图纸3D平台-架构讨论纪要.md` v2.6 + `ADR-001-一人验证期极简架构.md`。
验证期用 **BullMQ + PG 事务性 Outbox + PG 检索**；Meilisearch 同步与每日对账后置。

## 1. Outbox 事件格式（`asset_publish_outbox`）

发布、更新、下架时在**同一 PG 事务内**写记录，`UNIQUE (asset_id, version)` 是幂等硬约束。

```json
{
  "outbox_id": 4821,
  "asset_id": 1024,
  "version": 3,
  "event_type": "ASSET_PUBLISHED",
  "payload": {
    "slug": "hex-flange-bearing-a7c3",
    "category_slugs": ["mechanical/bearings"],
    "formats": ["stl", "step"],
    "published_at": "2026-12-30T01:20:00Z"
  }
}
```

| 字段 | 约束 |
|---|---|
| `event_type` | `ASSET_PUBLISHED` / `ASSET_UPDATED` / `ASSET_UNPUBLISHED` |
| `asset_id` + `version` | 唯一；与 `assets.version` 严格对齐 |
| `payload` | 仅存计算 ISR / sitemap / CDN 路径所需的最小字段 |

## 2. 投递与消费链路

1. **事务内**：Admin 发布 → `UPDATE assets SET status='published', version=version+1, ...` → `INSERT INTO asset_publish_outbox ... ON CONFLICT (asset_id, version) DO NOTHING` → `COMMIT`；
2. **事务后投递**：`queue.add('sync-cache', { outboxId }, { jobId: 'sync:' + assetId + ':' + version })`，利用 BullMQ 原生 `jobId` 做第二层去重；BullMQ 5 要求自定义 `jobId` 不含冒号或恰好 3 段（兼容 repeatable），故统一采用 `sync:<assetId>:<version>` 与 `retry:<outboxId>:<timestamp>` 形式；
3. **Worker 消费**（TS，同仓共享 Prisma）：按 `outbox_id` 读取，置 `processing`；按 `(asset_id, version)` 幂等校验，若存在更高版本的 `processed` 记录则跳过旧事件；
4. **执行**：命中 `config/facet-whitelist.json` 才刷新对应资产页与分类/白名单页 → 更新 sitemap 分片（`lastmod` 用真实 `published_at`）→ CDN 按路径 purge；`ASSET_UNPUBLISHED` 则移除 sitemap 条目并 purge。
   - **缓存失效边界**：`revalidatePath()` 只能在 Next.js 进程内调用，独立 BullMQ Worker 进程不可直接调用。验证期按纪要 9.1 spike 4 以 **CDN 为唯一缓存层**：Worker 只更新 sitemap 并调 CDN purge，页面由回源重新生成；若将来启用 Next.js 进程内 ISR 缓存，则由 Worker 调受鉴权的内部端点 `/api/internal/revalidate` 触发。
5. **回写**：成功置 `status='processed'`、`processed_at=now()`；失败置 `failed`、`retry_count+1`、`last_error`，由 BullMQ 退避重试；
6. **补偿兜底**：每 5 分钟一次 BullMQ Repeat Job，扫描 `status IN ('pending','failed') AND created_at < now() - interval '2 minutes'`，用带时间戳的 `jobId: retry:${outbox.id}:${Date.now()}` 重新投递，绕开 BullMQ 已完成任务的 `jobId` 去重；`retry_count` 达到 5 次后停止自动补偿并告警。

> 保留这张表不是为了 Meilisearch 双写，而是为了兜住「DB 提交成功但 Redis 瞬断或进程崩溃」导致的静默缓存陈旧。

### 2.1 facet 白名单配置示例

`config/facet-whitelist.json`（索引与 ISR 共用一份配置）：

```json
{
  "landing_pages": [
    { "path": "/formats/step/", "filter": "formats = step" },
    { "path": "/formats/stl/", "filter": "formats = stl" },
    { "path": "/formats/dxf/", "filter": "formats = dxf" }
  ],
  "category_slugs": ["mechanical", "mechanical/bearings", "electronics/enclosures"],
  "max_asset_count_for_landing": 5
}
```

白名单外的筛选组合一律 `noindex` + canonical 回基础分类页，不生成 ISR 落地页。

## 3. 验证期检索落地（PostgreSQL）

```sql
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX idx_assets_title_trgm ON assets USING GIN (title gin_trgm_ops);
CREATE INDEX idx_assets_summary_trgm ON assets USING GIN (summary gin_trgm_ops);
CREATE INDEX idx_assets_title_simple ON assets USING GIN
  ((to_tsvector('simple', coalesce(title, '') || ' ' || coalesce(summary, ''))));
CREATE INDEX idx_assets_tags ON assets USING GIN (tags);
```

能力边界（ADR-001 §2.2）：

- `pg_trgm`：中文 **≥3 字**子串、英文与型号模糊（如「六角法兰」「a7c3」）走 GIN 索引；
- `to_tsvector('simple', ...)`：把中英混排里的 `STEP` 等英文与型号拆成独立 token，**不对中文分词**；
- 2 字中文词（如「法兰」）构不出 3-gram，`ILIKE '%法兰%'` 退化为顺序扫描；验证期数据规模下仍为毫秒级，不挂载 `zhparser` 等 C 扩展；
- 多维筛选由 `tags` GIN 与少量精确索引承接，发布即查可见，零同步延迟、零数据不一致。

## 4. 两项 P0 集成验证（验证期口径）

### 验证 ① 单实例 `revalidatePath` + CDN 按路径 purge 一致性

| 步骤 | 操作 | 通过标准 |
|---|---|---|
| 1 | 发布资源 A | outbox `processed`，`/assets/<slug>/` 返回 200 且含新标题与结构化数据 |
| 2 | 修改标题并重新发布（`version+1`） | 触发 `revalidatePath` 与 CDN purge；再次请求返回新标题，无旧内容残留 |
| 3 | 重放同一 `(asset_id, version)` 事件 3 次 | outbox 唯一约束与 BullMQ `jobId` 生效，无重复副作用 |
| 4 | 模拟 Redis 瞬断导致投递失败 | outbox 保留 `pending`，5 分钟补偿任务重投后自动 `processed` |
| 5 | 模拟 purge 失败一次 | 事件置 `failed`、退避重试并告警；恢复后自动 `processed` |

> CDN 尚未接入的验证期，本项简化为 ISR 回源验证；正式上 CDN 时再完整跑一遍 purge 部分。

### 验证 ② Outbox → 白名单 ISR → sitemap / purge

| 步骤 | 操作 | 通过标准 |
|---|---|---|
| 1 | 发布命中白名单的资源 B（如 `formats=step`） | 列表页即时可搜；`/formats/step/` ISR 页面更新；sitemap 分片新增该 URL；CDN purge 对应路径 |
| 2 | 发布未命中白名单的资源 C | 列表页可搜；**不**生成任何新 facet 落地页、不 purge 白名单页 |
| 3 | 下架资源 B | 列表页不可搜；`/assets/<slug>/` 返回 404；sitemap 移除该 URL |
| 4 | 检查 robots / canonical | `/api/`、`/go/` 被 Disallow；筛选参数页 `noindex` + canonical 回基础分类页；可索引页 self canonical |

## 5. 后置能力（资源数 > 500 或筛选成为热点时启用）

在同一 BullMQ 消费步骤插入 Meilisearch upsert / delete，并启用每日 PG 与 Meilisearch 对账；`asset_publish_outbox.payload` 按当时需要扩展字段，不改表结构、不改前端。
