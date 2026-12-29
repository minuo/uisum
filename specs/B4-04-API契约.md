# B4-04 接口契约（P0）

基线：`技术图纸3D平台-架构讨论纪要.md` v2.6。本文档不修改纪要正文。

## 1. 通用约定

| 项 | 约定 |
|---|---|
| 协议 | HTTPS only；JSON 请求/响应（`Content-Type: application/json; charset=utf-8`） |
| 身份 | 第一方 httpOnly Cookie `subject_id`，值 `anon:<uuid v4>`；`Path=/`、`SameSite=Lax`、`Secure`、`Max-Age=31536000`；**作用域仅当前主机，禁止 `.uisum.com`** |
| 追踪 | 响应头 `X-Request-Id`；客户端可传同名请求头，服务端生成并回传 |
| 错误格式 | `{"error":{"code":"...","message":"...","request_id":"..."}}` |
| 缓存 | 所有 `/api/` 与 `/go/` 响应默认 `Cache-Control: no-store`，`X-Robots-Tag: noindex, nofollow`；`robots.txt` 中 `Disallow: /api/` 与 `Disallow: /go/` |
| 幂等 | 写操作支持 `Idempotency-Key` 请求头，服务端按 `(subject_id, endpoint, key)` 去重 |
| 时区 | 所有时间字段 ISO 8601 UTC（带 `Z`） |
| 尾斜杠 | Next.js `trailingSlash: true` 保证页面 URL 与 canonical/sitemap 一致；动态端点无尾斜杠请求会 308 到带尾斜杠形式，站内链接与签名 URL 统一使用带尾斜杠（如 `/api/assets/:id/download/`、`/api/blobs/private/?...`、`/go/:id/`） |

### 1.1 `subject_id` 签发规则

- 任意进入站点的请求，若缺少合法 `subject_id` Cookie，由边缘层或 Next.js middleware 签发 `anon:<uuid>` 并写 `subject_aliases(alias_id, canonical_subject_id)` 自映射；
- 服务端**绝不信任请求体或查询参数中的 `subject_id`**，只认 Cookie；
- 不做设备指纹；用户清 Cookie 即产生新匿名主体（P2 轻账号上线后提供身份合并）。

---

## 2. 下载闸门：`GET /api/assets/:id/download`

唯一文件出口。**禁止缓存，禁止把对象存储直链或签名 URL 暴露给页面 HTML/ISR 静态产物。**

### 2.1 请求

| 位置 | 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|---|
| path | `id` | integer | 是 | `assets.id` |
| query | `variant` | string | 否 | 指定 `asset_files.variant_name`；缺省取 `sort_order` 最小的来源变体 |
| cookie | `subject_id` | string | 是 | 由 middleware 签发 |
| header | `Idempotency-Key` | string | 否 | P2 积分下载时必填，用于重复点击返回同一凭证 |

### 2.2 服务端决策顺序

1. **限流**（Redis，关键路径之前）：每 IP `60 次/小时`、每 subject `50 次免费下载/天`；超限返回 `429 RATE_LIMITED`。
2. **资产状态**：`assets.status = 'published'` 且必要产物齐全（`preview_status IN ('ready','degraded')`）；否则 `409 ASSET_NOT_PUBLISHED`。
3. **变体解析**：按 `asset_id` 与 `variant` 查 `asset_files`，取 `asset_blobs.bucket_kind = 'private'` 且 `scan_status = 'clean'`（验证期由本地预处理机按需杀毒 + 服务端 magic number / 扩展名白名单判定后写入）；否则 `404 VARIANT_NOT_FOUND`。
4. **闸门**：调用唯一函数 `canDownload(asset, subject)`：
   - P0：恒返回 `allow`；
   - P2：`credit_price = 0` 直接放行；`credit_price > 0` 走 4.4 的幂等扣减事务，余额不足返回 `402 CREDIT_INSUFFICIENT`。
5. **签发凭证**（PG 事务）：生成 128-bit 随机 `token`，`expires_at = now() + 10 minutes`；若带 `Idempotency-Key` 且已有有效凭证，直接返回原 `token` 与重新签发的短时签名 URL，不重复扣分。
6. **签名 URL**：对私有桶 `storage_key` 签发 10 分钟有效签名 URL（落在 5–15 分钟约定区间内）。
7. **落日志**：验证期同步单条写 `download_logs(status='issued')`；量大后再改为异步批量落盘。

### 2.3 响应 `200 OK`

```json
{
  "asset_id": 1024,
  "slug": "hex-flange-bearing-a7c3",
  "download_url": "https://oss.example.com/private/...?signature=...&expires=...",
  "expires_in": 600,
  "grant_token": "b7f0c2...",
  "filename": "hex-flange-bearing-a7c3.stl",
  "format": "stl",
  "byte_size": 12345678,
  "sha256": "9f86d081884c7d659a2feaa0c55ad015..."
}
```

### 2.4 错误码

| HTTP | code | 场景 |
|---|---|---|
| 400 | `INVALID_PARAM` | `id` 非法或 `variant` 格式错误 |
| 404 | `ASSET_NOT_FOUND` | 资产不存在 |
| 404 | `VARIANT_NOT_FOUND` | 指定变体不存在或文件未通过杀毒 |
| 409 | `ASSET_NOT_PUBLISHED` | 未上架、已下架或必要产物未就绪 |
| 429 | `RATE_LIMITED` | IP 或 subject 超限；响应头带 `Retry-After` |
| 402 | `CREDIT_INSUFFICIENT` | P2 积分不足 |
| 500 | `SIGNING_FAILED` | 签名服务异常，告警且不回退公开直链 |

---

## 3. 联盟跳转：`GET /go/:id`

- `:id` 为联盟渠道或推荐位标识，映射存 Redis KV：`{target_url_template, partner_tag, ttl}`；**不查询业务库**；
- 服务端按渠道规则组装目标 URL，返回 `302 Found`；
- 页面侧所有联盟链接渲染为 `rel="sponsored nofollow"`，`target="_blank"`；
- 响应头 `Cache-Control: private, no-store`、`X-Robots-Tag: noindex, nofollow`；未知 `:id` 返回 `404` 并记日志；
- 广告位与下载链路物理隔离，不参与 `canDownload`。

---

## 4. Admin API（与公网隔离）

### 4.1 鉴权与隔离

- 仅内网/VPN 可达，或边缘层按 IP 白名单放行；
- 管理员会话 + CSRF Token；不复用公网 `subject_id`；
- 全部写操作写 `asset_reviews` 留痕。

### 4.2 审核流状态机

```
draft --upload--> uploaded --bundle/complete--> validating --worker--> reviewed
                                                    |                    |
                                               (校验失败)           publish / reject
                                                    v                    v
                                                 rejected          published / rejected
published --unpublish--> unpublished --(重新编辑)--> validating
```

| 状态 | 含义 | 可索引 |
|---|---|---|
| `draft` | 已创建资产占位，未上传文件 | 否 |
| `uploaded` | 分片上传进行中 | 否 |
| `validating` | 已宣告 Bundle 完成，Worker 校验中 | 否 |
| `reviewed` | 校验通过，待人工审核 | 否 |
| `published` | 审核通过，ISR 与 sitemap 可见 | 是 |
| `rejected` | 校验或审核退回，带原因 | 否 |
| `unpublished` | 下架（合规/替换），保留历史与下载日志 | 否 |

### 4.3 端点清单

| 方法 | 路径 | 请求要点 | 响应要点 |
|---|---|---|---|
| `POST` | `/admin/assets` | `{slug, title, kind, category_slugs, tags, source_statement, license_statement}` | 创建 `draft` 资产，返回 `asset_id` 与整文件上传凭证（验证期单文件 ≤50 MB 整体 PUT，不做分片） |
| `POST` | `/admin/assets/:id/bundle/complete` | `{bundle_zip_key, meta_json, entries:[{role,variant_name,format,storage_key,sha256,byte_size,mime_type}]}` | 校验 `bundle.zip` 解压安全（Zip 炸弹、路径穿越、文件数上限）后写 `asset_blobs`/`asset_files`/`asset_previews` 与 `assets.meta`，状态置 `validating`，投递 BullMQ 校验任务 |
| `POST` | `/admin/assets/:id/validate` | Worker 回调：`{preview_status, fail_reasons:[], preview_updates:{}}` | 回写 `preview_status`；通过且必要产物齐全 → `reviewed`；必要项失败 → `rejected`；可选产物失败 → `degraded` 且不阻塞 |
| `POST` | `/admin/assets/:id/review` | `{decision: "publish"\|"reject", reason?}` | `publish` 校验 `status=reviewed` 且 `preview_status IN ('ready','degraded')` → `status=published`、`version+1`、`published_at=now()`、`search_dirty=true`，**同事务写 `asset_publish_outbox(event_type='ASSET_PUBLISHED')`**，提交后 `queue.add('sync-cache', { outboxId }, { jobId: 'sync:' + assetId + ':' + version })`；`reject` → `status=rejected` 并写 `asset_reviews` |
| `POST` | `/admin/assets/:id/unpublish` | `{reason}` | `status=unpublished`、`version+1`，同事务写 `ASSET_UNPUBLISHED` 事件并投递任务 |
| `GET` | `/admin/assets/:id` | — | 资产详情、文件/预览清单、校验报告、审核历史 |
| `POST` | `/admin/redirects` | `{from_path, to_path, note?}` | 登记 `url_redirects`（仅 301；`from_path` 禁通配；写入前校验 `to_path` 返回 200） |

### 4.4 P2 积分扣减事务（预留，不启用）

与纪要 4.4 一致，`canDownload` 内部在 `credit_price > 0` 时执行：

```sql
BEGIN;
INSERT INTO credit_ledger(subject_id, delta, reason, ref_id, idempotency_key)
VALUES ($1, -$price, 'download_spend', $asset_id, $key)
ON CONFLICT (idempotency_key) DO NOTHING RETURNING id;
UPDATE credit_balance SET balance = balance - $price, updated_at = now()
WHERE subject_id = $1 AND balance >= $price;
INSERT INTO download_grants(token, asset_id, blob_sha256, subject_id, idempotency_key, expires_at)
VALUES ($token, $asset_id, $blob_sha256, $1, $key, now() + interval '10 minutes');
COMMIT;
```

---

## 5. 身份接口

| 方法 | 路径 | 阶段 | 说明 |
|---|---|---|---|
| `GET` | `/api/subject` | P0 | 返回 `{subject_id, canonical_subject_id}`，只读；用于前端展示与排查 |
| `POST` | `/api/subject/merge` | P2 | 鉴权后把 `anon:xxx` 的余额、下载记录、凭证迁到 `usr:yyy`，在 `subject_aliases` 写 `anon:xxx → usr:yyy`；老访客不清零 |

---

## 6. 安全基线

- 私有桶禁止公共读策略；所有下载 URL 必须带签名与过期时间；
- Admin API 不暴露于公网，密钥走环境变量/密钥管理服务，不入库不入仓；
- `ip_hash` 使用带服务端盐的单向哈希，不存明文 IP；
- 下载限流与上传配额（管理员 100 条/天，后续用户 5 个/天）均在服务端强制，不依赖前端；
- `bundle.zip` 解压须检查压缩包炸弹（解压后总大小与文件数上限）、单文件 ≤50 MB 与路径穿越；
- 验证期不部署 ClamAV 常驻容器，靠本地预处理机按需杀毒 + 服务端 magic number / 扩展名白名单 + 私有桶防御；开放投稿时把 ClamAV 加回为投稿前置门槛。
