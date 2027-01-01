# UISUM 开发文档（唯一人读基线）

- 版本：v1.33（2027-01-02）
- 定位：合并原架构纪要 v2.6、ADR-001 与 B4 契约包后的**唯一说明性开发文档**；此前的 `技术图纸3D平台-架构讨论纪要.md` 与 `specs/` 目录已归并删除。
- **代码运行时读取的机器格式文件（保留，不并入 md）**：
  - `db/schema.sql`：PostgreSQL 16 完整 DDL（15 张表、CHECK/唯一约束、索引、触发器），`pnpm db:migrate` 与本地 `pnpm db:local` 直接执行它。
  - `db/seed-categories.sql`：分类树种子（1 个一级分类 `mechanical` + 8 个二级分类，幂等 `ON CONFLICT DO NOTHING`）；`pnpm db:seed` 与 `pnpm db:local` 启动时自动幂等同步，全新环境开箱可用。
  - `db/migrations/*.sql`：增量迁移 SQL（须幂等，如 `IF NOT EXISTS`，且不含带分号的函数体），由 `pnpm db:upgrade` 或 `pnpm db:local` 启动时通过 Prisma `$executeRawUnsafe` 自动执行（不依赖 psql）。
  - `config/meta.schema.json`：`meta.json` 的 JSON Schema（Draft 2020-12），本地预处理预校验与 Worker 服务端校验都直接读取它（由 `src/lib/meta-schema.ts` 加载）。
  - `prisma/schema.prisma`：Prisma 客户端映射（与 `db/schema.sql` 对齐，禁 `db push`）。
  - `config/facet-whitelist.json`：可索引 facet 落地页白名单（当前含 `stl`、`obj`、`step`、`dxf`；是否可访问、是否展示入口还取决于库内是否真有已上架对应格式资源，见 §7 与 §9.3）。
  - `config/render.settings.json`：管理后台系统设置的本地同步快照（`pnpm settings:sync` 从 `/api/admin/settings/export/` 拉取，带 `version`/`sha256`）；由 `preprocess` 与 `render:turntable` 读取作为默认参数，CLI 与 `meta.json` 的 `render` 覆盖优先级更高。

---

## 1. 项目定位与边界

面向单人运营的工业图纸（3D 模型 / 2D 图纸）资源分享下载站。

- **核心流程**：管理员用本地预处理工具批量生成必要预览与元数据、打包 `bundle.zip`，经服务端校验与人工审核上架；用户从搜索引擎进入，通过静态预览与技术参数确认细节后，经统一下载闸门获取私有桶原文件。
- **商业演进**：前期全站免费免登录下载，以广告/联盟变现并积累长尾流量；后期对部分高价值资源叠加积分闸门，积分由广告奖励、任务与联盟返利等服务端回调发放（未来可购买积分）。
- **核心约束**：运营极简、服务端零渲染、SEO 友好、原文件私有桶 + 短时签名凭证保护、下载入口预留积分扣减能力、合规文本在首个对外正式资源上架前就位。
- **内容纪律**：准确性优先于数量与速度，不设数量 KPI；来源不可追溯、授权不明、产物契约不完整或元数据不一致一律退回。内部口号「单兵作战、内容为王、先免费引流、后积分变现」以上述口径为准。

**明确不做（P0）**：付费商品、购物车、订单、支付网关、卖家店铺与分账、订阅会员、密码用户系统、服务端 CAD 转码/渲染（Blender headless / PythonOCC / ODA）、3D 测量/剖切/爆炸图。

| 阶段 | 范围 |
|---|---|
| P0 | 静态/回源前台 + CDN；匿名免费下载闭环、`subject_id`、统一闸门、`/go/` 联盟跳转、下载日志；`AssetBundle` 契约、Admin 上传校验与审核流；URL/SEO 契约与两项集成验证 |
| P1 | 广告/联盟数据看板、多维筛选增强、防刷限速与配额、带宽与抓取统计、白名单扩展（资源 > 500 时评估 Meilisearch） |
| P2 | 积分下载（`credit_ledger` 流水、`credit_balance` 快照、幂等扣减、`download_grants`、AdMob/AdSense SSV 服务端回调、轻账号 magic link 与 `anon→usr` 身份合并、积分规则页） |
| P3 | 积分购买、企业授权、格式互转、参数化配置、插件/开放 API（积分不可提现、不与法币兑换、不可转让） |

---

## 2. 现行极简架构（ADR-001 口径，覆盖早期方案中的 Python/Meilisearch 等选型）

### 2.1 架构减法对照

| 议题 | 现行方案（执行口径） | 加回条件 |
|---|---|---|
| 全栈与 Worker | **单仓 TypeScript**：Next.js 15（App Router）+ BullMQ 5 Worker，共享 `prisma/schema.prisma` 与 TS 类型（不用 Python/Celery） | 无需加回 |
| 杀毒 | 本地预处理机按需杀毒 + 服务端 magic number / 扩展名白名单 + 私有桶（**不部署 ClamAV**，省 1–1.5 GB 常驻内存） | 开放用户投稿 |
| 搜索与筛选 | **PostgreSQL 兼任主库与检索**（`pg_trgm` + `to_tsvector('simple')` + GIN）；不部署 Meilisearch、不做每日对账 | 资源数 > 500 或筛选成为热点 |
| 有状态存储（生产） | 托管 PostgreSQL（同区域、自带快照）+ 云对象存储 OSS/COS/R2；计算节点无状态 | 无需加回 |
| 预览产物 | 3D：4 张转台 WebP；2D：PDF + 低分辨率首屏图；**验证期彻底禁收 GLB 预览与 SVG**（不写 GLB 解析、SVG 消毒、`<model-viewer>`、`3DModel` 分支；DDL 预留列保留） | V1.1（有稳定自然流量与收入后） |
| 上传与日志 | 整体上传 `bundle.zip`（≤50 MB），下载日志同步单条 INSERT | 开放投稿 / 日下载上千 |
| 运维 | 最小 CI（typecheck + test + build）、托管库快照、非密钥配置模板（`.env.example`）入 Git、密钥与 `.env.local` 不入库 | 出现真实流量与收入 |
| 本地开发（无 Docker） | 本机 `PGlite`（WASM PG + 协议代理，`pnpm db:local`）+ 本机 `redis-server`（仅开发，生产仍用托管 PG） | — |

### 2.2 不可减的 5 条地基

1. URL 契约、规范主机、self canonical、robots / sitemap 结构；
2. 下载闸门 `canDownload` + `subject_id` Cookie 抽象 + 原文件私有桶（绝不出公开直链）；
3. `assets.version` 与 `asset_publish_outbox` 的 `(asset_id, version)` 幂等锚点；
4. `asset_blobs.sha256` 内容哈希寻址与 `meta.json` 规格；
5. 合规文本（授权声明、侵权投诉与下架、隐私与 Cookie 告知）在正式资源上架前就位。

### 2.3 读写链路

- **上架（写）**：本地预处理产 `bundle.zip` → Admin 创建/上传/触发校验 → BullMQ Worker 9 步校验写 `asset_blobs`/`asset_files`/`asset_previews` → `reviewed` → 人工发布（事务内更新 `assets` + 写 `asset_publish_outbox`）→ 事务后投 BullMQ → 更新 sitemap / CDN purge。
- **下载（读）**：页面点击下载 → `GET /api/assets/:id/download/` → Redis 双维限流 → PG 校验状态与私有桶 `scan_status` → `canDownload` 闸门 → 写凭证与签名 URL → 浏览器/前端跳转签名 URL 获取原文件。

---

## 3. 本地开发运行手册

### 3.1 环境与启动顺序

本机为 Intel Mac、无 Docker（Homebrew 已停供 x86_64 预编译包），故本地数据库用纯 npm 的 PGlite：

```bash
# 0. 依赖与环境文件（首次）
pnpm install
cp .env.example .env.local   # 仓库本地已配好 .env.local（勿提交）

# 1. 启动四个常驻服务（按依赖顺序）
pnpm db:local                # PGlite PostgreSQL（127.0.0.1:5432）：首启执行 db/schema.sql，每次启动自动幂等同步增量迁移与分类种子
redis-server --port 6379 --save "" --appendonly no   # Redis 6379
pnpm start                   # 需先 pnpm build；Next.js 监听 3000
# 或开发热更新：pnpm dev（注意首次会清理 .next）
set -a && source .env.local && set +a && pnpm worker  # BullMQ Worker（独立终端）

# 2. 常用命令
pnpm typecheck               # tsc --noEmit
pnpm test                    # vitest 核心单测
pnpm build                   # next build
pnpm db:migrate              # 对真实 psql 目标执行 db/schema.sql（本机未装 psql；本地改用 db:local/db:upgrade）
pnpm db:upgrade              # 基于 Prisma 执行 db/migrations/*.sql 幂等增量迁移（本地/托管库通用，无需 psql）
pnpm db:seed                 # 基于 Prisma 幂等同步分类种子 db/seed-categories.sql
pnpm preprocess <dir>        # 本地预校验 meta.json 并打 bundle.zip
pnpm seed:flange             # 重新生成 DN65 PN10 法兰测试素材（仅产素材，上架走后台）
pnpm tsx src/scripts/build-dn65-ball-valve.ts  # 生成 DN65 PN16 球阀 STL+OBJ 素材与 4 张 800×800 预览（随后 pnpm preprocess .data/seed/dn65-ball-valve-pn16 打包，仅产素材、不自动入库）
pnpm seed:parts              # 早期批量标准件脚本（螺母/弯头可用；其 PN10 法兰段为旧 C+f1 口径，法兰请勿再用它覆盖，统一用 catalog:build）
pnpm catalog:build -- --family pl-pn16            # v1.16 尺寸目录批量生成器：从已核准尺寸表生成并走真实链路上架（已上架跳过）
pnpm catalog:build -- --family pl-pn10 --rebuild  # 存量同 slug 走「下架→换包→Worker 校验→发布→Outbox」重建（ID/slug 不变）；--family 支持 pl-pn10/16/25、nut-6170、bearing-276、elbow-12459、gasket-pn10/16/25（或组合别名 gaskets）、all（轴承 --dn 按型号数字如 6204），另支持 --dry-run
pnpm verify:p0               # P0 集成验证（需 4 个本地服务在线）：285 项断言（自动干净退出），自动清理临时测试资源、分类、工单与临时 Redis 计数
rm -rf .next && pnpm build  # 本机 WorkBuddy 沙箱构建：新版安全删除垫片拦截 next build 内部递归 rm 报 EISDIR，需先 shell 清空 .next 再构建
```

### 3.2 本地配置与开发约定

- `.env.local` 中 `DATABASE_URL` 带 `&pgbouncer=true`（禁用 Prisma 命名 prepared statement，规避 PGlite 重启后的 `42P05` 错误）；PGlite socket 服务 `maxConnections` 默认为 **50**（可用 `LOCAL_PG_MAX_CONNECTIONS` 覆盖），同时 `src/lib/prisma.ts` 自动为每个 Prisma 实例的 URL 补 `connection_limit=5`（可用 `PRISMA_CONNECTION_LIMIT` 覆盖）。此前 PGlite `maxConnections=10` 叠加 Prisma 默认按 CPU 核数放大的连接池，会被 Web/Worker 的 idle 连接占满导致 CLI/新查询无限挂起，现已根治。
- `.env.local` 中存储驱动 `STORAGE_DRIVER=local`：私有文件落 `.data` 下，签名 URL 指向本站 `/api/blobs/private/`（HMAC 签名、10 分钟有效）；公开预览图经 `/preview/...` 提供。生产切 SigV4 对象存储。
- **开发阶段管理端 Token 约定（用户明确）**：开发阶段不修改 token 值，开发与测试登录管理端直接使用当前值：
  - `ADMIN_API_TOKEN` = `replace-with-admin-token`
  - `ADMIN_CSRF_TOKEN` = `replace-with-csrf-token`
  - `ADMIN_IP_ALLOWLIST` = `127.0.0.1`（本地白名单）

### 3.3 管理后台（网页入口）

- 地址：**http://localhost:3000/admin/**（注意带尾斜杠；未带会 308 到 `/admin/`）。
- 功能（已对齐 P0 本地闭环契约）：
  - 登录：令牌登录（写 `admin_token`/`admin_csrf` httpOnly Cookie，12 小时有效，前端不存明文）。
  - 布局（v1.7 重构，v1.9 混合折叠，v1.12 收敛为单一顶栏开关 + Logo 链前台）：`src/components/site-chrome.tsx` 检测路径以 `/admin` 开头时只渲染子节点，**不套前台左侧栏、吸顶搜索顶栏、宽屏容器与 footer**；后台为左侧固定深色导航（`#0f172a`，展开 224px / 折叠 68px，折叠状态写 `localStorage('uisum_admin_nav_collapsed')`，底部仅在展开态展示「IP 白名单校验已启用 / 双令牌会话 · 有效期 12h」）+ 右侧浅灰 `#f4f5f7` 内容区与吸顶白底工具条。**侧栏折叠与 Logo 交互（v1.12 现行口径，替代 v1.9 混合式）**：**折叠/展开唯一入口**是右侧吸顶工具条左侧常驻的 `aria-label="切换侧栏折叠"` 按钮（仅桌面显示，带 `aria-expanded={!sidebarCollapsed}` 与「收起侧栏/展开侧栏」title）；侧栏内部的「收起侧栏」按钮、折叠后 Logo 悬停/聚焦换「展开侧栏」按钮及 `railHover/railFocus` 状态已全部移除（v1.9 混合式不再使用）。**品牌 Logo 区整体为 `<a href="/" target="_blank" rel="noreferrer" aria-label="打开前台首页">`**：点击 `U` Logo（或展开态「UISUM 控制台 / Admin Console」文字）在新窗口打开前台首页，不打断后台未提交的上传/编辑表单（WordPress 式回站点前台）；折叠态（68px）下该链接仅显示 `U` 图标且悬停不再变形。移动端（`<1024px`）侧栏为抽屉（汉堡展开、遮罩 / Esc / 顶部「关闭导航菜单」关闭），且抽屉打开期间强制按展开态渲染（桌面折叠记忆不会导致移动抽屉只剩图标）。移动端 390px 实测无横向溢出。
  - 6 项主导航（品牌绿 `#00ae42` 实心圆角高亮 + 内容区主按钮/聚焦光圈/图表统一品牌绿）：`数据看板`（默认首屏）/ `资源列表`（Outbox 异常数 > 0 时显示徽标）/ `上传换包`（点击清空重传绑定回到新建模式）/ `侵权投诉`（`pending` 工单 > 0 时显示琥珀色待办角标，数据取自 `GET /api/admin/stats/` 的 `takedowns_pending`，结案后同步刷新）/ `301 映射` / `分类管理`（v1.9 由只读分类树升级）。
- 资源列表（v1.13 重构为全服务端筛选 + SQL 计数 + 服务端分页）：`GET /api/admin/assets/` 支持 `status`、`category`（`slug = category OR startsWith category/`，含子树且不误伤 `mech` 之类前缀）、`q`（标题/slug 模糊，输入 `#76` 或纯数字额外按 `id` 精确命中）、`issue=1`（SQL 子查询每资源最新一条 Outbox `MAX(id)` 且 `status <> 'processed'`）、`slug`（精确查重）与 `page`/`limit`（默认 20，夹取上限 200，兼容旧 `limit=200` 脚本调用；`orderBy: [updatedAt desc, id desc]` 防同时间戳分页串页，超出末页自动收敛到最后有效页）；响应统一附带 `total/page/limit/total_pages`、全局 `status_counts`（一次 `GROUP BY`）与全局 `issue_count`（不再像旧版每次拉两遍 `limit=200` 全量数据在前端数卡片、超 200 条统计失真）；`files` 仅 select `format`。查询参数解析/where 构造/页码窗口抽为纯函数模块 `src/lib/admin-asset-query.ts`。UI：9 张大统计卡改为紧凑状态胶囊 Tab 条（全部 + 7 状态带全局计数徽标，右侧红色「异常同步 N」按钮）；筛选栏保留分类下拉（切换即查）、搜索框（300ms 防抖自动查询 + 回车立即查，`aria-label="搜索资源"`）与「重置 / 刷新」；表格分类列显示真实分类中文名（悬停 title 显 slug），预览失败原因单行省略（title/详情看全文），点击整行（非按钮区）展开/收起详情；操作列收敛为状态主操作（发布/重新上架/重传）+「换包」（原「下架并换包」）+「编辑」+「详情」+「更多 ▾」下拉菜单（重同步缓存、下架资源/退回资源，点外部自动关闭）。底部分页栏显示「共 N 条 · 第 x / y 页」，支持每页 20/50/100 切换、上一页/页码窗口/下一页，翻页与改筛选只请求当前页，发布/下架后留在当前页局部刷新（末页清空自动由后端收敛页码）。已修复从「分类管理」点「资源」时叠加旧 `status/q` 筛选导致空列表的 bug（`onViewAssets` 显式清空其余条件、重置第 1 页请求；上传校验通过跳列表也清空全部筛选回到第 1 页再展开首行详情）。
  - 审核操作：待审核一键「发布」；已上架提供「重同步」（重发 `ASSET_UPDATED`）、琥珀色「下架并换包」（弹窗填原因确认后先执行 `unpublish` 下架并自动跳转到上传页绑定 `reuploadTarget`，新包校验通过并人工点发布后才重新上架）与普通「下架」及「编辑」（`PATCH` 重发）；已下架（`unpublished`）提供「重新上架」与「重传」；`draft`/`rejected`/`unpublished` 均可「重传」（直接往原资源 ID 传 zip 重新校验，不新建草稿）；`rejected` 不可直接发布；退回/下架用页面内弹窗填写原因。
  - 上传换包：4 步可视化步骤条；选择/拖入文件后即时做**本地预检**（必须 `.zip` 且 ≤ 50 MB，绿/红预检条即时反馈，不合规直接拦截提交）；重传模式顶部显示只读 mono 目标 slug 与资源 ID 绑定卡；分类胶囊多选（0–3 个，最终以 `meta.json classification.categories` 为准），校验通过后自动切回资源列表并展开该条详情。
- 分类管理（`src/app/admin/categories-panel.tsx`，v1.13 重构交互消除新建歧义）：左树（真实 `parent_id` 父子关系）右详情面板布局，保持 6 个主菜单不变。**交互规则（v1.13）**：不再常驻独立的「新建分类」表单、彻底移除「父级分类」下拉框（父级只能由左侧入口决定，从根上杜绝「看着二级分类却把子类建到别处」）；右侧同一时刻只显示「编辑面板」或「新建表单」其一——点树节点即退出新建态并显示编辑（选中二级分类时顶部显示「所属一级分类：父类 / 当前类」面包屑与「返回父类」链接，绝不出现新建子类入口；一级分类编辑面板内另附「+ 新建二级分类」按钮）。新建入口集中在左树：分类树标题栏右侧「+ 新建一级分类」（`aria-label="新建一级分类"`），每个一级分类行内「+ 子类」按钮（`aria-label="在<父类名>下新建二级分类"`）；新建表单顶部显示锁定父级只读输入框 `aria-label="新建分类父级"`、末段 slug 实时预览完整路径与前台 URL，提供「← 返回编辑」/「取消」按钮，创建成功后自动回到该新分类的编辑面板。后端能力不变：slug 只填末段自动拼父前缀、最多两层（父级非一级后端 400 `CATEGORY_PARENT_INVALID`）、拒绝 `page` 保留字、重复 slug 409、新分类 `sort_order` 排同级末尾；支持改中文名、`is_visible` 前台展示开关（关闭后直达 URL 仍可访问但 `noindex` 不进 sitemap/导航）、同级上移/下移事务重排、仅无子分类且未挂载资源可删（两步确认），slug/父级/depth/sort_order 锁定以保护旧链接与换包校验，资源挂载仍以 `meta.json` 为准。
  - 301 映射：网页登记 `url_redirects` 并查看列表、测试跳转。
  - 侵权投诉（`src/app/admin/takedowns-panel.tsx`）：按 `pending / actioned / rejected / all` 筛选并显示状态数量徽标；结案「下架并结案」或「驳回」后自动刷新资源列表与侧栏待办角标；链接与强调色统一为品牌绿。
  - 数据看板（`src/app/admin/stats-panel.tsx`，调 `GET /api/admin/stats/`）：6 张 KPI 卡、近 14 天趋势纯 SVG 双柱图（下载签发与联盟点击柱均用品牌绿，按 UTC 日期分桶补零）、下载格式分布、联盟渠道点击表与 Top 10 下载排行。
- 鉴权机制：中间件 `src/middleware.ts` 把 `admin_token`/`admin_csrf` Cookie 转为 `Authorization` 与 `X-CSRF-Token` 请求头，后端 `authorizeAdmin` 逻辑不变（IP 白名单 + 双令牌比对）；Cookie `Secure` 属性按请求是否 HTTPS 自动判断。
- 隔离：页面带 `<meta name="robots" content="noindex, nofollow">`，`robots.txt` `Disallow: /admin/`。

### 3.4 Git

- 远程：GitHub 私有仓库 `git@github.com:minuo/uisum.git`（https://github.com/minuo/uisum）。
- 忽略项：`node_modules/`、`.next/`、`.next-*/`、`.data/`、`.env.local`、`.workbuddy/` 等不入仓。

---

### 3.5 Docker 全栈部署（compose.app.yaml，v1.22 落地）

本机 Docker（colima 运行时，Docker 29.5.2 / Compose v2.40.3）已完整部署并验证通过，且与本地 PGlite 开发栈 **并存互不干扰**。

> **一页速查版**：根目录 [`Docker部署说明.html`](./Docker部署说明.html)（浏览器直接打开，命令一键复制，支持 A4 横向一页打印），汇总拓扑端口隔离、日常运维、数据迁移、`verify:p0` 验证、六条红线与 colima/构建/快照踩坑对照表；本节为完整文字契约。

**文件组成**：
- `Dockerfile`（多阶段，基础镜像 `node:22-bookworm-slim` + `openssl`）：
  - `deps`：`pnpm install --frozen-lockfile`（含 `tsx` 供 Worker 使用，镜像内 npm 拉包走 `registry.npmmirror.com` 加速）；
  - `builder`：`prisma generate` + `pnpm build`（内置构建期占位 `DATABASE_URL`/`REDIS_URL`/`PUBLIC_BASE_URL`，因 `next build` 收集 `/robots.txt` 数据会触发模块顶层 `env.ts` Zod 必填校验；占位值不写入运行镜像）；
  - `runner`（`web` 目标）：基于 `output: "standalone"` 直接跑 `node server.js`（Prisma 查询引擎 `libquery_engine-debian-openssl-3.0.x.so.node` 已被 Next nft 自动打包），显式拷贝 `config/`（`meta-schema.ts` 运行时按 `process.cwd()/config/meta.schema.json` 读取）与 `.next/static`；
  - `worker`：保留完整依赖跑 `./node_modules/.bin/tsx src/worker/index.ts`（直接 exec 接收 SIGTERM 优雅停机）。
- `compose.app.yaml`：项目名 `uisum-docker`，编排 `postgres:16-alpine` + `redis:7-alpine` + `web` + `worker`（原 `compose.yaml` 仅为 5432/6379 开发依赖栈，保持不变）。
- `.dockerignore`：排除 `node_modules`、`.next`、`.data`、`.env.local`、`.git` 等，避免宿主路径/环境文件混入构建上下文。

**端口与数据隔离（全部只绑 `127.0.0.1`）**：

| 组件 | Docker 容器内地址 | 宿主映射端口 | 本地原 4 服务端口（不变） |
|---|---|---|---|
| Web（前台 + `/admin/`） | `web:3000` | `http://localhost:3100` | 3000 |
| PostgreSQL 16 | `postgres:5432` | `127.0.0.1:55432`（用户/库 `uisum`，密码 `uisum_docker_pw`） | 5432（PGlite） |
| Redis 7 | `redis:6379` | `127.0.0.1:56379` | 6379 |

- **环境变量零污染**：所有 Docker 环境变量直接写在 `compose.app.yaml` 的 `environment:` 中，**绝不新建根目录 `.env`**（`src/lib/env.ts` 会读取根 `.env` 导致本地脚本串连 Docker 库）。开发 Token 沿用 `replace-with-admin-token` / `replace-with-csrf-token`；`PUBLIC_BASE_URL=http://localhost:3100`（签名下载 URL 与 canonical 一致）。
- **存储隔离**：Web 与 Worker 共享挂载宿主 `./.data/docker-storage` → 容器 `/data/storage`（`STORAGE_LOCAL_DIR=/data/storage`），与本地开发的 `./.data/storage` 完全分离。
- **DDL 自动初始化**：`postgres` 服务将 `db/schema.sql` 与 `db/seed-categories.sql` 挂到 `/docker-entrypoint-initdb.d/`（仅全新空卷首次启动时由官方入口 `psql -v ON_ERROR_STOP=1` 执行）。`db/schema.sql` 为 `CREATE TABLE` 无 `IF NOT EXISTS`，禁止对已有数据的卷重跑；持久化数据在命名卷 `uisum-docker_pg_data`、`uisum-docker_redis_data`。

**常用运维命令**：
```bash
docker compose -f compose.app.yaml up -d --build   # 构建并启动/更新全栈
docker compose -f compose.app.yaml ps              # 查看四容器状态（postgres/redis/web 均 healthy）
docker compose -f compose.app.yaml logs -f worker  # 跟踪 Worker 日志
docker compose -f compose.app.yaml down            # 停止并移除容器（保留 pg/redis 命名卷与存储目录）
# 彻底清空 Docker 数据库重来（危险，仅针对 Docker 栈，不影响本地 .data/pgdata）：
# docker compose -f compose.app.yaml down -v && rm -rf .data/docker-storage
```

**把本地货架完整迁入 Docker（已执行，导入 122 个资源）**：
```bash
# 1. 从当前环境（.env.local 指向的本地库）导出全量快照（15 张表，保留原始 ID/slug）
pnpm exec tsx src/scripts/export-db-snapshot.ts --out /tmp/uisum-db-snapshot.json

# 2. 首次启动 postgres/redis 后，把本地存储对象复制到 Docker 独立存储目录
mkdir -p .data/docker-storage && cp -R .data/storage/. .data/docker-storage/

# 3. 通过宿主映射端口 55432 导入 Docker PG（幂等：assets 非空则跳过；自动清空 initdb 默认分类种子、按外键顺序分批 createMany、重置全部 11 个自增序列）
DATABASE_URL="postgresql://uisum:uisum_docker_pw@127.0.0.1:55432/uisum?schema=public" \
  pnpm exec tsx src/scripts/import-db-snapshot.ts --file /tmp/uisum-db-snapshot.json
```
- 快照工具链：`src/scripts/db-snapshot-tables.ts`（纯常量顺序表，无副作用，**严禁从带顶层执行 `main()` 的脚本模块交叉 import 常量**）；`import-db-snapshot.ts` 基于 Prisma 运行时 `_runtimeDataModel` 字段类型还原 `BigInt`（`$bigint` 标记）与 `DateTime`，空表跳过（Prisma `createMany({ data: [] })` 会触发引擎空响应异常）。

**对 Docker 全栈跑完整 P0 集成验证（已实测 285 项断言全过）**：
```bash
env DATABASE_URL="postgresql://uisum:uisum_docker_pw@127.0.0.1:55432/uisum?schema=public" \
    REDIS_URL="redis://127.0.0.1:56379" \
    PUBLIC_BASE_URL="http://localhost:3100" \
    VERIFY_BASE_URL="http://localhost:3100" \
    STORAGE_LOCAL_DIR="$PWD/.data/docker-storage" \
    pnpm verify:p0
```

**colima 环境排障备忘（本次实测踩坑已修复）**：
1. 若拉镜像报 `proxyconnect tcp: dial tcp 192.168.5.2:xxxx: connect: connection refused`：colima VM 的 `/etc/docker/daemon.json` 内 `proxies` 残留了过期宿主代理端口，删除 `proxies` 键并 `systemctl restart docker` 即可（本机保留 `registry-mirrors: ["https://docker.m.daocloud.io"]` 直连可用，约 36s 拉完三个基础镜像）。
2. 若 colima VM 内所有域名请求 0ms 失败：检查 `/etc/resolv.conf` 是否是指向 `../run/systemd/resolve/stub-resolv.conf` 的悬空软链接（colima 精简镜像未装 `systemd-resolved`）。修复：`rm -f /etc/resolv.conf` 后写普通文件 `nameserver 192.168.5.2`（Lima 宿主 DNS 转发器）与 `nameserver 223.5.5.5`。

## 4. 数据模型与检索

### 4.1 15 张表概览（详细字段与约束以 `db/schema.sql` 为唯一事实源）

| 表 | 职责与关键约束 |
|---|---|
| `assets` | 主表：`slug` 唯一、`kind('3d'/'2d')`、`status`、`preview_status`、`preview_fail_reason`、`credit_price INT DEFAULT 0`、`version BIGINT`、`tags TEXT[]`、`meta JSONB`、`source_statement`/`license_statement`/`source_url`、`search_dirty` |
| `asset_blobs` | **物理对象层**：`sha256` 全局唯一、哈希寻址 `storage_key`、`bucket_kind('private'/'public')`、`byte_size`、`scan_status` |
| `asset_files` | **逻辑挂载层**：`asset_id` + `variant_name` + `blob` 外键引用 `asset_blobs`（允许多资源复用同一文件哈希而不冲突） |
| `asset_previews` | 预览回写：`sheets JSONB`（4 张图 URL/尺寸/字节/sha256）、`pdf_key`、`glb_key`（V1.1 预留）、`status`、`fail_reason` |
| `asset_reviews` | 审核留痕：`decision`（DDL CHECK 为 `'submit'/'publish'/'reject'/'unpublish'`：Worker 校验通过写 `submit`，人工发布或已上架 PATCH 重发写 `publish`，退回/下架分别写 `reject`/`unpublish`）、`reason`、`reviewer`、`created_at` |
| `categories` / `asset_categories` | 分类树（`slug` 如 `mechanical/flanges`，`parent_id`、`depth` 1–2、`sort_order`、`is_visible BOOLEAN NOT NULL DEFAULT TRUE` 前台导航展示开关）与多对多挂载（0–3 个分类，Worker 校验后以 meta.json 为准）；初始 9 个分类由 `db/seed-categories.sql` 幂等固化（`ON CONFLICT DO NOTHING`，重启不覆盖后台修改） |
| `takedown_requests` | 侵权投诉工单：`asset_id`（可空 FK `ON DELETE SET NULL`）、`asset_slug` 快照、`target_url`、`complainant_name/email`、`reason_code('copyright'/'trademark'/'patent'/'privacy'/'other')`、`description`(20–2000 字)、`evidence_url`、`status('pending'/'actioned'/'rejected')`、`admin_note`、`handled_by`、`created_at`/`resolved_at` |
| `url_redirects` | 301 映射表（`from_path` 禁通配、`http_status=301`），路由变更先登记再改代码 |
| `asset_publish_outbox` | 事务性 Outbox（原名 `asset_search_outbox` 已弃用）：`UNIQUE(asset_id, version)`、`event_type`、`status('pending'/'processing'/'processed'/'failed')`、`retry_count`、`last_error` |
| `download_grants` | 下载凭证：`token` 唯一、`expires_at`、`consumed_at`、幂等键唯一 |
| `download_logs` | 下载日志：`status('issued'/'consumed'/'denied')`、`denial_reason`、`bytes_out`、`ip_hash`（带盐单向哈希） |
| `subject_aliases` | P2 匿名→注册用户身份合并映射 |
| `credit_ledger` / `credit_balance` | P2 积分流水（应用层只 INSERT，`idempotency_key` 唯一）与余额快照（P0 只建表不写） |

**Prisma 使用纪律**：禁用 `prisma db push` 覆盖 DDL；DDL 中枚举采用 `TEXT + CHECK`，因此 Prisma 字段映射为 `String`（避免 Prisma 生成不存在的 `public.XXX` PG ENUM 类型报 `42704`）。代码内统一从 `src/lib/kinds.ts` 取常量。API 序列化统一走 `apiOk`（内部 `toJsonSafe` 把 BigInt 转 Number，防 500）。

### 4.2 PostgreSQL 中英混排检索边界

已建索引：`title`/`summary` 的 `gin_trgm_ops` GIN、`to_tsvector('simple', ...)` GIN、`tags` GIN（顶部显式 `CREATE EXTENSION IF NOT EXISTS pg_trgm`）。

- `pg_trgm`：中文 **≥3 字**子串与型号（如「六角法兰」「DN65」）走 GIN；2 字中文词（如「法兰」）构不出 3-gram，`ILIKE` 退化为顺序扫描（验证期几千条仍毫秒级，不装 zhparser）。
- `to_tsvector('simple', ...)`：把中英混排里的英文/型号（`STEP`、`PL-RF`）拆成独立 token，**不对中文分词**。SQL 中 `'simple'` 必须写成内联常量（Prisma `$queryRaw` 绑定参数会被推断为 `text` 导致 `to_tsvector(text, text) 42883` 错误）。
- **公网搜索实现（`src/lib/search.ts` + `GET /api/search/`）**：仅查 `status='published'`；**多关键词 AND（v1.14 起）**：纯函数 `src/lib/search-tokens.ts` 的 `tokenizeSearchQuery` 按半/全角空白、中英文逗号、分号、顿号切词（保留 `HG/T`、`PL-RF` 内部符号；去重、单词截断 40 字、最多 8 词），**每个词都必须**在 `title`/`summary`/`slug`/`tags` 任一字段 ILIKE 子串命中（`%`、`_`、`\` 经 `escapeLikePattern` 转义并配 `ESCAPE '\'`，全部参数化绑定防注入），词序无关且不同词可分布在不同字段（旧版整串单次 ILIKE 导致 `DN65 法兰` 为 0）；排序权重为逐词 `title` ILIKE 100 + `slug` 40 + `summary` 20 + tags 精确 60 累加 + `similarity(title,q)*50` + simple tsvector 命中（30）；接口支持 `q`（≤100 字）、`format`（`^[a-z0-9]{1,12}$`，小写归一）与 `take`（默认 24，夹取 1–60；v1.16 修复此前硬编码 `take=24` 忽略参数且 `total=items.length` 截断的问题，现经 `queryPublicAssets` 返回真实总命中数 `total`）。
- **前台浏览/分页内部查询（`queryPublicAssets`）**：在 `searchPublishedAssets` 之上统一支持 `q`、`format`、`categorySlug`（`c.slug = X OR c.slug LIKE 'X/%'` 子树聚合）、`sort`（`relevance/newest/title`）与 `take/skip` 分页，通过窗口函数 `COUNT(*) OVER()` 一次返回真实 `total`（越界空页补一次精确 count），并批量补全每个资源的 `formats` 列表与 `downloads`（`downloadLog.groupBy` 累计次数，无 N+1）供卡片徽标与下载指标展示；公开 API 经 `searchPublishedAssets` 剥离这两个内部字段、契约不变。首页 `/`、分类页 `/categories/`、格式页 `/formats/` 共用此函数；首页 `?page=N` 属于筛选参数，`noindex, follow` 且 canonical 回 `/`。

### 4.3 P2 积分扣减事务骨架（预留）

```sql
BEGIN;
INSERT INTO credit_ledger(subject_id, delta, reason, ref_id, idempotency_key)
VALUES ($1, -$price, 'download_spend', $asset_id, $key)
ON CONFLICT (idempotency_key) DO NOTHING RETURNING id;   -- 无返回 = 重复请求，直接取原凭证
UPDATE credit_balance SET balance = balance - $price, updated_at = now()
WHERE subject_id = $1 AND balance >= $price;              -- 余额不足回滚（402）
INSERT INTO download_grants(token, asset_id, subject_id, idempotency_key, expires_at)
VALUES ($token, $asset_id, $1, $key, now() + interval '10 minutes');
COMMIT;
```

---

## 5. 接口契约

### 5.1 通用约定

- `subject_id`：第一方 httpOnly Cookie，值 `anon:<uuid v4>`，`Path=/`、`SameSite=Lax`、`Max-Age=31536000`，`Secure` 按协议判断；作用域仅当前主机（禁 `.uisum.com`）。服务端只认 Cookie，绝不信任请求体/查询参数中的 `subject_id`。
- 错误格式：`{"error":{"code":"...","message":"...","request_id":"..."}}`；所有 `/api/` 与 `/go/` 响应默认 `Cache-Control: no-store` + `X-Robots-Tag: noindex, nofollow`。
- **尾斜杠**：`next.config.ts` 设 `trailingSlash: true`，页面 URL 与 canonical 统一带尾斜杠（无斜杠请求 308 到带斜杠）；Next 同样会把无尾斜杠 API 308 到带尾斜杠形式，因此站内链接、签名 URL、后台 fetch 统一使用带尾斜杠路径。**例外（带扩展名的路由）**：`sitemap.xml`、`sitemap-assets.xml`、`sitemap-categories.xml` 与 `robots.txt` 规范地址**不带尾斜杠**（Next 对 `.xml` 视为文件，带斜杠访问会 308 到不带斜杠）。

### 5.2 公网动态端点

1. **下载闸门** `GET /api/assets/:id/download/`
   - 参数：query `variant`（可选，取 `asset_files.variant_name`；省略时按 `sort_order` 取首个可用变体）、Cookie `subject_id`（middleware 自动种 Cookie；直接调 API 缺合法 Cookie 返回 400 `INVALID_PARAM`）、Header `Idempotency-Key`（可选，仅允许 `^[A-Za-z0-9._:-]{1,64}$` 否则 400；传入时复用同 `(subject_id, asset_id, idempotency_key)` 未过期凭证；**并发创建撞部分唯一索引 `P2002` 时捕获重查复用同一 token 不抛 500**；并发删除导致外键 `P2003` 返回 409 `ASSET_NOT_PUBLISHED`）。
   - 顺序：Redis 限流（每 IP 60 次/小时、每 subject 50 次免费下载/天，超限 429 `RATE_LIMITED` 带 `Retry-After`；**Redis 不可用时 fail-closed 返回 503 `RATE_LIMIT_UNAVAILABLE`**）→ 资源存在性（不存在 404 `ASSET_NOT_FOUND`）→ `status='published'` 且预览就绪（否则 409 `ASSET_NOT_PUBLISHED`）→ 私有桶 `scan_status='clean'` 变体（否则 404 `VARIANT_NOT_FOUND`）→ `canDownload`（P0 恒放行，P2 按 `credit_price` 分流）→ 写 `download_grants` 凭证（10 分钟有效）并签发 10 分钟签名 URL → 同步单条写 `download_logs(status='issued')`。
   - 200 响应（JSON）：`asset_id, slug, download_url, expires_in(600), grant_token, filename, format, byte_size, sha256`。
   - **前端一键下载**：详情页用客户端组件 `src/components/download-button.tsx`（`<a>` 不直接链 API），点击后 fetch 本接口拿 `download_url` 再 `window.location.assign` 触发浏览器下载——签名 URL 不落首屏 HTML，用户也不会看到裸 JSON。本地私有桶 `/api/blobs/private/` 支持额外 query `filename`（仅允许 `^[A-Za-z0-9._-]{1,120}$` 白名单字符防 CRLF 注入），响应头 `Content-Disposition: attachment; filename="<slug>.<format>"`，下载文件名为语义化名称（如 `dn65-pn10-flange.stl`）而非哈希串。
   - 主要错误：400 `INVALID_PARAM`、404 `ASSET_NOT_FOUND`、404 `VARIANT_NOT_FOUND`、409 `ASSET_NOT_PUBLISHED`、429 `RATE_LIMITED`、402 `CREDIT_INSUFFICIENT`（P2）、500 `SIGNING_FAILED`（不回退公开直链）、503 `RATE_LIMIT_UNAVAILABLE`。
2. **联盟跳转** `GET /go/:id/`：只查 Redis KV（`go:channel:<id>` → `{target_url_template, partner_tag}`），不查业务库；返回 `302`（`Cache-Control: private, no-store`、`X-Robots-Tag: noindex, nofollow`）。加固：JSON 解析失败、目标非 `http/https`（拒绝 `javascript:` 等协议）返回 **502 `CHANNEL_CONFIG_INVALID`**；Redis 不可用返回 **503 `CHANNEL_UNAVAILABLE`**；未知 id 或 id 格式非法返回 404。**出站点击计数（P1 数据看板前置）**：302 返回前通过 Redis pipeline 原子执行 `INCR go:clicks:total:<id>` 与 `HINCRBY go:clicks:daily:<UTC-YYYY-MM-DD> <id> 1`（日 hash 设 35 天 TTL 自动过期，仅写 Redis 不落业务库）；计数异常仅记 `console.warn` 绝不阻塞跳转。
   - **展示位与配置分离**：详情页侧栏「相关工具与配件」展示哪些渠道由环境变量 `AFFILIATE_CHANNELS` 声明（格式 `id:标题:描述;id2:标题2:描述2`，`src/lib/affiliate.ts` 解析），链接写 `/go/<id>/` 并带 `rel="sponsored nofollow" target="_blank"`；真实目标 URL 模板与 `partner_tag` 只存 Redis KV。本地预置演示渠道：`AFFILIATE_CHANNELS` 含 `demo-hardware`，Redis 已写入 `go:channel:demo-hardware` → `https://example.com/hardware?ref={tag}`（若本地 Redis 以 `--save ""` 重启数据清空，可执行 `redis-cli SET go:channel:demo-hardware '{"target_url_template":"https://example.com/hardware?ref={tag}","partner_tag":"uisum-demo"}'` 恢复）。详情页「原始出处」链接用 `rel="nofollow noopener"`（非广告不标 sponsored）。
3. **身份只读** `GET /api/subject/`：返回当前 `subject_id` 等（用于排查）。
4. 文件服务（本地驱动）：`GET /api/blobs/private/?key=...&exp=...&sig=...`（验签 + 时效，无签名 403；可选 `filename` 参数见上）；公开预览 `GET /preview/...`（对应存储 key，响应可被浏览器与搜索引擎直接读取）。
5. **公开搜索** `GET /api/search/?q=<关键词>&format=<可选格式>&take=<1..60>`：无需登录，仅返回 `published` 资源摘要 `{q, format, total, items:[{slug,title,summary,kind,url,published_at}]}`（`url` 形如 `/assets/<slug>/`，`total` 为全部命中总数而非本页条数，`take` 默认 24、上限 60），下架立即不再出现。
6. **公开侵权投诉** `POST /api/takedown/`（无需登录）：body `{target_url, complainant_name(2–80), complainant_email, reason_code, description(20–2000), evidence_url?(http/https), website?}`。防刷：蜜罐字段 `website` 非空时静默返回 `{received:true, ticket_id:0}` 不入库；Redis 限流**每 IP 每小时 5 次**（第 6 次 429 `RATE_LIMITED` 带 `Retry-After`，Redis 故障 503 `RATE_LIMIT_UNAVAILABLE`）。服务端从 `target_url`（完整 URL、`/assets/<slug>/` 或纯 slug）提取 slug 关联库内 `asset_id`，对外统一只回执 `{received:true, ticket_id}` 不泄露内部状态。
7. **页面级 301 迁移映射（`url_redirects`）**：与 `/go/:id/`（联盟推广 302、走 Redis KV）严格分工——`url_redirects` 只登记**站内旧 URL 迁移 301**（slug 变更、子域路径迁移）。`POST /api/admin/redirects/` 自动规范化页面路径尾斜杠（除 `/` 与带扩展名路径），禁止 `/api/`、`..`、通配、查询参数与自循环（`from===to` 返回 400/409），支持 `GET` 查询最近 200 条。**消费位置**：Edge middleware 不直连 PostgreSQL（避免 Prisma TCP 进 Edge runtime）；精确路由未命中的非 `/api/`、`/_next/` 请求落入 catch-all 路由 `src/app/[...slug]/route.ts`，查 `url_redirects` 命中即返回 **301**（`Location` 为目标路径，`Cache-Control: public, max-age=3600`），未命中返回简洁 HTML **404**（`noindex`）。生产上 CDN/Nginx 时也可导出本表配置到边缘。

### 5.3 Admin API（实际路径，全部需鉴权）

鉴权：IP 白名单（`127.0.0.1` 等）+ 请求头 `Authorization: Bearer <token>` 与 `X-CSRF-Token: <csrf>`（网页后台用会话 Cookie 由中间件自动注入）。未授权返回 401 `ADMIN_UNAUTHORIZED`，IP 非白名单 403 `ADMIN_FORBIDDEN`。

| 方法 | 路径（带尾斜杠） | 请求体 / 说明 |
|---|---|---|
| `POST` / `GET` / `DELETE` | `/api/admin/session/` | 会话登录（body `{token, csrf_token}`，校验后写 httpOnly Cookie）/ 查询会话 / 退出 |
| `POST` / `GET` | `/api/admin/assets/` | 创建 `{slug, title, summary?, kind('3d'/'2d'), category_slugs?(0–3，默认 [])，tags, source_statement, license_statement}` 返回 `asset_id`（分类仅预挂，Worker 校验时以 meta.json 同步覆盖）。写库前先预检：`category_slugs` 不存在返回 400 `CATEGORY_NOT_FOUND`（不产生孤儿草稿）；`slug` 已存在返回 **409 `SLUG_CONFLICT`**，中文消息说明占用资源与换包建议，`error.details.existing_asset = {asset_id, slug, title, status}`（并发撞库 `P2002` 同样转 409）。`GET` 支持 `status/q/limit` 及精确 `slug` 参数列表筛选，每项返回 `summary/tags/preview_fail_reason/thumb_url`（列表 44×44 缩略图，取 `preview.sheets[0]`）与 `last_outbox` |
| `POST` | `/api/admin/assets/:id/bundle/` | 整体上传 zip 字节（`Content-Type: application/zip`，≤50 MB，头两字节 `PK`）；仅 `draft`/`rejected`/`unpublished` 状态允许上传（其余 409），成功后状态置 `uploaded`、`preview_status=pending`、清空 `preview_fail_reason` |
| `POST` | `/api/admin/assets/:id/bundle/complete/` | 无 body；原子条件更新 `status='uploaded' → 'validating'` 抢占投递权（非 `uploaded` 返回 409 防并发双投）；投递 BullMQ `validate-bundle`（`jobId: validate:<assetId>:<timestamp>` 3 段格式，**同 version 重传不会被 BullMQ 完成态去重**）；若投递抛错则回滚状态为 `uploaded` 并返回 **503 `QUEUE_UNAVAILABLE`**（不会卡死在 `validating`）；响应 `{asset_id, status:'validating', job_id}` |
| `GET` | `/api/admin/assets/:id/` | 返回详情：`status`、`preview_status`、`preview_fail_reason`、`summary`、`tags`、`kind`、`source_statement`、`license_statement`、`published_at/created_at/updated_at`、文件清单（sha256/字节）、`preview`、`categories`、`reviews`（精简字段）、`outbox`（含 `processed_at/created_at`） |
| `PATCH` | `/api/admin/assets/:id/` | `{title?, summary?, tags?}`（至少一项）：未上架直接改字段（version 不变）；**已上架则同事务改字段 + 升 `version` + 写 `ASSET_UPDATED` outbox** |
| `POST` | `/api/admin/assets/:id/validate/` | Worker 回调写校验结果（内部使用） |
| `POST` | `/api/admin/assets/:id/review/` | `{decision:'publish'|'reject', reason?}`：`reviewed` 或 `unpublished`（下架后重新上架）且预览就绪可 publish（写 `ASSET_PUBLISHED`）；已 `published` 再次 publish 视为重发（写 `ASSET_UPDATED`，保留原 `published_at`）；**`rejected` 直接 publish 返回 409**（必须先重传 bundle 校验到 `reviewed`）。响应含 `version, outboxId, queued`（`queued=false` 表示 Redis 投递失败但事件已入库待补偿） |
| `POST` | `/api/admin/assets/:id/unpublish/` | `{reason?}`：`status=unpublished`、`version+1`，同事务写 `ASSET_UNPUBLISHED` outbox（仅 `published` 可调用） |
| `GET` | `/api/admin/takedowns/` | 参数 `status=all/pending/actioned/rejected`（默认 `all`，最多 200 条），返回 `{items:[...含 asset_id/asset_title/asset_status...], counts:{pending,actioned,rejected,total}}` |
| `POST` | `/api/admin/takedowns/:id/` | `{action:'takedown'\|'reject', note?}`：`takedown` 若关联资源为 `published` 则同事务下架 + 写 `ASSET_UNPUBLISHED` outbox 与审核记录，`unpublished=true`；`reject` 仅改工单为 `rejected`。响应 `{id, status, unpublished, queued}` |
| `POST` / `GET` | `/api/admin/redirects/` | `POST {from_path, to_path, note?}` 登记页面级 301（自动规范化尾斜杠、防自循环，冲突 409 `REDIRECT_CONFLICT`）；`GET` 返回 `{items:[{id,from_path,to_path,http_status,note}]}` |
| `GET` / `POST` | `/api/admin/categories/` | `GET` 返回完整字段与后端真实计数（`id, slug, name, depth, parent_id, sort_order, is_visible, asset_count, published_count, subtree_asset_count, subtree_published_count`）；`POST {name, slug, parent_id?, is_visible?}` 新建一级/二级分类（`slug` 仅末段 kebab-case，201 返回 `created_id/created_slug/items`；父级非一级 400、保留字 `page` 400、重复 409） |
| `PATCH` / `DELETE` | `/api/admin/categories/:id/` | `PATCH {name?, is_visible?, move?: 'up'\|'down'}`（携带 `slug`/`parent_id`/`depth`/`sort_order` 返回 400 `CATEGORY_SLUG_LOCKED`；move 事务内交换同级顺序）；`DELETE` 仅允许无子分类且零挂载分类，否则 409 `CATEGORY_NOT_EMPTY` 并附具体原因 |
| `GET` | `/api/admin/stats/` | 运营数据看板汇总（`authorizeAdmin` 鉴权，未授权 401）：`assets_by_status`、`outbox`（pending/processing/failed/processed 计数）、`takedowns_pending`、`downloads`（total/last_7d/last_30d/unique_subjects_30d/bytes_total，源自 `download_logs`）、`affiliate`（total_clicks/clicks_14d/redis_available）、`daily`（近 14 天连续 UTC 日期序列 `{date,downloads,clicks}` 补零）、`top_assets`（Top 10 资源下载次数与独立主体数）、`format_breakdown`（按 `blob_sha256` 关联 `asset_files` 去重统计格式）、`affiliate_channels`（Redis `go:clicks:*` 聚合各渠道总点击与近 14 天点击） |

**审核状态机**（与代码实现严格对齐）：

```
draft ──POST bundle──► uploaded ──complete(原子抢占)──► validating ──Worker 通过──► reviewed
 ▲                       ▲      │投递失败回滚(503)         │                            │
 │                       └──────┘                        │Worker 1-8步失败              │ review: publish
 │                                                                                    │ (ASSET_PUBLISHED)
 │                      ┌───────────────────────重传 bundle(置 uploaded 重走校验)──────┤                             ▼
 │                      │                                ▼                          │                        published
 │                      └──────────── rejected ◄─────────┘                            │                             │
 │                                                                                    │                             │ unpublish
 │   （rejected 直接 publish 返回 409）                                                 │                             ▼
 │                                                                                    │                        unpublished
 └──────────（unpublished 也可重传 bundle 到 uploaded，或直接 publish 重新上架）─────────┘◄──────────────────────────┘
                                                                                        （unpublished --publish(ASSET_PUBLISHED)--► published）
 published 日常维护：PATCH 改 title/summary/tags 或再次 publish(重同步) → version+1 + ASSET_UPDATED → published（不离开 published 态）
```

- Worker 校验通过写库时（同一事务）：覆盖 `title/summary/kind/meta/source_statement/license_statement/source_url/tags/preview_status='ready'`、upsert `asset_previews`、**按 `meta.classification.categories` 全量重置 `asset_categories` 挂载**、重建 `asset_files`（先 `deleteMany` 再按变体创建）、写 `asset_reviews(decision='submit', reviewer='worker')`。

---

## 6. Outbox、缓存失效与集成验证

1. **事件格式**（表 `asset_publish_outbox`，`payload JSONB`）：
   - `event_type`：`ASSET_PUBLISHED` / `ASSET_UPDATED` / `ASSET_UNPUBLISHED`；状态：`pending/processing/processed/failed`。
   - `payload`：`{slug, category_slugs, formats, published_at}`（最小必要路径计算字段）。
2. **投递与幂等**（`src/lib/outbox.ts` `commitAssetEvent`）：
   - 发布/重发事务内 `UPDATE assets SET version = version + 1 ...`（SQL 原子自增返回新版本，避免并发读旧值撞唯一键）+ outbox 按 `(asset_id, version)` **upsert（等价 `ON CONFLICT DO NOTHING`）** → `COMMIT` 后 `queue.add('sync-cache', {outboxId}, {jobId, attempts:3, backoff})`。
   - **Redis 瞬断保护**：事务提交后 `queue.add` 若抛错，`commitAssetEvent` 捕获并返回 `queued:false`（绝不回滚已提交业务事务、不让 API 报 500），outbox 留 `pending` 由补偿兜底。
   - **BullMQ 5 陷阱**：自定义 `jobId` 不能含冒号（或必须恰好 3 段），统一用 `sync:<assetId>:<version>`（3 段）与 `retry:<outboxId>:<timestamp>`（3 段）。
   - Worker 消费（`handleSyncCache`）：先查 `processed` 直接返回 `skipped_processed`（重放零 purge）；若存在**更高版本** `processed` 记录则直接标记收敛为 `skipped_superseded`（不重复 purge）；否则用条件更新 `status IN ('pending','failed') → 'processing'` **原子认领**（防补偿与 BullMQ 重试并发双跑，`claimed.count=0` 即跳过）；成功置 `processed` 记 `processed_at` 并清空 `last_error`，失败置 `failed`、`retry_count+1`、`last_error` 并向上抛出供 BullMQ 退避重试。
   - **补偿**（`compensatePendingOutbox`）：每 5 分钟 BullMQ Repeat Job 扫 `status IN ('pending','failed') AND retry_count < 5 AND created_at < now() - interval '2 minutes'`，用 `jobId: retry:${outbox.id}:${Date.now()}` 重新投递（绕开已完成任务去重）；`retry_count >= 5` 停止自动补偿。函数支持可选 `{ olderThanMs, assetId }` 参数供集成测试隔离扫描（默认行为不变）。
   - CDN purge 端点与 Token 在 `purgePaths` 内**动态读取 `process.env`**，改配置或测试切换端点无需重启 Worker。
3. **缓存失效进程边界**：独立 BullMQ Worker 进程**不可直接调用 `revalidatePath()`**。验证期本地以回源动态渲染生效（`next start` 下页面动态返回最新数据）；正式上 CDN 后让 **CDN 成为唯一页面缓存层**，Worker 负责更新 sitemap 快照（`.data/sitemaps/`，前台 sitemap 路由本身直读 PG 实时输出）并调 CDN purge（`POST {paths}`，Bearer Token），页面回源重生。将来若启用 Next.js 进程内 ISR 缓存，Worker 调受鉴权内部端点 `/api/internal/revalidate`。
4. **P0 集成验证（已脚本化并实测通过：`pnpm verify:p0` → `src/scripts/verify-p0.ts`）**：
   - 覆盖链路：真实上传 `.data/seed/dn65-pn10-flange.bundle.zip` → 在线 Worker 校验为 `reviewed` → 在线 Worker 消费首发/重发/下架/重新上架事件至 `processed`；进程内配合假 CDN HTTP 服务做确定性故障注入；测试结束 `finally` 删除临时资源级联记录、临时 zip/临时解压目录、临时 301 记录与临时 Redis go key，并关闭队列/ioredis/Prisma 连接保证干净退出（共享 `asset_blobs` 与原资源 ID 1/34 保留不动；`go:channel:demo-hardware` 作为本地演示数据保留）。
   - 验证 ①（幂等与补偿）：发布 → PATCH 改标题重发（version 恰好 +1、详情页立即更新）→ 重放已 `processed` 事件 3 次 0 次 purge → 模拟 Redis 投递失败返回 `queued:false` 留 `pending` → 补偿重投（3 段 `retry:` jobId）经真实 BullMQ 变 `processed` → purge 路径覆盖详情/格式/分类/sitemap → 模拟 CDN 500 置 `failed` 再恢复 → `retry_count=5` 停补偿 → 高版本已 `processed` 时旧事件 `skipped_superseded`。
   - 验证 ②（白名单与 sitemap）：`/formats/stl/` 200、index + self canonical、进 sitemap；有供给的白名单格式 `/formats/obj/` 200 且收录球阀、进 sitemap；0 供给的 `/formats/dxf/`、`/formats/step/` **404** 且不进 sitemap；非白名单 `/formats/fbx/` **404**；筛选参数 `noindex, follow` 且 canonical 回基础页；详情含 `BreadcrumbList` 不含 `3DModel`；下架后详情 404、sitemap/格式列表/搜索/下载同步失效。
   - 公网搜索附带断言：唯一编号精确命中 1 条、中文「法兰」命中、`dn65` 小写命中大写 `DN65`、首页 `/?q=` 带 `noindex, follow`。
   - **验证 ③（状态机与元数据一致性）**：草稿故意挂错分类被 Worker 按 meta.json 纠正为 `mechanical/flanges`；签名 URL 真实下载字节 SHA-256 一致且带 `Content-Disposition: attachment`；下架后可直接重新上架恢复 200；`rejected` 直接 publish 返回 409；`rejected` 重传坏包（缺 `turntable_4`）判 `MISSING_REQUIRED_PREVIEW`，随后**同 version 再次重传**拿到不同 `job_id` 不被 BullMQ 去重并成功回到 `reviewed`；meta 引用不存在分类判 `CATEGORY_NOT_FOUND`；修正 meta 重传后恢复上架 200。
   - **验证 ④（301 / `/go/` / robots / 分类分页）**：301 登记尾斜杠规范化、自循环 400、旧路径访问返回 **301** 与正确 `Location`、GET 列表可查；`/go/` 正常 302 替换 `{tag}` 与 no-store、`javascript:` 目标返回 502、未知渠道 404；详情页含 `/go/` 链接且 `rel="sponsored nofollow"`；robots.txt 禁抓 `/api/`、`/go/`、`/admin/` 但**允许抓 `/preview/`**；父级分类页聚合子级资源且进 sitemap、`/page/1/` **308** 回基础页、越界页码 404、分类筛选参数 `noindex` canonical 回基础页。
   - **验证 ⑤（安全头 / 合规四页 / 下载幂等并发 / 投诉下架闭环）**：全站带 `X-Content-Type-Options: nosniff`；首页页脚含四个合规页真实链接且无「待上线前补齐」占位文案；`/legal/license/`、`/legal/terms/`、`/legal/takedown/`、`/privacy/` 均 200 + self canonical + index 且收录进 `sitemap-static.xml`（`sitemap.xml` 索引含 `sitemap-static.xml`）；详情页含带预填 `?target=` 的投诉链接与 `data-ad-slot="detail-sidebar"` 广告占位；非法 `Idempotency-Key` 返回 400，**8 个并发（本地 PGlite `maxConnections=50`、Prisma `connection_limit=5`，测试用 `Promise.allSettled` 等全部请求落地再清理）同幂等键请求全部 200、返回同一 `grant_token` 且 DB 仅 1 条凭证**；未鉴权访问后台投诉接口被拒；说明不足 20 字 400；蜜罐命中不入库；正式提单关联 `asset_id` → 后台「下架并结案」使资源立即 `unpublished`、工单 `actioned`、下载闸门 409 → 随机独立测试 IP 连发 6 次投诉验证前 5 次受理、第 6 次 429。
   - **验证 ⑥（前台筛选浏览、相关资源、联盟 Redis 计数与数据看板）**：首页含分类导览与格式胶囊、`/?format=stl` noindex + canonical `/`、无结果关键词空态；分类页 `?format=stl` 与 `?format=dxf` 按 Prisma 真实 count 过滤且 `noindex` + canonical 回基础分类页；父级子分类导航与二级面包屑/同级胶囊齐全；`/formats/stl/` 卡片与格式互切、`?q=DN65` 检索命中；详情「相关资源」不含自身链接且仍无 `3DModel`；临时渠道 `verify-stats` 2 次 `/go/` 跳转后 Redis 总键与当日 hash 精确为 2；`/api/admin/stats/` 未鉴权 401、鉴权后 200 且 14 天序列/下载统计/探针渠道/格式分布完整（脚本结束时连同 `verify-ok` 的临时点击计数一并 `DEL`/`HDEL` 清理，只保留 `demo-hardware`）。
   - **最近实测**：2026-12-31 v1.21（R2-E 分类页规格参数 facet 筛选）本地实跑 **285 项断言全部通过**（干净退出，exit 0）；`pnpm typecheck`、`rm -rf .next && pnpm build` 与 `pnpm test`（**64 个单测**）通过。`verify:p0` 新增 8 项规格筛选断言（法兰 `?pn=PN16` 15 个且交叉计数保留 PN10/PN25 且 noindex、`?pn=PN16&size=DN50` 唯一命中、0 结果第 1 页 200 空态、筛选后超页 404、一级分类 PN25 分页链接保留参数与第 2 页 200、紧固件只显示尺寸行）。Playwright 实测 SPA 点击组合/取消/清除筛选/翻页保留 `pn`、移动端 390px 无横向溢出、0 JS 报错。此前 v1.20 为 277 项断言、60 单测（HG/T 20606 垫片 45 档），v1.19 为 270 项断言、57 单测（R2-C 轴承与弯头）。
   - **Docker 全栈实测（v1.22）**：基于 colima + Docker Compose（`compose.app.yaml`）独立拉起 `uisum-docker` 四容器（PostgreSQL 16 / Redis 7 / Web standalone / Worker tsx），导入本地快照 122 个已上架资源并重置序列后：① `docker compose ps` 中 postgres/redis/web 均 healthy；② 对上述 Docker 栈执行 `verify:p0` **285 项断言全部通过**（真实驱动容器 Worker 完成临时资源 #221 上传校验/分类拒绝复核/重传/发布/下架/换包与 Outbox 同步，测试结束自动清理，库内恢复 122 个 published，自增序列正确分配 #221 无撞键）；③ 预览图 `/preview/...webp` 200（5,346 B），管理后台 `/api/admin/session/` 登录返回 `{"authenticated":true}` 与 Cookie 管理列表 200（Docker 端口映射下 IP 白名单正常放行）；④ 带主体 Cookie 调 `/api/assets/76/download/` 返回签名 URL 并成功下载 338,760 B OBJ 文件；⑤ Playwright 实测 `http://localhost:3100/` 首页 Hero 122、法兰 `?pn=PN16` 规格筛选 15 个、球阀详情图片全载、管理页加载，**0 JS 错误**；⑥ 本地原 4 服务（3000/5432/6379/Worker）全程未中断。
   - **R2-F 实测（v1.23）**：GB/T 70.1 内六角螺钉 20 个（#232–251）与 GB/T 1356 直齿轮 12 个（#252–263）经 `catalog:build` 真实管道新建上架 **32/32 零失败**，全站 published **122→154**（STL 154 / OBJ 1）；`verify:p0` 累计 **291 项断言全部通过**（新增齿轮分类 12 件单页 + m-z facet、紧固件 28 件分 2 页、`?size=M12` 同时命中螺母与螺钉、M12×40 与 m3 z36 详情规格回归等 6 项）；Playwright 桌面 + 390px 移动端实测分类 facet 点击收敛唯一、详情规格表数值正确、预览图 10 张全加载、0 JS 错误。收口期间本机休眠导致本地四服务全部掉线，已按 `pnpm db:local` + `redis-server --daemonize` + `pnpm start` + `pnpm worker` 原样拉起且库内数据无损。
   - **R2-G 实测（v1.24）**：GB/T 2089-2009 YA 型压缩弹簧 27 个（#268–294，9 组 (d,D) × n=2.5/4.5/6.5）经 `catalog:build` 真实管道新建上架 **27/27 零失败**，全站 published **154→181**，`mechanical/springs` 由 0 充实至 27（分 2 页 24+3）；`verify:p0` 累计 **294 项断言全部通过**（新增弹簧分类 24+3 分页、d-D facet、YA 3×20×38 n=4.5 详情规格回归等 3 项）；Playwright 实测 facet 点击收敛 3 个、8×50×88 n=4.5 弹簧详情螺旋渲染正确、预览图 10 张全加载、移动端 390px 无溢出、**0 JS 错误**。
   - **R2-H 前置实测（v1.25）**：① 按用户要求**移除早期占位演示资源 #1 `hex-flange-bearing`**（DB 记录 Prisma 级联删除 + 私有桶 STL 与 4 张 turntable WebP 存储对象 + `.data/seed` 源包与 meta.json 一并清理，详情页确认 404；`verify:p0` 相应移除「无 specs 几何降级对照」断言，294→**293 项**）；② **GB/T 12221 结构长度数据核准**（多部件阀门前置，详见 §9.3 R2-H 与 `standard-catalog.ts` 阀门数据段注释）：确认现行版本为 GB/T 12221-2025（2005 版已于 2026-05-01 废止），表值以 2005 版原文四源交叉核准并落码（闸阀 62 档 + 截止阀 87 档数据模块 + `validateValveRow`，仅数据不入生成管线）；单测 73→**77 个**全过，`typecheck`、`rm -rf .next && pnpm build`、重启 Web 后 `verify:p0` **293 项全过**（首页 hero 181→180）。
   - **R2-H 第二步实测（v1.26）：2025 正式版口径重排**：① **原文获取**——openstd 因采标 ISO 5752:2021 涉版权不提供在线阅读；已获取 **GB/T 12221-202X 送审稿全文 PDF**（39 页有文字层，fmbz.com 直链，归档 `.data/standards/`）并用 pypdf 解析出表 1 基本系列全文、表 2 闸阀 PN、表 11 T/Y 截止阀 PN 全部数值；**正式版表号映射**由 bzchaxun 正式版目录页（角式截止阀=表 13/14、直通式止回阀=表 15/16 等可反推）+ ima.qq.com 正式版表 4 转载双重确认为**表 4=闸阀 PN、表 11=截止阀 PN**。② **关键差异定性**：ima 正式版表 4 的 PN25/40 系列 15 列 = 270/280/300/325（基本系列 15 真值），送审稿同列误填系列 26 值（290/310/350/400）——按正式版口径落码；2005 专属口径全部删除（闸阀 PN25/40 的系列 3 短系列与「4」档 140/152/…/502、截止阀 2005 短系列 108/117/…/698 与 152/178/…/711），新增 2025 口径（闸阀系列 14 中档 115/…/270、PN25/40 系列 26 加长 240/250/290/…/750；截止阀系列 14 短系列 DN10 起有值 115、PN25/40 系列 125 300/…/500，DN100 起）。③ **数据规模**：闸阀 **120 档**（PN10/16 各 40：s3 14 + s14 14 + s15 12；PN25/40 各 20：s15 10 + s26 10）+ 截止阀 **114 档**（PN10/16 各 30：s1 15 + s14 15；PN25/40 各 27：s1 15 + s14 6 + s125 6），PN10 与 PN16 同列同值一并收录，共 **234 档**；`valveSlug` 改带系列代号（`gate-valve-dn50-pn16-s3`），`valveSpecLabel` 标注系列中文语义。④ **运维事件**：verify:p0 连续 3 次 BUNDLE_INVALID 假阳性——根因为运行 11 小时、经历 macOS 休眠恢复的老 Worker 进程 `readLocalObject` 静默失败（新 tsx 进程同路径读取正常、上传文件确实落盘），**重启 Worker 即恢复**，非代码问题。⑤ 收口：单测 77 个全过（阀门 4 用例按 2025 口径重写：234 档 slug 唯一、PN10=PN16 同值、关键值抽查、20 组单调性、校验拒绝 10 负例）、`typecheck`、`rm -rf .next && pnpm build`、重启 Web 与 Worker 后 `verify:p0` **293 项全过**。
   - **2D 图纸预览契约 v2 实测（v1.27，Step 1 单 DWG/截图）**：① 契约重构（库内 0 个 2D 资源、无迁移负担）：`meta.previews.first_page` 废弃改为 **`previews.pages`**（1–12 张 `previews/page_N.webp`，每张宽 ≤800、≤150KB、WebP）+ 可选 `previews.pdf`；**删除「DWG 必附 PDF 源变体」规则**（下载变体只保留 DWG，PDF 只作公开预览件）；`config/meta.schema.json`、`meta-schema.ts`、`validate.ts` 同步。② 预览自动派生（新增 `src/lib/drawing-preview.ts`，devDependency `mupdf` wasm + 既有 `cwebp`，质量 82→30 阶梯下调至 ≤153,600 B）：`preprocess` 2D 分支从人工源生成 `previews/page_1.webp`——**PDF 优先**（`previews/drawing.pdf` 第 1 页并回填 `previews.pdf`），否则用截图 `previews/first_page.png|jpg|jpeg`（宽 <800 拒绝；源截图不进 bundle）；每次清掉旧 `first_page.*`/`page_*.webp` 重新生成；两种源都没有直接报错。③ 夹具实测（`套管换热器.dwg` + 送审稿 PDF）：PDF 路径 → `page_1.webp` 800×1132 / 34,842 B / q82，bundle 校验 `ok=true`、`pdfKey=previews/drawing.pdf`；截图路径（1200 宽 PNG）→ 32,944 B，`ok=true`、`pdfKey=null`；两者 `entries` 均仅 `source:dwg:private` + 预览 public。④ 展示：`PreviewGallery`/`AssetCard` 2D 改 `object-contain`（按图纸宽高比、不裁切），无 PDF 时按钮自然隐藏。⑤ 收口：单测 **85 个**全过（新增 `drawing-preview` 3 个 + `validate-2d` 5 个）、`typecheck`、`rm -rf .next && pnpm build`、重启 Web 与 Worker 后 `verify:p0` **293 项全过**（首页 hero=180）；Worker 运行不加载 mupdf，Docker 镜像无需重建。**下一步（Step 2）**：ZIP 多 DWG（zip 源格式白名单 + 多页 `pages` + 解包配对校验）。
   - **R2-I Step 2 实测（v1.28）：ZIP 多 DWG 与多页图纸预览**：① 依据 `~/Downloads/图纸` 真实夹具修正设想——zip 入源格式白名单（`magic PK\x03\x04`、`application/zip`、单一下载变体 `sources/<slug>.zip`，人工任意命名的 zip 由 preprocess 自动改名为 `<slug>.zip` 并回写 `meta.formats`）；② 新增 `src/lib/drawing-archive.ts`（`inspectDrawingZip`，yauzl 两遍扫描）：只收 DWG（逐一解压校验 AC10xx 版本头），随附说明/广告/图片/系统元数据（txt/url/图片/office、`__MACOSX/._*`、`.DS_Store` 等）忽略并告警；嵌套压缩包、其他 CAD/模型文件、路径穿越、符号链接一律报错；GBK 文件名按 GBK 严格解码；③ 预览改为「以人工预览源页数为准」：`previews/drawing.pdf` 多页 → 逐页 `page_1..N.webp`（`renderPdfPagesToPreviews`），或 `previews/shot_N.png/.jpg` 连续编号多张截图（单页仍可用 `first_page.png/.jpg`），页数上限 12→**40**（schema `maxItems` + `DRAWING_PREVIEW.maxPages`）；截图源一律排除出 bundle；④ 夹具实测：真实废水 zip（1 DWG + 2 个广告文件）经 `pnpm preprocess`：改名→清点（1 DWG、忽略 2 文件）→派生 `page_1.webp` 800×555 / 42,604B → 真实 `validateBundle` `ok=true`、`source:zip:application/zip:private` + 预览 public；3 张 1200 宽 PNG 截图夹具 → 3 页 webp、截图未进 bundle；RAR 改名 zip 报「须为标准 ZIP」；⑤ 端到端：临时资源走 Admin 上传→Worker 9 步校验 reviewed→发布→详情页 200（`aspect-ratio:800 / 555` + `object-contain` + 「打开 PDF 图纸」按钮，webp 与 pdf 均 200）→下载接口返回 `filename=<slug>.zip`、落盘 `PK` 头，测试后已清理（库内 published 仍 180）；⑥ 顺手修复 `vitest.config.ts` 单测超时 30s（mupdf 渲染并行后法兰网格自检曾触 5s 假超时），全量 **96 单测**通过；`typecheck`、`rm -rf .next && pnpm build`、重启 Web 与 Worker 后 `verify:p0` **293 项全过**；清理 v1.26 失败运行遗留的 rejected 临时资源 #308。
   - **HQ 转台渲染合入与白底图位开关实测（v1.29）**：① 依据淘宝/天猫主图现行口径（1:1、最小 800×800、推荐 1200×1200、单张 ≤3MB、主体占 75%–85%；白底图位要求背景纯白 RGB255、无文字水印、主体占 65%–80%），将 `.data/scripts/stl2turntable-hq.ts` 样张实现正式合入 `src/lib/cad-kit.ts`：`renderTurntable(outDir, info, options?)` 兼容旧 2 参数调用并默认 1200×1200 / 2× SSAA / fill 0.82 / steel 主题；新增导出 `renderTurntableFromTriangles` 与外部 STL 脚本共用单一事实源。② 取景改为逐视角实际投影包围盒自适应居中缩放，解决原 `250/span` 在斜视角下模型显小、留白过多；折边描线阈值随输出像素尺度自适应；`TurntableOptions` 参数范围与主题合法性显式校验。③ 白底主题开关：`theme:"white"` 或 `whiteBackground:true`（可覆盖 slate/warm 等任意主题背景）强制背景 RGB(255,255,255)，未指定 fill 时自动取 0.74。④ 夹具实测：76 万三角面打磨机 STL 在 1200×1200 2× 下 steel 四视角 7.3 s（24–50 KB/张）、white 6.5 s（22–45 KB/张）、slate+whiteBackground 6.0 s（21–42 KB/张），目视无锯齿、不裁切；白底样张归档 `.data/scripts/samples/打磨机-1200-white-74.webp`。⑤ 收口：`tests/cad-kit.test.ts` 新增 3 用例（旧签名兼容 1200×1200 与占比、white/whiteBackground 纯白与 0.74 占比像素级断言、非法参数拒绝；用 `dwebp` P6 PPM 解析校验），全量 **99 单测**通过；`typecheck`、`rm -rf .next && pnpm build`、重启 Web 后 `verify:p0` **293 项全过**；首页/弹簧详情/预览 WebP HTTP 实测 200 且 RIFF/WEBP 头正确（本轮只改构建期内核，Web bundle 未引用，本机无 Playwright 故以 HTTP 实测替代）。库内既有 180 件仍为原 400×400 预览图未重刷；Token 未改。
   - **管理端 2D 类型选项文案对齐（v1.30）**：用户确认测试阶段收口并询问管理端上传流程，发现上传表单「类型」下拉的 2D 说明仍是 v1.27 前的旧口径「PDF + 低分辨率首屏图必要」，与现行 2D 契约 v2（下载仅 DWG/ZIP、预览页 `pages` 必填、PDF 可选）冲突；已改为「2D 图纸（DWG/ZIP 下载 + 预览页必要，PDF 可选）」，避免按旧口径准备素材。收口：`typecheck`、全量 **99 单测**、`rm -rf .next && pnpm build`、重启 Web、首页与 `/admin/` HTTP 200、`verify:p0` **293 项全过**；Token 未改，PG/Redis/Web/Worker 四服务在线。
   - **3D 多零件装配体 ZIP 打包与源包清点统一（v1.31）**：① 用户拍板「多个 DWG 打包、多个 sldprt/sldasm 均打包」，放开 `preprocess.ts` 原「ZIP 仅 2d」限制；2D 归一 `<slug>.zip`、3D 归一 `<slug>-solidworks.zip`（可与 STEP 等共存），至多一个 zip、`sources/` 下载变体 ≤20（`meta.schema.json` `formats.maxItems: 20`，防平铺出几十个下载按钮）。② `src/lib/drawing-archive.ts` 抽出通用 `verifyEntryContents`，新增 `inspectModelZip`：接受 `sldasm/sldprt`（OLE2 复合文档头 `D0CF11E0A1B11AE1`）、`step/stp/stl/obj/3mf/iges/igs`，**保留相对目录结构**以维持 SolidWorks 装配引用；含 `.sldasm` 但无 `.sldprt` 报错提示 Pack and Go；嵌套包/不支持文件/路径穿越/符号链接报错；随附说明/PDF/系统元数据忽略告警。③ `src/lib/magic.ts` 为独立 `.sldprt/.sldasm` 源变体补 OLE2 magic 校验（此前仅非空）。④ 真实夹具实证：`284.迷你圆锯机.rar`（100 sldprt + 17 sldasm + 2 stp + 1 png，53 MB STP 超 50 MB 上限被排除）打成 28 MB ZIP，`pnpm preprocess` 通过清点（118 模型、忽略 1 图）、改名与 AJV，`validateBundle` `ok=true`（1 个 `source:zip` + 4 张 turntable）。⑤ 收口：新增 `inspectModelZip` 5 用例与 OLE2 magic 断言，全量 **104 单测**通过；`typecheck`、`rm -rf .next && pnpm build`、重启 Web 与 Worker 后 `verify:p0` **293 项全过**；Token 未改。
   - **双渲染路线决策与工作室 PBR 实证（v1.32，仅脚本与文档，仓库代码未改）**：用户给出红蝶阀 KeyShot 风格参照图，要求程序达到同等效果。定位根因：现行 `STEP → STL → cad-kit.ts` 链路在 STL 阶段丢失 AP214 分件 RGB/材质/装配层级，且软件光栅为单色漫反射，无镜面/清漆/环境反射/接触阴影/AO，非调参可达。据此拍板**双路线并存**：① **快速路线**（现有 `cad-kit.ts` HQ 1200×1200 / 2× SSAA / fill 0.82，含 `theme:"white"` / `whiteBackground:true` 白底图位开关），用于参数化标准件批量出图与无颜色 STL 兜底；② **工作室 PBR 路线**（保留 STEP 颜色 → 多材质 PBR + 柔光箱 + 渐变背景 + 接触阴影），用于有 STEP AP214 外观的真实 CAD 模型精品图。已跑通两段式实证脚本（均 gitignored）：`.data/scripts/step2gltf.py`（OCCT 8.0 `STEPCAFControl_Reader` 开 ColorMode/NameMode + `BRepMesh_IncrementalMesh` + `RWGltf_CafWriter` 输出保留 `baseColorFactor` 与装配层级的 glTF）→ `.data/scripts/blender-studio-render.py`（Blender 4.5.18 LTS headless Cycles CPU，按 RGB 启发式分漆面/橡胶/金属/镀铬 PBR，4 柔光箱 + 无缝弧形背景渐变 + 接触阴影 + 逐对象投影包围盒 0.80 自适应取景，1200×1200 / 32 samples OIDN，PNG 经 `cwebp` 转 WebP 直接适配 `previews/` 契约）。实测圆锯机 30 MB STEP → 45 材质/377 网格 glTF（约 2 min），Blender 单张 65–75 s / 峰值 540 MB；取景按真实顶点投影居中（修正 `up = d × right` 与父级 Empty 变换偏移，主体包围盒中心 0.500/0.499、宽度占比 0.799）；样张 `.data/scripts/samples/圆锯机-1200-工作室渲染.webp`。路线切换开关、材质映射表与白底图位参数后续纳入管理后台**系统设置页**讨论；本轮未改仓库代码，`origin/main = 451f35b`，Token 未改，四服务在线。
   - **管理后台系统设置页与配置下发链路（v1.33）**：① 用户拍板按四步落码。定位根本约束：P0 服务端零渲染（Web/Worker 无 Blender/OCCT），设置页是「本地渲染管线的集中配置源」而非服务端运行时开关，故采用 `管理端 DB → GET /api/admin/settings/export/ → pnpm settings:sync → config/render.settings.json → preprocess / render:turntable` 的下发链路；生效优先级 `CLI > meta.json.render > 本地快照 > 代码默认`。② 数据层：幂等迁移 `db/migrations/20270102_admin_settings.sql`（`admin_settings` 按 `route/fast/studio/drawing/tools` 五组 JSONB + `admin_settings_history` 全量快照），Prisma 补映射仍禁 `db push`；`src/lib/render-settings.ts` 持纯 zod 严格契约与默认/只读常量，`src/lib/admin-settings.ts` 管 DB 读写与回滚；`GET/PUT /api/admin/settings` 与 `GET .../export` 复用 IP 白名单 + 双令牌 + CSRF，写入拒绝未知键/越界值。③ 设置项：默认路线 `auto|fast|studio`、快速 HQ（1200/2×/0.82/steel，白底开关与 0.74）、工作室 PBR（1200/32 samples/1+3 混合视角/渐变或白底/材质映射表）、2D 派生（800px/150KB/40 页/质量阶梯，只允许在契约上限内收紧）、本机工具路径；只读契约区展示 50MB/150MB/200 条目/20 变体/40 页/格式白名单且禁止编辑。`resolveDrawingPreviewOptions` 将所有越界值夹回契约上限，保证产物永远通过 Worker 校验。④ UI：侧栏新增第 7 个 tab「系统设置」（`src/app/admin/settings-panel.tsx`），分组表单、材质映射表可编辑行、保存/恢复默认/导出 JSON/历史回滚、版本与同步命令展示。⑤ 实测：无令牌 401、未知键 400、自定义保存（1500px/3×/600px/8 页）与 export sha256 一致；`pnpm settings:sync` v1 → 2D 夹具派生 600 宽 WebP 且 `validateBundle ok=true`；`pnpm render:turntable` 在 76 万面 STL 上产出 4 张 1500×1500 WebP；恢复默认与回滚 v1 后同步回 v0 默认快照（测试数据已清理）。全量 **114 单测**、`typecheck`、`rm -rf .next && pnpm build`、重启 Web、`verify:p0` **293 项全过**；Token 未改，四服务在线。

---

## 7. 域名、URL 与 SEO 契约（P0 冻结）

- **域名策略**：正式生产建议独立 `.com`，规范主机 `www.<domain>`、apex 301 → www，仅加无 Cookie 的 `cdn.<domain>`（不拆 `api.` 子域），起步不做多语言/hreflang；CDN 与 Nginx **二选一**承担规范化 301、robots、sitemap，不重复配置。**验证期例外**：用 `uisum.com` 语义子域（如 `cad.uisum.com`）独立验证，不改主域 WordPress 站，规范主机即该子域本身，Cookie 禁设 `.uisum.com`；若验证期产生收录，迁出时用 `url_redirects` 逐条 301 承接。
- **URL 契约**：

| 用途 | 形式 | 索引策略 |
|---|---|---|
| 资源详情 | `/assets/<slug>/` | index，self canonical（建议 slug = 语义短语 + 短 ID，分类不进 URL） |
| 分类归档 | `/categories/<slug>/`，最多两层 `/categories/<parent>/<child>/`（`slug` 对应 `categories.slug` 全路径，如 `/categories/mechanical/flanges/`）；父级页聚合自身与子分类资源；页面含面包屑、子分类导航胶囊（父级）或「父分类全部 + 同级切换」胶囊（子级）、格式筛选胶囊与本分类内 `?q=` 搜索框 | 有筛选参数（`?format=`、`?q=` 等）时 noindex 且 canonical 回基础分类页（**查询实际按 `format`/`q`/`pn`/`size` 过滤结果**，非只改 meta），无筛选时 index、self canonical |
| 分页 | `/categories/<slug>/page/2/`（每页 24 条；`/page/1/` 308 回基础分类页；超出页码 404） | index，self canonical（带 `?` 筛选参数时 `noindex, follow` 且 canonical 回基础分类页；分页链接自动携带 `format`/`pn`/`size`/`q`） |
| 规格参数筛选 | `?pn=PN16`（公称压力 `pressure_rating`，正则白名单 `^PN\d{1,3}$`）、`?size=DN50`（公称尺寸 `nominal_size`，白名单 `^[A-Za-z0-9][A-Za-z0-9./-]{0,29}$`） | 可组合、SPA 无刷新切换、再点一次取消单项；非法值忽略；筛选页 `noindex, follow` 且 canonical 回基础页；第 1 页 0 结果显示空态（200），超页 404 |
| 搜索/筛选参数 | 首页 `?category=`、`?q=`、`?format=`、`?page=` 等 | noindex + canonical 回基础页；URL 统一由 `src/lib/browse-url.ts` 生成（省略空参数与第 1 页）；正式可收录落地页用 `/categories/<slug>/` |
| facet 落地页 | `/formats/<fmt>/`（须同时满足 `config/facet-whitelist.json` 白名单与库内当前有已上架对应格式资源） | **非白名单或 0 供给格式返回 404**（防软空页；后续有资源上架该格式后自动恢复 200 与 `index, follow`）；有供给且无筛选参数时 `index, follow` + self canonical；带筛选参数（如 `?material=`、`?q=`、`?page=`）时 `noindex, follow` 且 canonical 回 `/formats/<fmt>/`；页面顶部格式切换胶囊只列真实有货的格式 |
| 下载与跳转 | `/api/assets/:id/download/`、`/go/:id/` | `Disallow: /api/`、`/go/` + `noindex` |
| 合规固定页 | `/legal/license/`（授权声明）、`/legal/terms/`（投稿者协议）、`/legal/takedown/`（侵权投诉与下架，可带 `?target=` 预填） 、`/privacy/`（隐私与 Cookie） | index，self canonical；带 `?target=` 参数的投诉表单页按搜索/筛选参数规则处理（四页均固定 canonical 到各自无参数地址，`?target=` 预填参数不改变 canonical） |

- **robots.txt**：`Disallow: /api/`、`/go/`、`/admin/`（并声明 `Sitemap: <base>/sitemap.xml`）；**不 Disallow `/preview/`**（预览图是详情页核心内容，放开抓取有利于图片搜索与页面收录；预览图直接提供静态文件，不走私有签名）。
- **结构化数据**：详情页常驻 `BreadcrumbList`；**验证期无 GLB，绝不输出 `schema.org/3DModel`**（V1.1 有 `.glb` 预览时才条件输出，`contentUrl` 须指向 `.glb` 后缀）。
- **Sitemap**：`sitemap.xml`（index）+ `sitemap-static.xml`（首页与四个合规固定页）+ 分块 `sitemap-assets.xml`（每 1 万条一块）+ `sitemap-categories.xml`；增量维护，`lastmod` 用真实 `published_at`；**只收录 `published` 资源、有已上架资源的分类（父级路径仅当 `categories` 表中真实存在该父级分类且其下有子级已上架资源时收录，因父级页聚合子级资源故非空页）及有已上架对应格式资源的非空 facet 落地页**，下架即实时移除；不做 `WebSite + SearchAction`。

---

## 8. AssetBundle 与 `meta.json` 规范（重点执行）

### 8.1 `bundle.zip` 目录与产物约束

`bundle.zip` 根目录下直接是 `meta.json`、`sources/`、`previews/`（**不要套一层外层文件夹**）：

```text
bundle.zip（解压后的目录结构）
├── meta.json                     # 必要，符合 config/meta.schema.json
├── sources/                      # 必要，用户下载的原文件（全部入私有桶）
│   └── <name>.stl|.step|.dxf...  # 扩展名须在格式白名单，与 format 一致（2D 多 DWG 打包为 sources/<slug>.zip）
└── previews/                     # 必要预览（入公开桶）
    ├── turntable_1.webp          # 3D 必要，固定命名 1–4
    ├── turntable_2.webp
    ├── turntable_3.webp
    ├── turntable_4.webp
    ├── drawing.pdf               # 2D 可选：真实 CAD 打印件（路径写在 previews.pdf，页面可放大看标注）
    └── page_1..N.webp            # 2D 必要：preprocess 按人工预览源页数派生（宽 800、≤150KB；路径写在 previews.pages，上限 40 页）
```

| 产物 | 必要性 | 上限 / 硬性校验（代码强制） | 备注 |
|---|---|---|---|
| 下载原文件 `sources/` | 必要 | 单文件 ≤ **50 MB**（52,428,800 B）；扩展名白名单：`stl, obj, 3mf, step, glb, fbx, iges, sldprt, sldasm, f3d, blend, sat, dxf, dwg, zip, pdf`；magic number 必须匹配；`sha256` 与 `byte_size` 与实文件一致 | 全部存私有桶。下载变体可含 `.glb` 源文件（≤50 MB，叫 `sources/*.glb`），与预览 GLB 区分 |
| 4 张转台 WebP | 3D 必要 | 固定名 `previews/turntable_1..4.webp`；单张 ≤ **600 KB**、宽 ≥ **400**（schema 400–1600）、4 张合计 ≤ **2 MB**；magic `RIFF....WEBP` | 4 张缺一退回；像素尺寸须与 `meta.json` 声明完全一致 |
| 2D 预览页 `pages` | 2D 必要（1–40 页） | 固定名 `previews/page_N.webp`，每页宽 ≤ **800**、≤ **150 KB**（153,600 B）、WebP magic；页数以人工预览源为准，由 `preprocess` 自动派生：多页真打印 `previews/drawing.pdf`（逐页）优先，否则多张截图 `previews/shot_N.png/.jpg`（从 1 连续编号），单页也可用 `previews/first_page.png/.jpg` | 尺寸与字节须与 `meta.previews.pages[]` 一致；不再接受手工成图与旧 `first_page` 字段；截图源不进 bundle |
| ZIP 源包（2D 图纸 / 3D 装配体） | 2D 多 DWG 打包时的唯一下载变体；3D 多 `.sldprt`/`.sldasm` 打包时的推荐下载变体（可与 STEP 等共存） | 2D 归一为 `sources/<slug>.zip`、3D 归一为 `sources/<slug>-solidworks.zip`（单文件 ≤50 MB，magic `PK\x03\x04`/空归档；至多一个 zip，`sources/` 下载变体 ≤20 个）。`preprocess` 打包前清点：**2D** `inspectDrawingZip` 只收 DWG（逐个校验 AC10xx 版本头）；**3D（v1.31）** `inspectModelZip` 收 `sldasm/sldprt`（OLE2 复合文档头 D0CF11E0A1B11AE1）、`step/stp/stl/obj/3mf/iges/igs`，保留相对目录结构以保证装配引用，含 `.sldasm` 但无 `.sldprt` 报错；两者均忽略随附说明/广告/图片/办公文档/系统元数据（3D 另忽略 pdf/sldmat 等）并打印告警，嵌套压缩包、不支持文件、路径穿越、符号链接一律报错；GBK 文件名按 GBK 解码；RAR/7z 须先解压重打包 | ZIP 只作为整套图纸/装配体的下载容器原样保存，不在服务端解包；包内数量/页数与预览 `pages` 不强制一一对应（以人工预览源页数为准）；3D 仍须 4 张 `turntable_1..4.webp` 与 `geometry3d` |
| PDF 预览 `drawing.pdf` | 2D 可选 | `previews/drawing.pdf`，magic `%PDF`；有则页面显示「打开 PDF 图纸」 | 真 CAD 打印件；**不再作为下载变体**（下载变体只保留 DWG，PDF 仅公开预览件） |
| 预览 GLB / SVG | **验证期禁收** | `previews/` 下出现 `.glb` 或 `.svg` 直接判 `INVALID_FORMAT`；`meta.previews.glb` 或 `svg` 声明也会被拒 | V1.1 才启用（届时 GLB ≤15 MB、≤200k 面、命名 `<自身 sha256 前16>.glb`） |
| Zip 安全 | 强制 | 总解压量与文件数上限、单文件 ≤50 MB、禁路径穿越（`..` / 绝对路径）与符号链接异常 | 防 Zip 炸弹 |

### 8.2 `meta.json` 字段与校验规则（对应 `config/meta.schema.json`）

顶层 `additionalProperties: false`（**多写任何未定义字段都会失败**）：

| 字段 | 类型 / 约束 | 必填 | 说明 |
|---|---|---|---|
| `schema_version` | 常量 `1` | 是 | 固定 1 |
| `title` | string，2–160 字 | 是 | 页面标题 |
| `summary` | string，≤1000 字 | 否 | 详情说明（ prose 说明文字） |
| `specs` | object：`standard_code`(必填 2–60 字)、可选 `part_type`/`series`/`nominal_size`/`pressure_rating`/`material`（≤40–60 字）、`dimensions`（1–24 项数组 `{symbol(字母开头字母数字下划线≤20), label(≤40字), value(正数或≤40字字符串), unit(≤12字)}`，symbol 不可重复）、`notes`（≤300 字）；`additionalProperties: false` | 否（v1.15 新增） | **工程规格结构化字段**，写入 `assets.meta.specs`；Worker 额外用 `buildSpecTags` 把公称尺寸、压力等级、紧凑标准号、型式派生标签合并进 `tags`（原标签优先、去重、上限 20） |
| `kind` | `"3d"` 或 `"2d"` | 是 | 决定条件必填项 |
| `source` | object：`statement`(必填≥2字)、`origin`(`self`/`collected`)、`url`(URI，可选)、`author`(≤120字，可选) | 是 | `statement` 写清来源；采集资源必须附可核查依据 |
| `license` | object：`statement`(必填)、`spdx`(可选如 `CC0-1.0`)、`attribution_required`(布尔) | 是 | 授权声明 |
| `formats` | 数组（1–20 项，v1.31 起 `maxItems: 20`），每项：`format`(白名单枚举)、`file`(`^sources/[^/]+\.[A-Za-z0-9]+$`)、`software`(必填字符串)、`software_version`(必填字符串)、`sha256`(64 位 hex)、`byte_size`(1–52428800) | 是 | `preprocess` 脚本会按 `sources/` 实际文件重写 `format/file/sha256/byte_size`，但**保留 `software` 和 `software_version`**（须先人工填好，留空会导致 schema 失败）；数量上限防止把几十个零件平铺成下载按钮 |
| `units` | `mm` / `cm` / `m` / `in` / `ft` / `unitless` | 是 | 单位 |
| `geometry` | 3D 必须为 `geometry3d`；2D 为 `geometry2d` 或 `null` | 是 | `geometry3d` **仅允许且必须** `poly_count`(整数)、`bbox`(3 个正数数组 `[x,y,z]`)、`is_watertight`(布尔)、`is_printable`(布尔)——多一个字段即报错！ |
| `classification` | `{categories: string[](1–3 个，slug 路径正则 `^[a-z0-9]+(?:-[a-z0-9]+)*(?:/...)?$`，最多两层), tags: string[](1–20 个，唯一，单个 ≤40 字)}` | 是 | `categories` 中的 slug 必须已存在于数据库 `categories` 表，否则 Worker 以 `CATEGORY_NOT_FOUND` 退回；校验通过后 Worker 以此字段为准自动挂载/纠正 `asset_categories` |
| `previews` | 3D 必填 `turntable`（恰 4 项，每项 `{file: "previews/turntable_N.webp", width(400–1600), height(400–1600), bytes}`）；2D 必填 `pages`（1–40 项 `{file: "previews/page_N.webp", width(1–800), height, bytes}`），可选 `pdf`（`previews/drawing.pdf`） | 是 | `preprocess` 会自动填准尺寸与字节（2D 预览由人工 PDF/截图自动派生） |

### 8.3 服务端校验顺序与原因码（Worker）

| 步 | 检查 | 失败原因码 |
|---|---|---|
| 1 | `bundle.zip` 大小与安全解压 | `BUNDLE_INVALID`（含 Zip 炸弹/路径穿越） |
| 2 | 格式白名单、magic number、禁 `previews/*.glb|svg` | `INVALID_FORMAT` |
| 3 | 单文件 ≤50 MB | `FILE_TOO_LARGE` |
| 4 | 本地按需杀毒结论（当前写 `scan_status='clean'`；开放投稿时在此加 ClamAV） | `SCAN_INFECTED` |
| 5 | `sha256` 比对与 `asset_blobs` 去重入库 | `HASH_MISMATCH` |
| 6 | `meta.json` JSON Schema + GLB/SVG 拒绝规则 | `META_INVALID` |
| 7 | 必要预览存在性、尺寸、字节、单张/合计上限 | `MISSING_REQUIRED_PREVIEW` |
| 8 | 声明的哈希/字节/尺寸与实文件一致性、缺源文件；`classification.categories` 中 slug 在 `categories` 表存在性检查（位于对象落盘前） | `META_MISMATCH` / `MISSING_SOURCE` / `CATEGORY_NOT_FOUND`（`preview_fail_reason` 形如 `CATEGORY_NOT_FOUND:<slug>`） |
| 9 | 写 `asset_blobs`/`asset_files`/`asset_previews`、按 meta 同步 `asset_categories` 与 title/summary/tags 等字段并置 `reviewed`（失败置 `rejected` + 原因） | — |

验证期第 1–8 步任一失败**一律退回（`rejected`）**，不带病上架；Worker 校验代码不产生 `degraded` 降级分支（Admin 发布与下载接口兼容读取 `ready`/`degraded` 仅为保留 Prisma/DDL 枚举兼容）。

### 8.4 本地预处理 SOP 与打包

1. 建目录 `<slug>/sources` 与 `<slug>/previews`：
   - 3D：导出 STL/STEP 等到 `sources/`；**多 `.sldprt`/`.sldasm` 装配体一律用 SOLIDWORKS「Pack and Go」连同相对目录结构打成一个 ZIP 放入 `sources/`**（`preprocess` 自动改名 `<slug>-solidworks.zip` 并逐条校验 OLE2 头；可与 STEP 等共存作为第二个下载变体），勿把零件平铺；渲染 4 个视角转台图转 WebP（如 `cwebp -q 82 in.png -o previews/turntable_1.webp`，或由 STEP→STL→HQ 转台脚本派生）。本地几何可用脚本做水密自检（无向边出现 2 次、正反向各一次）；ZIP 装配体的 `geometry3d` 须人工填准或由伴随 STEP/STL 测得。
   - 2D（单张或整套）：`sources/` 放 `sources/<name>.dwg`（单图），或把整套 DWG 打成 `sources/<任意名>.zip`（多图，`preprocess` 自动改名为 `<slug>.zip`，包内只留 DWG，广告 txt/url 等随附文件会被忽略并告警）；人工预览源三选一（PDF 优先）：真 CAD 打印的 `previews/drawing.pdf`（**多页 PDF 一页一图框**，页面可放大看标注）、多张截图 `previews/shot_1.png`…（从 1 连续编号）、或单张 `previews/first_page.png` / `.jpg`（宽 ≥800）；`preprocess` 按源页数自动派生 `previews/page_1..N.webp`（800 宽、≤150KB、WebP，上限 40 页），截图源不进 bundle；下载变体只保留 DWG（或 ZIP），不再向 `sources/` 复制 PDF。
2. 手工写初版 `meta.json`，**先填好人工字段**：`title`、`summary`、`kind`、`source`、`license`、`formats`（填 `file` 与 `software`/`software_version`，sha256 脚本会覆盖）、`units`、`geometry`（3D 填实测 `poly_count`/`bbox`/`is_watertight`/`is_printable`——**`preprocess` 只在 `geometry` 为空时才自动填**，若已存在则不覆盖，务必与 STL 一致）、`classification`。
3. 运行 `pnpm preprocess <slug 目录路径>`：脚本重写 `formats` 的哈希/字节、`previews.turntable`（3D）或 `pages`/`pdf`（2D）的实测尺寸与字节 → 用 AJV 预校验 JSON Schema → 调系统 `zip` 在同级目录产出 `<目录名>.bundle.zip`（zip 时若出现 `file rollback is not tracked` 提示属环境提示，不影响产物）。
4. 打开 http://localhost:3000/admin/ → 「上传新资源」拖入 `bundle.zip`（slug/title 会自动预填，分类可留空由 Worker 按 `meta.json` 自动挂载）→ 点击上传并校验 → 通过后点击「发布」；到前台详情页点击「下载 STL」确认浏览器下载文件名为 `<slug>.stl` 且 SHA-256 一致。
   - 被退回（`rejected`）的资源在列表点「重传」直接往原资源传新包重新校验（修正 `meta.json` 后重打 zip 即可，不要新建重复草稿）；已下架（`unpublished`）资源不改文件可直接点「重新上架」，改文件点「重传」。

---

## 9. 当前测试数据集与法兰标准尺寸记录

本地数据库当前共 **180 个已上架资源**（全部为真实参数化标准件，原 #1 早期占位演示已于 2027-01-01 按用户要求移除；分类 9 个，空分类已全部充实：`mechanical/seals` 45 个垫片、`mechanical/gears` 12 个直齿轮、`mechanical/springs` 27 个压缩弹簧），素材与 `bundle.zip` 保留在 `.data/` 下（目录批量生产产物在 `.data/catalog/<slug>/`）：

| ID | slug | 说明 |
|---|---|---|
| 34、41–50、125–128 | `dn10-pn10-flange` … `dn300-pn10-flange`（**15 个**：DN10–DN300 全 15 档） | **HG/T 20592-2009 PN10 PL-RF A 系列**板式平焊法兰（v1.16 经目录生成器重建/补齐，总高=C 含 f1=2 凸台，全部带 12 项工程规格），分类 `mechanical/flanges` |
| 110–124 | `dn10-pn16-flange` … `dn300-pn16-flange`（**15 个**：DN10–DN300 全 15 档） | **HG/T 20592-2009 PN16 PL-RF A 系列**板式平焊法兰（v1.16 新建上架，全部带 12 项工程规格），分类 `mechanical/flanges` |
| 132–146 | `dn10-pn25-flange` … `dn300-pn25-flange`（**15 个**：DN10–DN300 全 15 档） | **HG/T 20592-2009 PN25 PL-RF A 系列**板式平焊法兰（v1.17 R2-A 新建上架，带 PN25 专属 d 如 DN100=162、DN250=335、DN300=395 与 12 项工程规格），分类 `mechanical/flanges`（法兰分类合计 **45 个**，分 2 页展示） |
| 51–55、149–151 | `gb6170-m5-hex-nut` … `gb6170-m24-hex-nut`（**优选 8 档**：M5/M6/M8/M10/M12/M16/M20/M24；M14 非优选暂不收录） | **GB/T 6170-2015 1 型六角螺母**（2015 窄对边系列 s=8/10/13/16/18/24/30/36、m=4.7/5.2/6.8/8.4/10.8/14.8/18/21.5；内螺纹按小径 `D1=d-1.08253·P` 光孔简化建模；v1.18 全部统一为目录生成并带 6 项尺寸 `specs`，既有 5 个 ID 与几何 bbox 不变），分类 `mechanical/fasteners`（紧固件分类 **8 个**） |
| 56–59、166–173 | `dn15-lr90-elbow` … `dn200-lr90-elbow`（**12 个整数公制 DN 档**：DN15/20/25/32/40/50/65/80/100/125/150/200，不含 NPS 3.5/DN90 特殊档） | **GB/T 12459-2017 90° 长半径对焊弯头 Ⅰ系列**（表 2 核准外径 D=21.3/26.9/33.7/42.4/48.3/60.3/**73.0**/88.9/114.3/141.3/168.3/219.1，中心至端面 A=R=38/38/38/48/57/76/95/114/152/190/229/305 mm；壁厚 t 非表 2 固定值，显式建模设定为 2.8/2.8/2.8/3.2/3.2/3.2/3.2/3.2/3.6/4.0/4.0/4.5 mm 并在 notes 标明订货按 Sch 选壁厚、不设 `pressure_rating`）。**重要修正**：既有 #57 DN65 原误用外径 76.1（属 HG A 系列管而非 GB/T 12459 Ⅰ系列），v1.19 经真实下架换包重建修正为 **73.0 mm**（#56–59 ID 不变、bbox 73.0 生效），全部带 5 项尺寸 `specs`，分类 `mechanical/fittings`（弯头分类 **12 个**） |
| 156–165 | `gb276-6201-deep-groove-bearing` … `gb276-6210-deep-groove-bearing`（**02 系列连续 10 档**：6201–6210） | **GB/T 276-2013 深沟球轴承**（d×D×B=12×32×10 … 50×90×20，r_smin=0.6/1.0/1.1 mm；内圈+外圈两个独立不相交回转壳体，含滚道台阶与角部倒角，钢球/保持架未建并已明确说明环圈净重非整轴承含球重量；带 `d/D/B/r_smin/D_pw` 5 项尺寸 `specs`），分类 `mechanical/bearings`（该分类共 **10 个**，#1 演示件已于 2027-01-01 移除） |
| 176–220 | `dn10-pn10-gasket` … `dn300-pn25-gasket`（**3×15 = 45 个**：PN10/PN16/PN25 各 DN10–DN300 15 档） | **HG/T 20606-2009 突面 RF 非金属平垫片**（外径 D2 与该压力等级法兰螺栓孔内切圆 `K−L` 逐一相等并已交叉绑定校验，最大内径 D1=18…324 与 GB/T 9126.1-2023 表 2 一致；统一选推荐厚度 T=3.0 mm；5 项尺寸 `specs` 含 `pressure_rating`，`part_type="非金属平垫片"`，说明标明参考材质为无石棉纤维板密度 1.7 g/cm³），分类 `mechanical/seals`（**由 0 充实至 45 个**，分 2 页 24+21 展示） |
| 232–251 | `gb701-m6x16-socket-cap-screw` … `gb701-m16x80-socket-cap-screw`（**5 规格 × 4 长度 = 20 个**：M6/8/10/12/16 × 16/20/25/30/40/45/50/60/80 常用档） | **GB/T 70.1-2008 内六角圆柱头螺钉**（头部 dk=10/13/16/18/24、k=6/8/10/12/16、内六角对边 s=5/6/8/10/14、槽深 t=3/4/5/6/8 取自表 1 并经两个独立公开尺寸表交叉核准；螺杆按公称直径光杆简化不建螺旋牙型，头顶开深度 t 的正六角槽，7 块面片逐边配对水密；8 项尺寸 `specs` 含螺纹基准长度 b=24/28/32/36/44 口径说明），分类 `mechanical/fasteners`（紧固件分类 **28 个**，分 2 页展示） |
| 252–263 | `gear-m1-z20-spur` … `gear-m4-z36-spur`（**4 模数 × 3 齿数 = 12 个**：m=1/2/3/4 × z=20/28/36） | **GB/T 1356-2001 标准齿廓直齿圆柱齿轮**（α=20°、ha*=1、c*=0.25 展成精确渐开线齿廓，模数取 GB/T 1357-2008 第 Ⅰ 系列；分度圆 d=mz、齿顶圆 da=d+2m、齿根圆 df=d−2.5m 为定义派生值；齿宽 b=6m 与轴孔 d0 为建模设定值，光孔不含键槽，z≥17 不根切；8 项尺寸 `specs`，`nominal_size=m<m>-z<z>`），分类 `mechanical/gears`（**由 0 充实至 12 个**，单页展示） |
| 268–294 | `spring-ya-1p2x8-n25` … `spring-ya-10x60-n65`（**9 组 (d,D) × n=2.5/4.5/6.5 = 27 个**：d=1.2/2/2.5/3/4/5/6/8/10 × D=8/12/16/20/25/30/40/50/60） | **GB/T 2089-2009 YA 型两端圈并紧磨平圆柱螺旋压缩弹簧**（表 2 H0/fn/F'/千件重经 mechtool 全表与标准原文 PDF 文本逐值核对，并按刚度公式 `G·d⁴/(8D³n)`（G=78.5 GPa）与质量公式 `π²/4·ρ·d²·D·(n+2)`（ρ=7.85）双公式交叉验证 27 行全部取整级吻合；CAD 内核新增 `addHelixSweep` 均匀螺旋管扫掠（r̂⊥T 截面框架、相邻环逐边配对、端面垂直簧丝收口），体积与离散理论值差 ~1.0% 稳定；10 项尺寸 `specs` 含 D1/D2/n1/fn/F'/m，slug 小数点以 p 表示），分类 `mechanical/springs`（**由 0 充实至 27 个**，分 2 页 24+3 展示） |
| 76 | `dn65-ball-valve-pn16` | DN65 PN16 多部件法兰球阀（STL + OBJ 双格式，含 `specs`），分类 `mechanical/valves` |

### 9.1 DN65 PN10 平板 RF 法兰几何参数

- **标准口径**：板式平焊（平板）突面法兰 **PL-RF**，采用 **HG/T 20592-2009 PN10、A 系列钢管**（配 φ76.1 mm 钢管）。
- 注：旧国标口径（如 GB/T 9119-2000 部分表）存在 `n=4、d=118、f=2` 差异，不同厂家表对 n=4/8 混标；为保证单一可追溯口径，本模型统一采用 HG/T 20592-2009 A 系列尺寸，并在 `summary` 中写明。

| 参数 | 数值 | 含义 |
|---|---|---|
| 公称通径 DN | 65 mm | — |
| 公称压力 PN | 10（1.0 MPa） | — |
| 法兰外径 D | 185 mm | 外圆 |
| 螺栓孔中心圆 K | 145 mm | — |
| 螺栓孔 L 与数量 n | 18 mm（8 个，M16） | 跨中对称布置（相位 22.5° 起每 45° 一孔） |
| 法兰总厚度 C（表列口径） | 20 mm | **PN 体系表列 C 已含 RF 凸台高 f1**，成品总高 = C = 20 mm |
| 外圈光身板厚 C−f1 | 18 mm | 外圆环带厚度（不含凸台） |
| 密封面外径 d | 122 mm | RF 突面外径 |
| 密封面高度 f1 | 2 mm | HG/T 20592 全系列 f1=2（凸台建模高度为 `H−plateC` = 2 mm，凸台顶面高程 20 mm） |
| 法兰内径 B1 | 77.5 mm | A 系列通孔（配 φ76.1 钢管） |
| 实测网格指标 | 面数 **6,272**；包围盒 **185 × 185 × 20 mm** | 水密流形（异常无向边 0），理论体积误差 <0.2% |
| 体积与参考质量 | 体积 376.28 cm³，20# 钢（7.85 g/cm³）参考净重约 **2.95 kg** | 未计坡口与倒角，密封水线以平面简化 |
| 文件 SHA-256（v1.16 重建后） | `c5fd46e45258da1d48ced2f3d1f95e702b244d65a34c654af67a901a907c8ec9` | ID=34 与 slug 保持不变，版本号经下架/发布递增 |

- 预览图：纯 TS z-buffer 正交渲染 4 个视角（35°/36° 主视轴测、近正俯视密封面、215°/-40° 仰视背面、-60°/14° 低仰角侧视），400×400 WebP。
- **复现/重建入口**：v1.16 起 PN10/PN16 法兰统一用 `pnpm catalog:build -- --family pl-pn10|pl-pn16 [--rebuild]`（尺寸源 `src/lib/standard-catalog.ts`）。旧 `seed:flange`（`src/scripts/seed-flange-dn65.ts`）与 `seed:parts` 的 PN10 法兰段是早期「盘厚 C + 凸台 f1」口径（总高多算 f1），**仅保留作历史脚手架参考，不要再用它们覆盖已重建的法兰**（其 bundle 仍被 `verify:p0` 仅用于上传链路自测临时件，不影响正式货架）。

### 9.2 批量参数化建模工具链与目录展示

- **通用 CAD 内核**：`src/lib/cad-kit.ts` 提炼 `MeshBuilder`（带洞任意多边形平面三角化、外壁拉伸、台阶环、90° 弯管扫掠、**v1.19 新增 `addRevolvedRing(profile, seg)` 绕 z 轴回转截面环面**——r-z 平面简单多边形自动校正 CCW、按截面边外法向 `(dz,−dr)` 生成旋转四边形两三角形，相邻段共用同极角顶点保证逐边配对，支持同一网格叠加多个互不相交壳体；配套 `revolvedRingVolumeMm3` 散度定理积分解析体积 `π·Σ(z1−z0)(r0²+r0r1+r1²)/3`、逐边配对水密流形断言与正有向体积校验、二进制 STL 导出、4 视角 WebP 转台渲染）。**v1.29 HQ 渲染合入**：`renderTurntable(outDir, info, options?)` 保留旧 2 参数签名（默认 1200×1200 / 2× SSAA / fill 0.82 / steel 渐变主题，对齐淘宝主图 1:1 推荐 1200、主体占 75%–85%），新增 `renderTurntableFromTriangles(tris, info, outDir, options)` 供外部 STL 网格复用；渲染改为半球环境光 + 暖主光 + 冷补光 + 轮廓光、z-buffer 深度不连续折边描线、SSAA box 下采样，取景由「3D 包围盒最大轴 ×`250/span`」改为**逐视角实际投影包围盒自适应居中缩放**（消除斜视角模型偏小与多余留白）；`TurntableOptions` 支持 `size`(100–2400)/`ssaa`(1–4)/`fill`(0.3–0.95)/`theme`(steel|slate|warm|white)/`whiteBackground` 白底图位开关（`theme:"white"` 或 `whiteBackground:true` 强制背景纯白 RGB(255,255,255)、无文字水印，未显式指定 fill 时自动取 0.74 对齐淘宝白底图 65%–80% 占比）。库内既有 180 件 400×400 预览图未重刷，新生成件按默认 HQ 参数输出。螺母、弯头、轴承套圈与法兰新增件均由它生成。
- **尺寸目录批量生产管线（v1.16 R1-C 正式落地）**：
  - 纯函数目录模块 `src/lib/standard-catalog.ts`：`FLANGE_FAMILIES` 收录 HG/T 20592-2009 PL-RF A 系列 **PN10 / PN16 / PN25 各 DN10–DN300 共 15 档（合计 45 档）**（`dn, pipeOD, D, K, L, n, bolt, C, d, f1=2, B1`）。尺寸统一取自同一标准库：英科宇 HG/T 20592-2009 **表 8.2.1-3（PL PN10）、表 8.2.1-4（PL PN16）、表 3.2.5-1（RF 密封面）**，不混抄 GB/T 9124.1 或 EN 1092-1（关键差异：HG f1=2、PN10 DN200 `n=8` 而 PN16 `n=12`、PN10 DN250 D=395/M20 而 PN16 D=405/M24、DN300 突面外径 PN10 `d=370` vs PN16 `d=378`）。表列 C 含 f1 口径经华博对照原版标准说明与 EN 1092-1 Type 01 PL DN50 PN16 理论重量 2.47 kg 精确反算验证（17 mm 光身+3 mm 突面算得 2.469 kg）。
  - `validateFlangeRow` 校验正数、孔数 4 的倍数、`f1<C`、`B1>pipeOD`、`B1<d`、螺栓孔内缘不侵入密封面 `(K−L)/2 > d/2`、外缘不出外圆 `(K+L)/2 < D/2`；`buildPlFlangeMesh` 用 `MeshBuilder.addSteppedRing(D/2, B1/2, d/2, holes, C−f1, C, 360, 360)` 建模（跨中对称孔位），内置水密断言与体积对照（误差 <0.2%），并带**确定性采样相位回退**：圆周顶点起始角不改变物理孔位/孔径，当特定角度组合使跨孔顶点与 earcut 桥接对角线近乎共线产生退化细长三角形时（如 DN250 PN25 孔内缘距凸台仅 2.5 mm），按 `attempt*0.0197 + j*0.00037` 确定性错相重试最多 24 次，首个通过 `inspect()` 水密与体积自检者胜出（保证同输入网格与 SHA-256 稳定）。`buildPlFlangeMeta` 生成带 12 项有序 `specs.dimensions`（含 `C` 总厚与 `C_body` 光身板厚）、明确厚度口径说明的 `meta.json`。
  - 轴承与弯头目录（v1.19 R2-C 新增）：`BEARING_GB276_ROWS`（GB/T 276-2013 02 系列 6201–6210 共 10 档，核准自全国滚动轴承标准化技术委员会 `sactc98.com` 公开标准原文 PDF）+ `ELBOW_GB12459_ROWS`（GB/T 12459-2017 Ⅰ系列 12 个整数公制 DN 档，核准自官方 `openstd.samr.gov.cn` 表 2）。轴承采用内圈/外圈双壳体 `addRevolvedRing` 建模（内肩径 = `d/2 + 0.28·span`、外肩径 = `D/2 − 0.28·span`，滚道槽深 `0.06·span`，两者间保留 `0.44·span` 正间隙绝不重叠，144 段回转，体积与截面理论积分偏差 <0.2%，bbox=`[D,D,B]`）；弯头 `buildElbowMesh` 按 48 段圆弧 × 72 段环截面扫掠，体积对照四分之一圆环体公式 `π²·R·(OD²−ID²)/8` 误差 <1%（多边形化离散约 0.14%）。
  - CLI `src/scripts/generate-catalog.ts`（`pnpm catalog:build`，品类通用 `CatalogJob[]` 队列）：`--family` 支持 `pl-pn10|pl-pn16|pl-pn25`（逗号分隔组合）、`nut-6170`（别名 `gbt6170-nut`）、`bearing-276`（别名 `gbt276-bearing`）、`elbow-12459`（别名 `gbt12459-elbow`）、`gasket-pn10|gasket-pn16|gasket-pn25`（组合别名 `gaskets`）、`screw-701`（别名 `gbt701-screw`）、`gear-1356`（别名 `gbt1356-gear`）、`spring-2089`（别名 `gbt2089-spring`）或 `all`（无 `--rebuild` 时全部已上架件自动跳过），另支持 `--dn`（法兰/弯头/垫片按 DN、螺母/螺钉按 M 值、轴承按型号数字如 `6204`、齿轮按模数）、`--rebuild`、`--dry-run`。每个任务生成带 4 视角真实字节数 WebP 的 `meta.json`（法兰 12 项、螺母 6 项、轴承 5 项、弯头 5 项、垫片 5 项、螺钉 8 项、齿轮 8 项、弹簧 10 项尺寸 `specs`；`part_type` 均以中文词开头避免派生无意义数字标签），跑 `pnpm preprocess` 并对打包后 `meta.json` 再做一次 `validateMetaJson`。新建走 `POST /api/admin/assets/` → `bundle` → `bundle/complete` → 等在线 Worker `reviewed`（自动合并规格派生标签）→ `review` publish → 等 Outbox `processed`；`--rebuild` 对存量已上架资源先 `unpublish` 再重传换包（保持原 ID/slug），单件失败汇总并继续其余、末尾非零退出。R1-C 实跑：PN16 新建 15 个（ID #110–124），PN10 重建 11 个 + 新建 4 个（DN10 #125、DN200–300 #126–128），**0 失败**，法兰分类达 30 个并首次触发前台 `/categories/mechanical/flanges/page/2/` 分页。
- **早期扩充脚本（法兰/螺母/弯头均已迁移至 `catalog:build` 目录管线，勿再用 `seed:parts` 重建覆盖）**：`pnpm seed:parts`（`src/scripts/seed-standard-parts.ts`，可选参数如 `pnpm seed:parts flange` 按子串过滤）为每个零件在 `.data/seed-parts/<slug>/` 产 STL、4 张 WebP 与 `meta.json`，调用 `pnpm preprocess` 打包后经 HTTP 调真实 Admin 接口（使用 `env.ADMIN_API_TOKEN`/`ADMIN_CSRF_TOKEN`，不硬编码 Token）上传、等待在线 Worker 9 步校验（分类以 meta.json 自动挂载）、人工发布接口发布并等待 Outbox `processed`。幂等：已 `published` 跳过，未上架草稿断点续传（复用原资源 ID），兼容创建接口 `201` 返回。
- **前台整体视觉与交互结构（v1.6 参考 MakerWorld 重构）**：
  - **全局外壳（`SiteChrome`）**：`RootLayout`（`force-dynamic`）服务端查询分类树与格式计数，经 `activeLandingFormats` 过滤为「白名单内且当前已上架供给 > 0」后传入客户端 `SiteChrome`（v1.14 起顶栏/侧栏不再写死 STEP/DXF）。桌面端左侧固定 **228px 白色侧边栏**（Logo、「发现精选 / 全部分类」、按真实供给动态生成的格式专区（当前为 STL 122 / OBJ 1）带计数、「模型分类」树含小图标与计数、底部合规与管理后台链接），当前分类采用 `bg-brand-soft text-brand` 浅绿底高亮且**仅高亮最精确节点**；右侧主区配 **64px 吸顶毛玻璃顶栏 + 大圆角胶囊搜索框**（`bg-[#f3f4f6]` focus 时白底加品牌绿 ring）与「免费 · 免登录」绿标。移动端（`<1024px`）侧边栏收起为**抽屉菜单**（遮罩、Esc 关闭、路由切换自动关闭、锁定背景滚动），顶栏提供汉堡按钮与紧凑搜索。品牌主色 `brand = #00ae42`（hover `#009639`），激活胶囊用墨色 `ink = #18191c` 圆角 pill。
  - **前台侧栏折叠交互（v1.8，参考 MakerWorld 折叠逻辑）**：展开态侧边栏宽 **228px**，Logo 文字右侧（侧栏顶部右侧）有 `aria-label="收起侧边栏"` 面板图标按钮；点击后侧栏宽度平滑收缩为 **72px** 图标栏（`data-collapsed="true"`，右侧内容区 `lg:pl` 同步由 `228px` 过渡为 `72px`），正文仅保留图标项（发现精选、全部分类、各格式与一级分类，隐藏文字/计数/子分类/底脚链接，图标附 `title` 提示）。折叠态顶部默认只显示 **Logo 图标**（`LogoMark`）；**鼠标移入折叠侧边栏（或键盘聚焦顶部区域）时 Logo 图标原位切换为「展开侧边栏」图标按钮**，鼠标移出恢复 Logo 图标；点击展开按钮恢复 228px 展开态。折叠状态写入 `localStorage('uisum-front-sidebar-collapsed')`（挂载后 `useEffect` 读取，避免 SSR 水合不一致）；移动端 `<1024px` 抽屉始终渲染完整展开内容，不受桌面折叠影响。新增 `IconSidebarCollapse` / `IconSidebarExpand` 图标。
  - **卡片（`AssetCard`）**：无边框卡片——`aspect-square` 圆角 16px 浅灰底大图（与 400×400 预览图比例一致），悬浮时图片 `scale-[1.06]` 放大、卡片上浮并投柔和阴影、左下角浮现品牌绿「免费下载」胶囊；左上 `3D/2D` 半透徽标、右下 `STL` 墨色格式徽标；图下方**单行截断标题**（悬浮变绿）+ 底部信息行（左「工业标准模型」、右下载图标与真实累计下载次数 `compactCount` 格式化）。
  - **首页与列表页**：首页首屏**常驻**深绿工业渐变 Hero Banner（H1、标准号副标题、`DN65/PN10/法兰/螺母/弯头` 热门搜索胶囊、3 格数据指标；v1.11 起分类/格式/关键词筛选与翻页均保留 Hero，消除布局跳动；「已上架模型」固定显示全局已上架总数 `globalTotal` 而非筛选结果数）；下方为横向可滚动（`.no-scrollbar`）「按分类浏览」短名胶囊条（`category-meta.ts` 提供短名与图标映射，始终显示以便切换）。**首页分类胶囊为原地筛选按钮（v1.11 经讨论拍板）**：链接为 `/?category=<slug>`（`homeBrowseHref` 生成，`<Link scroll={false}>` 客户端无刷新切换且不滚回顶部，无 JS 也可直接抓取），复用 `queryPublicAssets({ categorySlug })` 做分类子树聚合，支持再次点击当前胶囊取消分类、`?category=` 与 `format`/`q`/`page` 组合筛选；「全部」清分类保留格式等条件，标题行在有筛选时内联「清除筛选」（回 `/`）且标题显示当前分类名/`搜索「q」`/`筛选结果`；筛选态分类条右侧原「查看全部 →」变为「进入「XX」分类页 →」直达 `/categories/<slug>/` 正式落地页，非筛选态「查看全部 →」指向首个根分类 `navTree[0].slug`。不存在/不可见分类 slug 返回 404，非法格式 category 忽略按未筛选处理；所有带 `category`/`q`/`format`/`page` 的首页 URL 均 `noindex, follow` + canonical 回 `/`。标题行右侧放格式筛选 `FormatPills`（同样 `<Link scroll={false}>` 并保留 `category`）；网格为 `grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5` 每页 24 条（分页 URL 保留 `category`）。分类落地页（侧栏导航、「查看全部」、「进入分类页」到达）含面包屑、分类图标标题头、分类内胶囊搜索框、横向子分类/同级胶囊流（短名与「父类（全部）」并存）与格式筛选条；格式页含 `格式落地页切换` 胶囊与卡片网格。
  - **详情页**：`lg:grid-cols-12` 双栏——左栏（带 `min-w-0` 防表格最小内容宽度撑破移动端网格）为 `PreviewGallery`（主图 `aspect-square` + `n/N` 角标 + 新窗口「原图」+ 缩略图点击切换带 `aria-label="查看第 i 张预览图"` + PDF 图纸按钮），下方依次是模型说明与可点击搜索的标签胶囊、技术参数区（v1.15：有 `specs` 时优先渲染 `data-testid="engineering-specs"`——6 格工程规格卡 `engineering-spec-cards`、三列尺寸表 `dimension-table`（符号/参数名称/数值带单位，固定表格布局 `table-fixed`）与 `spec-notes`，下方再附「几何与文件参数」6 格卡；无 `specs` 资源只显示几何参数卡，不硬造标准号）、来源与授权；右栏 `lg:sticky lg:top-24` 吸顶面板含 H1、分类与免登录徽标、累计下载次数与已审核标识、`DownloadButton`（首个变体 `primary` 为 `bg-brand` 品牌绿大按钮，其余描边样式），底部保留联盟推荐（`rel="sponsored nofollow"`）、`AdSlot` 侵权广告位占位与侵权投诉入口；底部「相关资源」同样用新 4/5 列卡片栅格，仍不输出 `3DModel`。
  - **合规页**：`LegalShell` 限宽 `max-w-5xl`，内部链接统一品牌绿。

### 9.3 下一阶段任务重点与推进台账（2026-12-31 用户拍板，跨会话追踪基准）

后台上传/校验/发布/重传管道已稳定，任务重心转向**「充实货架内容 + 工程师找货/看货体验」**。每轮独立收口（typecheck、单测、`rm -rf .next && pnpm build`、重启 Web 跑 `verify:p0`、浏览器实测、更新本文档、commit/push `origin/main`、确认 PG/Redis/Web/Worker 在线，Token 不改）。

- **优先级 1｜标准件尺寸表批量管线 + 工程规格结构化**：尺寸表 catalog + 参数化生成器，核准公开标准尺寸（准确性优先、不设数量 KPI），扩法兰/螺母/弯头/多部件阀门等系列并补一级分类；`meta.json` 增受控可选工程规格字段，详情页技术参数优先展示工程规格并生成标签。
- **优先级 2｜找货体验**：多关键词分词 AND 搜索、格式导航与真实供给对齐（本轮已完成）；后续按需补规格参数 facet 筛选。
- **优先级 3｜变现与防刷后置**：积分账户与 AdSense SSV 等流量起来后再做；上量前复核下载防刷（Cookie 重置、IP 兜底）；域名备案、托管 PG、对象存储/CDN、广告联盟账户为外部并行事项。

| 轮次 | 范围 | 状态 | 收口凭据 |
|---|---|---|---|
| R1-A | 热身修复：多关键词分词 AND 搜索；格式导航按供给动态化（补 OBJ 白名单与说明、0 供给 STEP/DXF 落地页改 404 防软空页、顶栏/侧栏/切换胶囊不再硬编码） | ✅ 已完成（v1.14） | 35 单测、239 项 `verify:p0`、Playwright 实测 0 报错 |
| R1-B | `meta.json` 工程规格结构化（`specs` schema + Worker 入库与派生标签 + 详情页规格优先展示 + 存量 21 个标准件回填、非标准 12 面示意轴承保留几何降级） | ✅ 已完成（v1.15） | 40 单测、245 项 `verify:p0`、Playwright 桌面/移动端无溢出实测 |
| R1-C | 整合可配置尺寸表批量生成器（`standard-catalog.ts` + `catalog:build`）；上架 HG/T 20592 PL-RF PN16 A 系列 DN10–DN300 全 15 档；修正口径 C 含 f1=2 并经真实下架换包链路重建 11 个存量 PN10 + 补齐 DN10/200/250/300，形成 PN10+PN16 各 15 档（法兰 30 个）；顺带修复 `/api/search/` `take` 与真实 `total` | ✅ 已完成（v1.16） | 45 单测、256 项 `verify:p0`、Playwright 分页/规格/移动端实测 0 报错 |
| R2-A | 法兰第二批：HG/T 20592 PL-RF **PN25**（表 8.2.1-5 + 表 3.2.5-1 PN25 列 `d`）扩 15 档（#132–146，法兰达 45 个）；解决 DN250 PN25 窄环带 earcut 退化细长三角形的水密自检拦截（确定性孔圆采样相位回退）；可按需再评估带颈对焊 WN-RF | ✅ 已完成（v1.17） | 45 单测、259 项 `verify:p0`、Playwright 第 2 页 21 卡/详情 12 行/移动端无溢出 |
| R2-B | 紧固件目录化：抽象品类通用 `CatalogJob` 管线（法兰/螺母统一 `--family`）；GB/T 6170-2015 优选 8 档螺母（M5–M24 不含非优选 M14），新建 M5/M6/M24（#149–151）+ 重建既有 5 个补 6 项 specs（ID/几何不变），并修复 `verify:p0` 提单固定 IP 撞小时限流问题 | ✅ 已完成（v1.18） | 48 单测、262 项 `verify:p0`、Playwright 紧固件 8 件/详情 6 行/移动端无溢出 |
| R2-C | 轴承与弯头目录化：CAD 内核新增 `addRevolvedRing`；GB/T 276-2013 02 系列深沟球轴承 6201–6210 共 10 档新建上架（#156–165，`mechanical/bearings` 达 11 个含 #1）；核准 GB/T 12459-2017 表 2 Ⅰ系列 D/A 后弯头扩至 12 档（新建 8 个 #166–173，重建 #56–59 补 5 项 specs 并**修正 #57 DN65 外径 76.1→73.0**） | ✅ 已完成（v1.19） | 57 单测、270 项 `verify:p0`、Playwright 分类计数/5 卡 5 行详情/搜索唯一命中/移动端 390px 无溢出 0 JS 报错 |
| R2-D | 法兰配套密封件目录化：HG/T 20606-2009 RF 非金属平垫片 PN10/16/25 各 15 档（与 45 个法兰一一配套），填充既有空分类 `mechanical/seals` | ✅ 已完成（v1.20） | 60 单测、277 项 `verify:p0`、Playwright 24+21 分页/5 行规格/搜索唯一命中/移动端无溢出 |
| R2-E | 分类页规格参数 facet 筛选（`pn` 公称压力 + `size` 公称尺寸，优先级 2 落地） | ✅ 已完成（v1.21） | 64 单测、285 项 `verify:p0`、Playwright SPA 点击/组合/取消/翻页保留参数/移动端无溢出 |
| R2-F | 标准件系列扩充：GB/T 70.1-2008 内六角圆柱头螺钉 M6–M16 × 4 长度共 20 个（紧固件 8→28）；GB/T 1356-2001 标准齿廓直齿圆柱齿轮 m=1/2/3/4 × z=20/28/36 共 12 个（填充空分类 `mechanical/gears`，精确渐开线展成齿廓）。多部件阀门扩充（截止阀/闸阀，须先核准 GB/T 12221 结构长度）留待后续 | ✅ 已完成（v1.23） | 70 单测、291 项 `verify:p0`、Playwright facet/详情/移动端 0 报错 |
| R2-G | 填充最后一个空分类：GB/T 2089-2009 YA 型圆柱螺旋压缩弹簧 9 组 (d,D) × n=2.5/4.5/6.5 共 27 个（表 2 双公式交叉核准；CAD 内核新增 `addHelixSweep` 螺旋管扫掠）。多部件阀门（截止阀/闸阀，须先核准 GB/T 12221）留待后续 | ✅ 已完成（v1.24） | 73 单测、294 项 `verify:p0`、Playwright facet/详情/移动端 0 报错 |
| R2-H | 多部件阀门（法兰闸阀/截止阀）：**第一步 GB/T 12221-2025 数据核准 + 2025 口径重排已完成（v1.25/v1.26）**——现行版本 GB/T 12221-2025（2005 版 2026-05-01 废止，修改采用 ISO 5752:2021）；正式版表号 **表 4=闸阀 PN、表 11=截止阀 PN**（bzchaxun 正式版目录 + ima 正式版表 4 双重确认）；表值以送审稿全文 PDF（归档 `.data/standards/`）↔ ima 正式版表 4 ↔ zgbfw 差异解读三源交叉，送审稿 PN25/40 系列 15 列误填已按正式版修正；**阀门数据 234 档按 2025 口径落码**（闸阀 120：PN10/16=[s3 短+s14 中+s15 长]、PN25/40=[s15+s26]；截止阀 114：PN10/16=[s1 长+s14 短]、PN25/40=[s1+s14(DN100 起)+s125(DN100 起)]），`valveSlug` 带系列代号、`validateValveRow` 按列结构校验；2005 专属口径（闸阀 PN25/40 短系列与「4」档、截止阀 2005 短系列）已全部删除。同轮按用户要求移除占位演示 #1 `hex-flange-bearing`（DB+存储+seed 全清）。**第三步（建模上架）待办**：设计阀体/阀盖/手轮多部件建模与内部流道取舍（复用 `addRevolvedRing`/`addElbow` 等原语），经 `catalog:build` 管线上架 234 档 | 🚧 进行中（数据核准 ✅、2025 口径重排 ✅） | 77 单测、293 项 `verify:p0`、首页 hero=180 |
| R2-I | 2D 图纸预览契约 v2（Step 1+2 已完成）：`previews.pages`（1–40 页 ≤800 宽/≤150KB，`pdf` 可选）替代 `first_page`、删除「DWG 必附 PDF 源变体」（下载变体仅 DWG 或 ZIP）；`preprocess` 自动派生预览（多页 `previews/drawing.pdf` 逐页优先 > 多张截图 `shot_N` > 单张 `first_page`，`mupdf`+`cwebp` 质量阶梯，页数上限 40）；2D 画廊/卡片 `object-contain` 不裁切。**Step 2（v1.28）**：zip 入源格式白名单（magic `PK`、`application/zip`、单一下载变体 `sources/<slug>.zip`，任意名自动改名）；`drawing-archive.ts` 两遍清点（DWG 逐个验 AC10xx、随附 txt/url/图片/系统元数据忽略告警、嵌套包/其他 CAD 模型/路径穿越/符号链接报错、GBK 解码）；夹具实证：真实废水 zip 通过、3 截图多页、RAR 改名拒绝、端到端上传→校验→发布→详情不裁切→下载 `<slug>.zip`。夹具为第三方「请勿商用」素材，仅本地测试未上架 | ✅ 已完成（v1.28） | 96 单测、293 项 `verify:p0`、夹具 bundle 真实校验 `ok=true`、2D ZIP 资源端到端实测通过（测试后已清理，published 180） |
| R2-J | 3D 转台效果图 HQ 合入 `cad-kit.ts` 与白底图位开关：默认 1200×1200 / 2× SSAA / fill 0.82 / steel，逐视角投影包围盒自适应居中；`theme:"white"` 或 `whiteBackground:true` 切纯白底 + fill 0.74；外部 STL 脚本复用同一渲染内核。库内既有 180 件未重刷 | ✅ 已完成（v1.29） | 99 单测、293 项 `verify:p0`、build/重启 Web、CLI 与白底样张实测通过 |
| R2-K | 测试阶段收口 + 管理端上传 SOP 对齐：修正 `src/app/admin/page.tsx` 上传表单 2D 类型选项旧文案为「DWG/ZIP 下载 + 预览页必要，PDF 可选」，与 2D 契约 v2 一致 | ✅ 已完成（v1.30） | 99 单测、293 项 `verify:p0`、build/重启 Web、首页与 `/admin/` HTTP 200 |
| R2-L | 3D 多零件装配体打包契约：多 `.sldprt`/`.sldasm` 用 SolidWorks Pack and Go 保留相对目录打成 `sources/<slug>-solidworks.zip`（可与 STEP 共存），`inspectModelZip` 逐条校验 OLE2 头、拒绝空装配/嵌套包/穿越；`formats.maxItems: 20` 与 `.sldprt/.sldasm` OLE2 magic；多 DWG 维持 ZIP 单包口径 | ✅ 已完成（v1.31） | 104 单测、293 项 `verify:p0`、真实圆锯机 118 模型夹具 `validateBundle ok=true`、build/重启 Web 与 Worker |
| R2-M | **双渲染路线决策与工作室 PBR 实证**（v1.32）：快速路线 `cad-kit.ts` HQ/白底继续用于标准件与无颜色兜底；工作室路线 STEP AP214 颜色 → glTF → Blender Cycles 柔光箱 + PBR + 渐变背景 + 接触阴影，输出 1200×1200 WebP 适配现行 `previews/` 契约。路线开关与材质映射表已由 R2-N 系统设置页承载 | ✅ 已完成（v1.32 决策与实证，v1.33 接入设置页） | 圆锯机 30 MB STEP → 45 材质 glTF，Blender 单张 65–75 s / 540 MB，样张归档；取景居中修正后主体中心 (0.500, 0.499)、宽占比 0.799 |
| R2-N | **管理后台系统设置页与配置下发链路**（v1.33）：`admin_settings` + `admin_settings_history` 增量迁移、zod 严格校验与只读契约常量、`GET/PUT /api/admin/settings` 与 `export`、侧栏第 7 个 tab「系统设置」、`pnpm settings:sync` 下发 `config/render.settings.json`、`preprocess` 与 `pnpm render:turntable` 消费默认参数、`meta.json` 可选 `render` 覆盖；维护模式/下载限速/广告联盟/积分闸门仅预留命名空间未启用 | ✅ 已完成（v1.33） | 114 单测、293 项 `verify:p0`、API 鉴权/校验/保存/回滚与 sync→2D 600px/3D 1500px 端到端实测通过、build/重启 Web |

---

## 10. 合规、安全基线与上线前待办

- **安全基线**：全站响应头带 `X-Content-Type-Options: nosniff`、`Referrer-Policy: strict-origin-when-cross-origin`、`X-Frame-Options: SAMEORIGIN`（`next.config.ts`）；公开预览产物 `signUrl(key,'public')` 始终返回 `/preview/...` 公开直链（走 `CDN_BASE_URL` 或 `PUBLIC_BASE_URL`）不走签名 URL，仅私有桶用签名 URL；匿名 Cookie `subject_id` 的 `Secure` 属性与 middleware 一致按 `PUBLIC_BASE_URL` 是否 https 决定（本地 HTTP + production build 不误加 Secure）；原文件私有桶禁公共读；签名 URL P0 固定 **10 分钟**（600s，契约允许区间 5–15 分钟）且不落页面首屏 HTML；下载与私有桶响应均带 `Cache-Control: no-store` 与 `X-Robots-Tag: noindex, nofollow`；`ip_hash` 带服务端盐（HMAC/SHA-256 加盐哈希，不存明文 IP）；Admin 隔离 IP 白名单 + 双令牌；密钥走环境变量不入仓；上传接口仅由 IP 白名单 + 双令牌保护的 Admin 调用，P0 不设「管理员 100 条/天」配额（代码未实现且无防外部滥用对象，推迟到开放用户投稿时再实现）。
- **合规（B6，本地闭环已完成）**：四页已上线并可被搜索引擎收录——授权声明 `/legal/license/`（CC0/CC BY 说明、标准参考件与工程安全免责、商标与标准文本声明）、投稿者协议 `/legal/terms/`（权利保证、平台许可、禁投内容、审核下架）、侵权投诉与快速下架 `/legal/takedown/`（48 小时初审承诺、「先下架后核实」、在线表单直达后台工单；支持 `?target=` 预填且详情页「来源与授权」处已放一键跳转链接）、隐私政策与 Cookie `/privacy/`（`subject_id` 用途/属性/清除方法、哈希 IP 与下载日志、投诉信息用途、广告联盟说明）。全站页脚统一替换为这四页真实链接。广告位占位组件 `src/components/ad-slot.tsx` 已挂在详情页侧栏底部（带「广告」可识别标识，不加载第三方脚本；设 `NEXT_PUBLIC_AD_SLOTS=off` 可关闭）。正式上线前仅需补充对外公布的站长联系邮箱/主体名称（当前以在线工单为主渠道）。
- **上线部署前必须确认的三项事实**：
  1. 验证期语义子域名具体名称（如 `cad.uisum.com`）及其国内接入备案状态；
  2. 托管 PostgreSQL（须与计算节点同区域）、云对象存储与 CDN 的开通/备案状态（生产用托管 PG + 云桶，不再用 PGlite 与本地存储）；
  3. 已开通的广告/联盟账户（决定 B5 先接 Google AdSense 还是国内联盟，接口按双通道可切换设计）。

---

## 修订记录
 - v1.33（2027-01-02）：**管理后台系统设置页与本地配置下发链路（四步落码并收口）**。① 明确设置页为「本地渲染管线的集中配置源」：P0 服务端零渲染，网页保存到 PG，经 `pnpm settings:sync` 下发 `config/render.settings.json` 供 `preprocess` / `render:turntable` 消费；优先级 `CLI > meta.json.render > 本地快照 > 代码默认`。② 新增 `db/migrations/20270102_admin_settings.sql`（`admin_settings` 五组 JSONB + `admin_settings_history` 快照）、Prisma 映射、`src/lib/render-settings.ts`（纯 zod 契约、默认值、只读常量、本地快照读取）与 `src/lib/admin-settings.ts`（DB 读写与回滚），`GET/PUT /api/admin/settings` 与 `GET .../export` 复用 Admin 鉴权。③ 设置项覆盖默认路线、快速 HQ、工作室 PBR 与材质映射表、2D 派生、本机工具路径，只读契约区冻结 50MB/150MB/200 条目/20 变体/40 页/格式白名单；`resolveDrawingPreviewOptions` 把越界值夹回契约上限。④ `config/meta.schema.json` 与 `meta-schema.ts` 增可选 `render` 覆盖；`preprocess.ts` 与新增 `pnpm render:turntable` 消费设置，`--no-settings` 可绕过。⑤ 新增 `src/app/admin/settings-panel.tsx` 并接入侧栏第 7 个 tab，含分组卡片、材质映射表、保存/恢复默认/导出 JSON/历史回滚与同步状态。⑥ 实测无令牌 401、未知键 400、自定义保存与 export sha256 一致、sync v1→2D 派生 600px 宽且 `validateBundle ok=true`、3D 1500px 四视角、reset/rollback 恢复默认并清理实测历史；114 单测、`typecheck`、`rm -rf .next && pnpm build`、重启 Web、`verify:p0` 293 项全过，Token 未改，四服务在线。
 - v1.32（2027-01-02）：**双渲染路线决策与工作室 PBR 实证（仅文档 + gitignored 脚本，仓库代码未改）**。用户认可「快速 HQ 灰模/白底 + 工作室 PBR」两条路线并存，并决定后续在管理后台增设**系统设置页**承载路线开关与相关参数；本轮先收口，下一轮讨论系统设置页。① 根因定性：STEP→STL 丢失 AP214 分件 RGB/材质，软件光栅无镜面/清漆/环境反射/接触阴影/AO，参照图效果不能靠调参实现。② 新增两段式实证脚本：`.data/scripts/step2gltf.py`（OCCT XCAF `STEPCAFControl_Reader` 保留颜色与装配层级 → `RWGltf_CafWriter`）与 `.data/scripts/blender-studio-render.py`（Blender 4.5.18 LTS headless Cycles CPU、4 柔光箱、无缝渐变背景、接触阴影、按 RGB 推断 PBR、0.80 自适应取景）。③ 实测圆锯机 30 MB STEP → 45 材质/377 网格 glTF（约 2 min）、Blender 1200×1200 32 samples 65–75 s / 540 MB；输出转 WebP 后可直接放入 `previews/` 契约。④ 取景居中修复：用户指出初版样张模型偏上，根因为相机 `up` 向量符号反了且 glTF 父级 Empty 变换下逐对象 `location` 位移无效；改为不移动网格、按真实顶点世界坐标投影计算目标点与 `ortho_scale`，重渲后主体包围盒中心 (0.500, 0.499)、宽度占比 0.799，样张更新为 `.data/scripts/samples/圆锯机-1200-工作室渲染.webp`。④ `origin/main = 451f35b`，Token 未改，四服务在线。
 - v1.31（2027-01-02）：**3D 多零件装配体 ZIP 打包与源包清点统一**。① 用户拍板「多个 DWG 打包、多个 sldprt/sldasm 均打包」，放开 `preprocess.ts` 的「ZIP 仅 2d」限制：2D 归一 `<slug>.zip`、3D 归一 `<slug>-solidworks.zip`（可与 STEP 共存，至多一个 zip），`sources/` 下载变体 ≤20 并同步 `config/meta.schema.json` `formats.maxItems: 20`。② `src/lib/drawing-archive.ts` 抽出 `verifyEntryContents` 并新增 `inspectModelZip`（OLE2 头校验、保留相对目录结构、含 sldasm 无 sldprt 报错、忽略随附文件、拒绝嵌套包/不支持文件/路径穿越/符号链接）；`src/lib/magic.ts` 补 `.sldprt/.sldasm` OLE2 magic。③ 真实夹具实证：迷你圆锯机 100 sldprt + 17 sldasm + STEP 打成 28 MB ZIP，`preprocess` 与 `validateBundle ok=true`（118 模型 + 4 张 turntable）。④ 收口：新增 5 个 `inspectModelZip` 用例与 OLE2 magic 断言，全量 **104 单测**、`typecheck`、`rm -rf .next && pnpm build`、重启 Web 与 Worker 后 `verify:p0` **293 项全过**；Token 未改。
 - v1.30（2027-01-02）：**测试阶段收口与管理端 2D 上传文案对齐**。修正 `src/app/admin/page.tsx` 上传表单「类型」下拉的 2D 选项文案，由过时口径「PDF + 低分辨率首屏图必要」改为「2D 图纸（DWG/ZIP 下载 + 预览页必要，PDF 可选）」，与 2D 契约 v2（§8.1/§8.4）一致；收口 `typecheck`、全量 99 单测、`rm -rf .next && pnpm build`、重启 Web、首页及 `/admin/` HTTP 200、`verify:p0` 293 项全过；Token 未改，四服务在线。
 - v1.29（2027-01-02）：**HQ 转台渲染合入 `cad-kit.ts` + 白底图位开关**。① `src/lib/cad-kit.ts`：`MeshBuilder.renderTurntable(outDir, info, options?)` 兼容旧 2 参数签名并默认 1200×1200 / 2× SSAA / fill 0.82 / steel（对齐淘宝主图 1:1 推荐 1200、主体 75%–85%）；新增导出 `TurntableTheme`、`TurntableOptions` 与 `renderTurntableFromTriangles(tris, info, outDir, options)`，HTML/PNG 编码 helper 提到模块级并复用模块级 `CRC_TABLE`。② 渲染升级：半球环境光 + 暖主光 + 冷补光 + 轮廓光、SSAA box 下采样、z-buffer 深度不连续折边描线；取景由 3D 轴 `250/span` 改为逐视角实际投影包围盒自适应居中缩放（fill 控制占比），`edgeZ` 随输出像素尺度自适应；参数范围与主题显式校验。③ 白底开关：`theme:"white"` 或 `whiteBackground:true`（覆盖任意主题背景）强制纯白 RGB(255,255,255)、无文字水印，未指定 fill 时自动 0.74（对齐白底图 65%–80%）。④ `.data/scripts/stl2turntable-hq.ts` 改薄包装复用内核，消除双份实现；`.data/scripts/samples/打磨机-1200-white-74.webp` 归档白底样张。⑤ 验证：新增 `tests/cad-kit.test.ts` 3 用例（旧签名默认 1200/占比、white 与 whiteBackground 纯白及 0.74 占比像素级断言、非法参数拒绝；`dwebp` P6 PPM 解析），全量 **99 单测**、`typecheck`、`rm -rf .next && pnpm build`、重启 Web 后 `verify:p0` **293 项全过**，HTTP 实测首页/详情/预览 WebP 200；库内既有 180 件预览图未重刷。Token 未改。
 - v1.28（2027-01-01）：**R2-I Step 2——ZIP 多 DWG 与多页图纸预览**。① 格式：`SOURCE_FORMATS`/`meta.schema.json`/`validate.ts MIME` 加入 `zip`（magic `PK\x03\x04` 或空归档 `PK\x05\x06`、`application/zip`）；`previews.pages.maxItems` 12→40。② 新增 `src/lib/drawing-archive.ts`（`inspectDrawingZip`）：yauzl 两遍扫描（中央目录清点 + 逐条解压流校验 DWG `AC10xx` 头），系统垃圾（`__MACOSX/._*`、`.DS_Store` 等）先判忽略、随附说明/广告/图片/office 忽略并返回 `ignored`；嵌套压缩包、其他 CAD/模型文件、路径穿越、符号链接报错；GBK 文件名严格解码；超 50 MB 单文件/150 MB 总量/条目数沿用 `BUNDLE_LIMITS`。③ `drawing-preview.ts`：`renderPdfPagesToPreviews` 逐页派生（共享 `renderPage`），超 `maxPages=40` 拒绝。④ `preprocess.ts`：2D zip 单文件校验并自动改名 `<slug>.zip`（回写 `meta.formats` 保留 software/version）；2D 分支按源派生——多页 PDF 逐页、多张截图 `shot_1..N`、单张 `first_page`（后两者互斥），全部截图排除出 bundle。⑤ `vitest.config.ts` `testTimeout: 30000`（消除并行时法兰网格自检假超时）。⑥ 验证：新增 `tests/drawing-archive.test.ts`（7）与 `validate-2d`/`drawing-preview` 各 +2，全量 **96 单测**通过；夹具实测见 §6 v1.28；`verify:p0` 293 项全过；清理遗留 rejected 资源 #308。Token 未改。
- v1.27（2027-01-01）：**2D 图纸预览契约 v2（Step 1：单 DWG + 截图两种人工源跑通）**。① `meta.previews.first_page` 废弃，改为 `pages`（1–12 张 `previews/page_N.webp`，每张宽 ≤800、≤150KB、WebP）必填，`pdf` 可选；`validate.ts` 2D 分支按页校验（slot=`page_N`）；删除「formats 含 dwg 必须含 pdf 源变体」规则——下载变体只保留 DWG，`drawing.pdf` 仅作公开预览件；`config/meta.schema.json` 与 `meta-schema.ts` 同步（旧 `first_page` 契约被拒）。② 新增 `src/lib/drawing-preview.ts`：`renderPdfFirstPageToPreview`（mupdf wasm 渲染 PDF 第 1 页，目标宽 800，自动修正缩放取整）与 `screenshotToPreview`（PNG/JPEG，原图宽 <800 拒绝），共享 `encodeWebpUnderLimit`（`cwebp` 质量 82→30 阶梯，≤153,600B；缺少 cwebp 给明确报错）；新增 devDependency `mupdf@1.28.6`（仅本地 preprocess 使用，Worker 运行不加载）。③ `preprocess.ts`：2D 分支清除旧 `first_page.*`/`page_*.webp` 后由人工源派生 `previews/page_1.webp`（`previews/drawing.pdf` 优先并回填 `previews.pdf`；否则 `previews/first_page.png/.jpg/.jpeg` 截图源），两者皆缺报错；截图源排除出 bundle；`sources/` 文件排序稳定；`formats` 不再自动复制 PDF。④ 前端：`PreviewGallery` 按 `kind="2d"` 用 `aspectRatio + object-contain` 完整显示、不裁切；`AssetCard` 2D 缩略图改 `object-contain` 白底；无 PDF 时「打开 PDF 图纸」按钮自然隐藏。⑤ 验证：新增 `tests/drawing-preview.test.ts`（3）与 `tests/validate-2d.test.ts`（5），全量 **85 单测**通过；夹具（`套管换热器.dwg` + 送审稿 PDF / 1200 宽 PNG 截图）双路径 `pnpm preprocess` 产出 bundle 经真实 `validateBundle` 均 `ok=true`（800×1132 / 34,842B 与 32,944B）；`typecheck`、`rm -rf .next && pnpm build`、重启 Web 与 Worker 后 `verify:p0` **293 项全过**。Token 未改。下一步 Step 2：ZIP 多 DWG（zip 源格式 + 多页 pages + 解包配对）。
- v1.26（2027-01-01）：**R2-H 第二步——GB/T 12221-2025 原文获取与 2025 口径数据重排**。① 原文获取：openstd 官方因采标 ISO 5752:2021 涉版权不提供在线阅读（spc.org.cn 在线阅读 80 元）；获取 **GB/T 12221-202X 送审稿全文 PDF**（39 页有文字层，fmbz.com 直链，归档 `.data/standards/GB-T-12221-202X-送审稿-fmbz.pdf`，gitignored），pypdf 提取表 1 基本系列（1-24、25-71、91-132）全文与表 2 闸阀 PN、表 11 T/Y 截止阀 PN 全部数值；正式版表号映射由 bzchaxun 正式版目录页 + ima.qq.com 正式版表 4 转载双重确认（表 4=闸阀 PN、表 11=截止阀 PN）。② 关键差异定性：ima 正式版表 4 PN25/40 系列 15 列 = 270/280/300/325（基本系列 15 真值），送审稿同列误填系列 26 值（290/310/350/400），按正式版口径落码；差异解读（zgbfw，依据两版原文）确认表 4~18 与旧版对应系列基本一致。③ **阀门数据按 2025 版重排（standard-catalog.ts 阀门段整段重写）**：闸阀 **120 档**——PN6/10/16=[系列3 短 102/108/…/356 + 系列14 中 115/…/270 + 系列15 长（DN25 起 120/140、DN40 起 240/…/500）]、PN25/40=[系列15（DN40 起）+ 系列26 加长 240/250/290/310/350/400/450/550/650/750]；截止阀 **114 档**——PN10/16=[系列1 长 130/130/…/850 + 系列14 短（DN10 起有值 115/…/270）]、PN25/40=[系列1 + 系列14（DN100 起）+ 系列125（DN100 起 300/…/500）]；PN10 与 PN16 同列同值一并收录；2005 专属口径全部删除（闸阀 PN25/40 系列3 短系列与「4」档 140/152/…/502、截止阀 2005 短系列 108/117/…/698 与 152/178/…/711）。`ValveSeries` 改为基本系列代号（s1/s3/s14/s15/s26/s125），`valveSlug` 带系列代号（`gate-valve-dn50-pn16-s3`），`valveSpecLabel` 中文系列语义，`validateValveRow` 按表 4/表 11 列结构校验（收录集合、DN 下限、比例 [0.5·DN, 15·DN]——闸阀系列14 DN300=270 < DN 为标准原值故下界放宽）。暂仅数据不入生成管线。④ **运维事件与修复**：verify:p0 连续 3 次在「Admin 上传真实法兰 bundle → Worker 9 步校验」步骤假阳性失败（BUNDLE_INVALID）——排查链：存储层写读自测正常 → 最小 HTTP 复现（create 201 → upload 200 且文件落盘 72904 bytes → complete 200 → t+1s rejected BUNDLE_INVALID）→ 独立 tsx 进程同路径读取正常 → 定位为**运行 11 小时、经历 macOS 休眠恢复的老 Worker 进程 readLocalObject 静默失败**（catch 路径无日志行，日志只见 job done 无结果行）；**重启 Worker 即恢复**，非代码问题。⑤ 收口：单测 77 个全过（阀门 4 用例按 2025 口径重写：234 档 slug 唯一、PN10=PN16 同值断言、关键值抽查覆盖 6 系列、20 组单调性、校验拒绝 10 负例）；`typecheck`、`rm -rf .next && pnpm build`、重启 Web 与 Worker 后 `verify:p0` **293 项全过**（首页 hero=180）。**下一步（R2-H 第三步）**：阀体/阀盖/手轮多部件建模与内部流道取舍，经 catalog:build 管线上架。Token 未改。① 应用户要求移除 `hex-flange-bearing`（#1）：Prisma 级联删 DB 记录、删私有桶 STL 与 4 张 turntable WebP、清 `.data/seed` 源包与 meta.json，详情页 404 确认；`verify:p0` 移除「无 specs 几何降级对照」断言（294→293），`backfill-specs.ts` 注释同步。② GB/T 12221 核准：全国标准信息公共服务平台确认 **2005 版已废止（2026-05-01）、现行 GB/T 12221-2025**（修改采用 ISO 5752:2021）；表值以 2005 版标准原文全文转录（syswgw、valve-platform 两镜像）↔ book118 Excel 整理版 ↔ yingdufm 转载四源逐值交叉一致，2026 年工程实践（Z41H PN16 DN50=178、DN100=229）佐证短系列数值在 2025 版延续；2025 版差异解读确认表值基本一致、改动集中在表格组织/磅级/形位公差（>DN600 法兰直通截止阀删除，库内只到 DN300 不受影响）。③ 数据落码：`standard-catalog.ts` 新增阀门数据段（闸阀表 7 → 62 档：PN16/PN25 共用「1.0~2.5」档短系列 108/117/…/356 与长系列 240/250/…/500（DN40 起）、PN40「4」档 140/152/…/502；截止阀表 14 直通式 → 87 档：PN16「1.0~2.0」短系列 + PN25/PN40 共用「2.5~5.0」短系列 + 三档共用长系列 130/130/150/…/850；`valveSlug`/`valveSpecLabel`/`validateValveRow`（PN40 闸阀单系列、闸阀长系列 DN≥40、截止阀短系列 DN≥15、长度比例 [DN,15·DN]）。暂仅数据不入生成管线。④ 收口：单测新增 4 用例 73→**77 个**全过（行数与 slug 唯一 149、关键值抽查、单调性、校验拒绝）；`typecheck`、`rm -rf .next && pnpm build`、重启 Web 后 `verify:p0` **293 项全过**（首页 hero=180）。**开放项**：建模上架前须获取 GB/T 12221-2025 原文 PDF 逐值复核并确认新版表号。Token 未改，Worker 未改无需重启。

- v1.24（2027-01-01）：**R2-G 弹簧目录化填充最后一个空分类（27 个）**。① 尺寸核准：GB/T 2089-2009 表 2 YA 型（冷卷两端圈并紧磨平），mechtool.cn 全表与标准原文 PDF（深圳大学镜像）文本逐值核对一致，并经刚度公式 `F'=G·d⁴/(8D³n)`（G=78,500 MPa）与千件重公式 `m=π²/4·ρ·d²·D·(n+2)`（ρ=7.85 g/cm³、n1=n+2）双公式交叉验证 27 行全部取整级吻合；(12,80) 组合第三方表数据异常未收录，热卷 YB 型不在范围。② CAD 内核：`MeshBuilder.addHelixSweep` 均匀螺旋管扫掠（r̂=(cosθ,sinθ,0) 与螺旋切向天然正交、binormal=T×r̂ 截面框架、相邻环逐边配对连接、端面垂直簧丝扇形收口），水密流形；体积与多边形离散理论值（正十六边形截面 × 环间弦长路径）系统差约 1.0%（弦切倾角，全规格稳定），阈值 1.5%。③ 建模口径：总圈数 n1=n+2、等效均匀节距 p=(H0−d)/n1（H0=n·t+d 标准口径的均匀化近似，notes 注明端圈并紧不均与磨平削平未建）；校验含刚度/质量表值公式回归（F' 容差容纳 ≥10 整数显示取整）、并死节距 p≤d、并紧高度、行程、旋绕比 D>2d。④ 上架与收口：27/27 零失败（#268–294），published **154→181**，弹簧分类 27（24+3 分页）；修复 slug 大写 D 违反 `^[a-z0-9-]+$` 改为 `spring-ya-{d}x{D}-n{nn}`（p 表小数点）；`verify:p0` 新增 3 项断言累计 **294 项全过**（初版断言漏算 27>24 触发分页、slug 正则 `p?` 前后数字缺陷，已修正）；73 单测全过；`typecheck`、`rm -rf .next && pnpm build`、重启 Web 通过；Playwright 实测分类/facet 点击收敛/详情渲染/移动端无溢出/0 JS 错。Token 未改，Worker 未改无需重启。

- v1.23（2027-01-01）：**R2-F 内六角螺钉与直齿轮目录化（32 个）**。① `standard-catalog.ts` 新增两品类：**GB/T 70.1-2008 内六角圆柱头螺钉**（表 1 头部 dk/k/s/t 经易紧通与华人螺丝网双源核准，螺纹基准长度 b=24/28/32/36/44 为表 2/3 口径、L≤b 时螺纹贯串全杆；建模为光杆圆柱 + 圆柱头 + 头顶内六角槽共 7 块面片逐边配对，理论体积 = π/4(dk²k+d²L) − (√3/2)s²t 卡 0.2%）；**GB/T 1356-2001 标准齿廓直齿圆柱齿轮**（α=20°/ha*=1/c*=0.25，`spurGearOutline` 基圆展成精确渐开线 flank、根圆低于基圆段径向近似、每齿 16 顶点 CCW 多边形沿 z 拉伸 b=6m 并开光孔，体积 =（齿廓面积−孔面积）×b 卡 0.1%，分度圆弧齿厚 πm/2 单测验证）。修复 flank 采样端点与齿顶弧端点重复导致的非水密（异常边 56–110），α 符号改 `alpha` 过 symbol 正则。② CLI 注册 `screw-701`/`gear-1356` 与别名，32 个 dry-run 全过后真实新建上架 **32/32 零失败（#232–263）**，published **122→154**，紧固件 28（触发第 2 页）、齿轮分类 12。③ 测试与收口：单测新增 6 用例（螺钉 2 + 齿轮 4，含弧齿厚 πm/2、根切/模数系列/壁厚/齿宽拒绝），全量 **70 单测**通过；`verify:p0` 新增 6 项断言累计 **291 项全过**；`typecheck`、`rm -rf .next && pnpm build`、重启 Web 通过；Playwright 实测齿轮 facet 点击收敛唯一、M16×80 螺钉与 m4 z28 齿轮详情渲染正确、移动端无溢出、0 JS 错。期间本机休眠曾致本地四服务全掉线，原样拉起后数据无损（122 published 完整保留后再上架）。Token 未改，Worker 未改无需重启。

- v1.22（2026-12-31）：**Docker 全栈容器化部署落地（`compose.app.yaml`）**。新增多阶段 `Dockerfile`（`web` 跑 Next standalone `node server.js`、`worker` 跑 `tsx src/worker/index.ts`）、`.dockerignore` 与独立编排 `compose.app.yaml`（项目名 `uisum-docker`）。容器使用官方 `postgres:16-alpine`（initdb 自动执行 `db/schema.sql` + `seed-categories.sql`）与 `redis:7-alpine` 替代本地 PGlite/进程 Redis，对外仅绑回环端口 3100/55432/56379，存储独立 bind mount `.data/docker-storage`，不修改 `.env.local`、不新建根 `.env`、不打断本地原 4 服务。新增 `export-db-snapshot.ts` / `import-db-snapshot.ts` / `db-snapshot-tables.ts` 快照迁移脚本（DMMF 还原 BigInt/DateTime、幂等保护、重置自增序列），把本地 122 个资源完整迁入 Docker PG。修复 colima VM 内失效代理 `daemon.json` 与悬空 `/etc/resolv.conf` 导致的镜像拉取失败。Docker 全栈实测 `verify:p0` 285 项断言全过、签名下载文件流正常、Playwright 0 JS 错（详见 §3.5 与 §6）。开发文档补充 §3.5 运维手册。

- v1.21（2026-12-31）：**R2-E 分类页工程规格参数 facet 筛选（优先级 2 落地）**。① 底层查询：`queryPublicAssets` 新增 `pressureRating` / `nominalSize` 入参，无关键词分支用 Prisma JSONB path 过滤（`path: ["specs","pressure_rating"]`），有关键词分支用参数化原生 SQL `a.meta #>> '{specs,pressure_rating}' = $n`，两种路径均已直连 PGlite 实测一致；参数先经 `src/lib/spec-facets.ts` 的 `PRESSURE_RATING_PATTERN`（`^PN\d{1,3}$`）与 `NOMINAL_SIZE_PATTERN` 白名单清洗，非法/注入串直接忽略。② URL 契约：`categoryBrowseHref` 新增可选 `pressureRating`/`nominalSize` 输出为 `?pn=`、`?size=`（省略空值与第 1 页，向后兼容旧调用零变化），格式胶囊、分页链接与分类内搜索表单全部保留 `pn`/`size`，点击规格胶囊自动回到第 1 页；筛选页沿用既有 `noindex, follow` + canonical 基础分类页规则。③ 交叉 facet 计数与 UI：新建纯函数 `computeSpecFacets`（`src/lib/spec-facets.ts`），按「当前分类（含子树）+ 已选格式」取 published `meta` 集合，压力计数基于已选尺寸子集统计、尺寸计数基于已选压力子集统计（保证**未激活胶囊上的数字精确等于「点击改选它后的结果数」**；已激活胶囊点击语义是取消筛选，故显示 `✓` 而非易误导计数）；候选按数值前缀自然排序（DN10<DN50<DN100、M8<M12），隐藏计数为 0 的未选项，仅当维度可选值 ≥2 或有有效选中值时渲染该行（如螺母分类只显示 `M` 尺寸行、不显示空压力行）。④ 测试与收口：新增 `tests/spec-facets.test.ts` 4 个用例，全量 **64 个单测**通过；`verify:p0` 新增 8 项断言（累计 **285 项全过**，覆盖双规格组合唯一命中、交叉计数其他压力项保留、0 结果第 1 页 200 空态、筛选后第 2 页 404、一级分类 `PN25` 筛选出 30 项时分页链接保留 `pn=PN25` 且第 2 页 200、紧固件页只显示尺寸行等；首轮曾因断言辅助 `assertEqual` 引用比较数组误判，改为字符串比对后通过）；`typecheck`、`rm -rf .next && pnpm build`、重启 Web 均通过；Playwright 实测点击 `PN16`（SPA 无整页刷新且 15 个 PN16 法兰）→ 点 `DN50`（唯一 `dn50-pn16-flange`）→ 再点 `DN50` 取消尺寸保留 `PN16` → 清除筛选恢复 45 → 一级分类 `?pn=PN25` 点第 2 页 URL 保留 `pn=PN25`，移动端 390px 三个规格页均无横向溢出、**0 JS 报错**；数据库已上架仍为 122、Outbox 积压 0、Token 未改、Worker 未改。

- v1.20（2026-12-31）：**R2-D 法兰配套 HG/T 20606 非金属平垫片目录化（45 个）**。① 尺寸核准：选用配套 HG/T 20592 法兰的行业标准 **HG/T 20606-2009 突面（RF）非金属平垫片**尺寸表（经西域 ehsy 3 个独立商品页完整表 + 震坤行 PN16 外径全序列与 `DN40 92×49×3`、`DN80 142×89×3` 单品规格共 4 个独立来源交叉核对；openstd 的 GB/T 9126.1-2023 表 2 因跨列合并文本错位且全文预览需登录外部账号未直接转录，但已核对 PN10/16/25 外径数值口径一致），收录 PN10/16/25 各 15 档 DN10–DN300。② 工程几何自洽校验：发现垫片外径 D2 严格等于配套法兰螺栓孔内切圆直径 `K−L`（46/51/61…，DN250 PN16=329、DN300 PN16=384 等差异完全吻合），在 `validateGasketRow` 中与 `FLANGE_FAMILIES` 直接代码绑定强校验（外径偏离 `K−L` 或内径大于法兰 RF 外径 `d` 立即拦截）。③ 建模与规格：单壳体平环柱体（内外圆各 180 段，`addPrism` 水密流形），厚度统一取标准推荐值 `T=3.0 mm`（notes 注明 1.5 mm 推荐规格与可选厚度范围、D1 为最大允许内径、无压缩变形），质量按无石棉纤维板参考密度 1.7 g/cm³ 估算；5 项尺寸 `specs`（`DN/D1/D2/T/d_RF`）与 `pressure_rating`，`part_type="非金属平垫片"`。④ CLI 与上架：`--family` 新增 `gasket-pn10/pn16/pn25` 及组合别名 `gaskets`（并支持组展开逻辑），45 个 dry-run 自检全过后真实新建上架 **45 个（ID #176–220），0 失败**。全站已上架 **77→122**（STL 122 / OBJ 1），原空分类 `mechanical/seals` 充实至 **45 个**并触发 `/page/2/`（24+21）分页。⑤ 测试与收口：单测新增 3 个垫片用例，全量 **60 个单测**通过；`verify:p0` 新增 7 项断言实跑 **277 项全过**（自动清理临时资源 #221）；`typecheck`、先 shell `rm -rf .next` 再 `pnpm build`、重启 Web 均通过；Playwright 实测密封件第 1 页 24 卡/第 2 页正常、垫片详情 5 行尺寸表与预览图全加载、`DN80 PN10 垫片` 搜索唯一命中（不混入法兰）、移动端 390px 无横向溢出、**0 JS 报错**。Token 未改，Worker 未改无需重启。

- v1.19（2026-12-31）：**R2-C 深沟球轴承与弯头标准目录化扩充**。① 尺寸核准：GB/T 276-2013 02 系列连续 10 档 6201–6210（核准自全国轴承标委会 `sactc98.com` 标准原文 PDF 的 d/D/B/r_smin）；GB/T 12459-2017 官方全文公开系统 `openstd.samr.gov.cn` 表 2 核准 12 个整数公制 DN 档 Ⅰ系列外径 D 与 90° A（跳过 NPS 3.5/DN90 特殊档）。**核准发现并修正存量错误**：既有 #57 `dn65-lr90-elbow` 误把外径建成 76.1 mm（属 HG/T 20592 A 系列配管外径），而 GB/T 12459 Ⅰ系列 DN65 外径为 **73.0 mm**，本轮经 `catalog:build -- --family bearing-276,elbow-12459 --rebuild` 真实下架换包修正（#57 ID 与 slug 不变，bbox 变为 `131.5×131.5×73`），弯头 A=95 原本正确。② 几何内核：`MeshBuilder.addRevolvedRing(profile, seg)` 实现 r-z 截面绕 z 轴回转（自动 CCW 校正、边外法向 `(dz,−dr)` 定向、相邻段共享顶点，支持多壳体叠加），配套 `revolvedRingVolumeMm3` 散度定理体积积分；修复初版弯头理论体积公式分母笔误（应为 `π²R(OD²−ID²)/8` 而非 `/16`）与截面校验顺序（先查相邻重复顶点再查面积为零）。③ 目录与建模：轴承用内外圈两个互不相交回转截面壳体（含滚道台阶与角部倒角，144 段回转，`part_type="深沟球轴承"`、`nominal_size=型号`，明确声明钢球/保持架未建、环圈净重非整轴承含球重量）；弯头保留既有 4 档建模壁厚 t 不变以维持 #56/#58/#59 原几何，#57 仅修正 OD，新增 8 档显式设定 t，统一写明「壁厚 t 非表 2 定值、订货按 Sch 选定」且**不设置 `pressure_rating`** 防止误导选型。④ CLI 与上架：`generate-catalog.ts` 注册 `bearing-276` 与 `elbow-12459`（含 `gbt276-bearing`、`gbt12459-elbow` 别名），22 个 dry-run 全过后实跑 **新建 18（轴承 #156–165、弯头 #166–173）+ 重建 4（#56–59），0 失败**。全站已上架 **59→77**（76 个真实参数化标准件 + 1 个演示对照件），轴承分类 11、弯头分类 12、法兰 45、螺母 8。⑤ 测试与收口：单测新增 9 个用例（`addRevolvedRing` 3 项、轴承 3 项、弯头 3 项），全量 **57 个单测**通过；`verify:p0` 新增 8 项断言（含 DN65 弯头外径 73 mm 规格回归校验）实跑 **270 项全过**；`typecheck`、先 shell `rm -rf .next` 再 `pnpm build`、重启 Web 均通过；Playwright 实测轴承/管件分类计数与图片加载、6204 详情 5 卡 5 行、DN65 弯头表格 `D=73 mm`、`6205 轴承` 搜索唯一命中、移动端 390px 无横向溢出、**0 JS 报错**。Token 未改，Worker 未改无需重启。

- v1.18（2026-12-31）：**R2-B GB/T 6170-2015 螺母目录化与优选 8 档补齐**。① 尺寸核准：核对易紧通 GB/T 6170-2015 表、华人螺丝网 2015 表与国家标准修订征求意见稿表 1/2，确认现行 2015 版窄对边（M10 `s=16`、M12 `s=18`，区别于 2000 旧版 `s=17/19`）——既有 5 个螺母 s/m 本就符合 2015 版、几何无误；收录优选 8 档 M5/M6/M8/M10/M12/M16/M20/M24（`e_min` 一并列入尺寸参数；M14 `s=21` 为非优选尺寸暂不收录）。② 纯函数目录：`standard-catalog.ts` 新增 `NUT_GB6170_ROWS`、`validateNutRow`（s>d、底孔壁厚 ≥1.5 mm、e_min≥s 等）、`buildHexNutMesh`（六棱柱对边 s、外接圆半径 s/√3、相位 π/6、120 段小径光孔，水密自检且体积与理论误差 <0.2%，既有 5 档 bbox 与旧模型完全一致）与 `buildHexNutMeta`（6 项有序尺寸 `D/P/s/m/e_min/D1`，明确标注 2015 窄对边与 2000 旧版不可混用；`part_type="六角螺母 1 型"` 保证派生标签为「六角螺母」而非数字「1」）。③ 管线通用化：`generate-catalog.ts` 抽象 `CatalogJob[]` 队列统一承载法兰三系列与螺母系列，支持 `nut-6170` / `all` / `--dn`（螺母按 M 值）/ `--rebuild` / `--dry-run`，修正非 `pl-` 前缀系列名归一化 bug。④ 上架与验证：真实链路新建 M5/M6/M24（#149–151）并重建 #51–55（ID 与 bbox 不变，规格与标签刷新），全站已上架 **59**、紧固件分类 **8**。`standard-catalog.test.ts` 增 3 项螺母单测（单测 45→**48**）；`verify:p0` 增螺母 8 档供给与 bbox/specs 一致性、`M24 螺母` 搜索区分、M6 详情页 6 项规格展示共 3 项断言（预期 262 项）。⑤ 顺带定位并修复 `verify:p0` 测试脚本自身的跨轮限流碰撞：正式提单 IP 原写死 `203.0.113.52`，同一小时内多次执行验证会撞「每 IP 每小时 5 次」限流导致 429（Redis 实测计数达 6）；改为每轮随机 `198.51.100.x` 并在断言消息中带 HTTP 状态与响应体，复跑 **262 项断言全过**并自动清理。Playwright 实测紧固件分类 8 件齐全、M24 详情 5 张规格卡+6 行尺寸表与预览图全加载、搜索 `M24 螺母` 仅命中目标件、移动端 390px 无溢出、0 JS 报错。Token 未改。

- v1.17（2026-12-31）：**R2-A HG/T 20592 PL-RF PN25 法兰系列扩充**。① 尺寸源：英科宇 HG/T 20592-2009 表 8.2.1-5（PL PN25）与表 3.2.5-1 PN25 列（f1=2）。PN25 连接尺寸与密封面 d 在 DN100 起明显大于 PN10/16（DN100 D=235, K=190, n=8-M20, C=26, d=162；DN250 D=425, K=370, 12-M27, C=35, d=335；DN300 D=485, n=16-M27, C=38, d=395），在 `specs.dimensions` 与详情页准确体现。② `standard-catalog.ts` 增 `PL_PN25_ROWS` 与 `FLANGE_FAMILIES.pn25`，`catalog:build` 支持 `pl-pn25` 与 `all`（45 个法兰一次 dry-run 全过）。③ 几何内核问题定位与修复：dry-run 自检拦截 `dn250-pn25-flange`「非水密流形：异常边 3」。根因是 60 段孔圆固定从全局 0° 采样时，12 孔 30° 等分使两孔顶点与下一点近乎共线（垂距 0.0086 mm），earcut 产生横跨 183 mm 的退化细长三角形侵入孔域、与孔壁三角形有向边同向冲突。修复为在 `buildPlFlangeMesh` 中按确定性局部相位（`attempt*0.0197 + j*0.00037`）重试圆周细分采样，以 `inspect()` 水密与解析理论体积误差 <0.2% 双重把关、首个通过者胜出（不改变物理尺寸且哈希稳定），45 档全量自检通过。④ 上架与收口：真实链路新建 PN25 15 档（#132–#146），0 失败，全站已上架 **56**、法兰分类 **45**、Outbox 积压 0；`verify:p0` 增 PN25 15 档 bbox/规格一致性、多词「DN100 PN25 法兰」区分及详情页 162/235 mm 断言（256→**259 项**全过），Playwright 实测分页第 2 页 21 卡、第 3 页 404、详情 12 行、移动端 390px 无溢出、0 JS 报错。Token 未改。

- v1.16（2026-12-31）：**R1-C 尺寸表批量生成器与法兰系列扩充收口**。① 尺寸核准：统一以英科宇 HG/T 20592-2009 表 8.2.1-3（PL PN10）、表 8.2.1-4（PL PN16）与表 3.2.5-1（RF 密封面）为源，明确 f1=2（全系列）、PN10 与 PN16 仅在部分档位厚度相同、DN200/250/300 孔数孔径外径显著不同（DN200 PN10 n=8 vs PN16 n=12；DN250 PN10 D=395/M20 vs PN16 D=405/M24；DN300 d PN10=370 vs PN16=378）；「表列 C 已含 f1」经 EN 1092-1 PL DN50 PN16 理论重量 2.47 kg 精确反算验证（C−f1=17 + f1=3 得 2.469 kg）。② 纯函数目录 `src/lib/standard-catalog.ts`：PN10/PN16 各 15 档尺寸表、`validateFlangeRow` 几何不变量（螺栓孔不侵密封面不出外圆、B1>pipeOD 等）、`buildPlFlangeMesh`（盘厚 `C−f1`、凸台顶面高程 `C`、跨中对称孔位、360 段水密网格，体积与解析理论值误差 <0.2%）、`buildPlFlangeMeta`（12 项有序尺寸参数含 `C` 与光身厚 `C_body`、说明厚度口径的 `notes`）。③ CLI `src/scripts/generate-catalog.ts`（`pnpm catalog:build`）：支持 `--family`/`--dn`/`--rebuild`/`--dry-run`，`preprocess` 打包前后双重 Schema 校验，走真实上传→在线 Worker 9 步校验（自动派生规格标签）→发布→Outbox `processed` 链路；`--rebuild` 对已上架同 slug 资源先 `unpublish` 再换包（ID/slug 不变）。实跑上架 PN16 15 档（#110–124）、重建既有 PN10 11 档（修正旧 `C+f1` 总厚多算与误填 f1=3）并新建 PN10 4 档（DN10/200/250/300），全站已上架 **41**、法兰分类 **30**、Outbox 积压 0。④ 顺带修复真实缺陷：`GET /api/search/` 原硬编码 `take: 24` 且 `total=items.length`（内容超 24 后总数失真、忽略分页上限参数），改为调用 `queryPublicAssets` 支持 `take`（默认 24、夹取 1–60）并返回真实 `total`。⑤ 测试与实测：新增 `tests/standard-catalog.test.ts` 5 项（单测 40→**45** 全过），`verify:p0` 245→**256 项断言**全过并自动清理临时数据；Playwright 实测法兰分类第 1 页 24 卡、第 2 页 6 卡且分页链接出现，`dn250-pn16-flange` 详情 6 卡+12 行尺寸表、WebP 预览全加载、规格数值准确（D=405, K=355, C=29, C_body=27, d=320），多词搜索 `DN250 PN16 法兰` 仅命中目标 PN16 法兰，桌面与移动端 390px 均无横向溢出、0 JS 报错。Token 未改。

- v1.0（2026-12-30）：归并原架构纪要 v2.6、ADR-001 与 B4-00~06 契约文档为单一总文档；DDL 移至 `db/schema.sql`、`meta.json` Schema 移至 `config/meta.schema.json`（程序运行时直接读取，故作为机器文件单独保留）；收录实际已实现的 `/admin/` 网页后台、Cookie 会话与 BigInt 序列化修复；新增真实 DN65 PN10 PL-RF 法兰测试资源规格记录。旧文档已备份至 `/tmp/uisum-docs-backup-20261230`。
- v1.1（2026-12-30）：本地闭环收口——`commitAssetEvent` 改原子自增 version + upsert + Redis 投递失败兜底（`queued:false`）；`handleSyncCache` 增加条件更新原子认领、动态读取 purge 配置、明确返回结果枚举；新增 `PATCH /api/admin/assets/:id/` 支持已发布资源改标题重发（`ASSET_UPDATED`）；补齐白名单与 sitemap 契约（非白名单 `/formats/<fmt>/` 404、筛选参数 noindex、sitemap 仅收非空有效落地页/分类）；新增公网搜索 `src/lib/search.ts` 与 `GET /api/search/`、首页/顶栏搜索框；新增 `pnpm verify:p0` 集成验证脚本并实跑 59 项断言全部通过。
- v1.2（2026-12-30）：管理后台对齐 P0 本地闭环契约并做布局调优——新增 `SiteChrome` 使 `/admin` 不再嵌套前台 header/footer 与限宽容器；后台改「资源管理 / 上传新资源」双 Tab + 状态统计卡 + Outbox 同步状态列与异常筛选 + `queued:false` 补偿警告提示 + 编辑重发弹窗（`PATCH`）与已上架「重同步」+ 结构化详情面板（文件/审核/Outbox 替代表格内裸 JSON）+ 上传步骤条；后端列表接口补 `summary/tags/last_outbox`、详情接口补 `summary/tags/声明/时间` 字段、创建接口支持 `summary`。已通过 `pnpm typecheck`、单测、`next build`、Playwright 实机截图核对与临时资源接口实测（测试数据已清理）。
- v1.3（2026-12-30）：文档一致性核对与本地闭环继续推进（按择优原则统一文档与代码）——修复并打通：① 详情页下载按钮原直接 `<a>` 链 JSON API 的问题，改 `DownloadButton` 客户端一键下载，私有桶支持白名单 `filename` 使下载文件名为 `<slug>.<format>`；② `rejected`/`unpublished` 重传与 `unpublished` 直接重新上架（后台 UI 重传模式 + 重新上架按钮），`complete` 改原子抢占 + 投递失败回滚 `uploaded`(503) + `jobId` 用时间戳后缀避免同 version 重传被 BullMQ 去重；③ Worker 按 `meta.json classification.categories` 同步挂载分类并拒绝不存在的分类（`CATEGORY_NOT_FOUND`），Admin 创建 `category_slugs` 改选填；④ `url_redirects` 原只写不读问题，补 `GET` 列表、防自循环规范化，新增 `src/app/[...slug]/route.ts` 兜底 301 消费与后台「301 映射」Tab；⑤ `/go/:id/` 增加 JSON 容错与 http/https 协议白名单，详情页加 `AFFILIATE_CHANNELS` 联盟推荐位（`rel="sponsored nofollow"`）并预置本地演示渠道 `demo-hardware`；⑥ 分类页实现分页 `/page/N/`（每页 24 条、`/page/1/` 308 归一、越界 404）与父级聚合子级资源，sitemap 仅收真实存在父级路径；⑦ `robots.txt` 移除 `/preview/` Disallow 允许抓取预览图；⑧ 文档修正 `asset_reviews.decision` 枚举、下载错误码与 `download_grants` 落表说明、管理员配额推迟说明等不一致处。`pnpm verify:p0` 扩展至 96 项断言全部通过并干净退出；Playwright 实测浏览器下载得到 `dn65-pn10-flange.stl` 且 SHA-256 一致。
- v1.4（2026-12-30）：代码审查修复、B6 合规闭环与内容冷启动——① 修复：分类种子此前未入库脚本导致全新环境缺失，补 `db/seed-categories.sql`（9 个分类）并在 `local-pg` 启动时幂等执行，新增无需 psql 的 `pnpm db:seed` 与 `pnpm db:upgrade`（自动执行 `db/migrations/*.sql`）；修复下载 `Idempotency-Key` 并发撞 `P2002` 500 问题（捕获重查同一 token）与并发删除 `P2003`（返回 409），增加格式白名单；修复 S3 模式下公开桶 `signUrl` 误走签名 URL 问题；统一 `setSubjectCookie` 按协议决定 `Secure`；`next.config.ts` 增加 `nosniff` 等 3 个安全响应头。② B6 合规：新增 `/legal/license/`、`/legal/terms/`、`/legal/takedown/`、`/privacy/` 四页 + `LegalShell` 版式 + 页脚真实链接 + `sitemap-static.xml` 收录进 `sitemap.xml`；新增第 15 张表 `takedown_requests`（DDL + Prisma + 幂等迁移）、公开投诉 `POST /api/takedown/`（蜜罐 + 每 IP 5 次/小时限流 + slug 解析关联）、后台 `GET /api/admin/takedowns/` 与 `POST /api/admin/takedowns/:id/` 及「侵权投诉」Tab（一键下架结案 / 驳回，自动刷新资源列表）；详情页加「侵权投诉 / 权利异议」预填链接与 `AdSlot` 广告位占位组件。③ 内容与工具：提炼通用几何内核 `src/lib/cad-kit.ts`，新增 `pnpm seed:parts`（`seed-standard-parts.ts`）生成并走完整上传校验发布流程上架 19 个核对过标准尺寸的标准件（10 个 HG/T PN10 PL-RF 法兰、5 个 GB/T 6170 螺母、4 个 GB/T 12459 LR 90° 弯头），全站已上架达 **21 个**；首页与分类页改 `AssetCard` 缩略图卡片；弯头取景系数调为 250 并刷新 4 个弯头预览图。④ 验证：单测增至 11 个全部通过，`pnpm verify:p0` 扩展至 **136 项断言**全部通过并干净退出；Playwright 实测浏览器投诉提交、后台工单面板与页面渲染通过，测试数据全部清理。
- v1.5（2026-12-30）：本地体验打磨与运营看板闭环——① 稳定性：根治 PGlite `maxConnections=10` 被 Web/Worker 默认大连接池 idle 占满导致 CLI/新查询挂起的问题（PGlite socket 默认上限调 50、Prisma 默认补 `connection_limit=5`）。② 前台浏览与筛选：新增 `src/lib/browse-url.ts` 与 `queryPublicAssets`（支持分类子树、格式、`q` 相关性含 tags 权重、真实 `total` 分页与批量格式徽标）；首页加「按分类浏览」面板与格式筛选胶囊、每页 24 分页；**修复分类页 metadata 声明 `?format=` 筛选 noindex 但查询未实际过滤的不一致**，分类页补面包屑、子分类/同级导航胶囊、本分类搜索与保留筛选的分页链接；`/formats/<fmt>/` 改格式互切胶囊 + 说明文案 + 缩略图卡片 + `?q=`/`?page=` 分页；详情页加「相关资源」；顶栏加「分类」入口与移动端快捷行。③ 联盟计数与数据看板：`/go/:id/` 仅写 Redis 原子累加总点击与日 hash（失败不阻塞 302）；新增鉴权接口 `GET /api/admin/stats/` 与后台第 5 个 Tab「数据看板」（KPI 卡、14 天 SVG 双柱趋势、格式分布、渠道点击、Top 10 下载排行）。④ 验证：单测增至 18 个全通过，`pnpm verify:p0` 扩至 **157 项断言**全部通过（统一验证①～⑥分组编号，清理临时渠道 Redis 点击计数）；Playwright 截图核对桌面与 390px 移动端无横向溢出、0 JS 报错。文档修正 PGlite 并发上限、五 Tab、136 项断言等过时描述。
- v1.6（2026-12-30）：参考 MakerWorld（makerworld.com/zh）的前端布局、视觉节奏与交互结构重构前台（不复制其商标素材，沿用 UISUM 品牌）：① 全局框架改为桌面固定 228px 左侧分类/格式导航栏 + 吸顶胶囊搜索顶栏 + 品牌绿 `#00ae42` 主行动色与墨色圆角激活胶囊，移动端改抽屉菜单与遮罩；根布局动态加载侧边导航数据并对失败降级。② 卡片改为无边框圆角正方形大图、悬浮缩放与「免费下载」浮标、单行标题与真实下载次数指标行（`queryPublicAssets` 批量 groupBy 附带 `downloads`，公开 `/api/search/` 返回字段不变）。③ 首页改深绿 Banner + 热门关键词 + 横向短名分类胶囊流 + 4/5 列网格；分类页与格式页统一胶囊与栅格风格；详情页改 `PreviewGallery` 主图缩略图切换画廊 + 右侧吸顶绿色下载面板 + 6 格技术参数表。④ 验证：`verify:p0` 扩至 **160 项断言**全部通过，单测 18 个通过，Playwright 实测桌面与移动端视觉、缩略图切换、一键下载与抽屉菜单均通过。
- v1.7（2026-12-30）：管理后台界面重构——参考 Gemini 原型并经讨论定案为「深色侧栏 + 浅色内容区、6 项主菜单、Outbox 并入资源列表增强」。① 外壳：224px 可折叠（68px，localStorage 记忆）深色侧栏 + 品牌绿 `#00ae42` 激活项与主按钮/聚焦/图表配色，替换原顶部五 Tab 与蓝色主题；侧栏底部展示真实 IP 白名单与 12h 双令牌会话状态，移动端抽屉支持遮罩/Esc/按钮关闭。② 菜单合并：数据看板（默认首屏）/ 资源列表（Outbox 异常角标）/ 上传换包 / 侵权投诉（`takedowns_pending` 待办角标）/ 301 映射 / 只读分类树（子树计数与跳转筛选）。③ 列表与流程：资源行加 44×44 缩略图（`GET /api/admin/assets/` 返回 `thumb_url`）、mono 工程元信息、分类下拉子树筛选与「仅看异常同步」开关；新增琥珀色「下架并换包」动线（确认下架后自动绑定 `reuploadTarget` 跳上传页）；上传页新增 `.zip` 且 ≤ 50 MB 本地预检条。④ 验证：`typecheck`、18 单测、`verify:p0` 160 项断言全部通过；Playwright 实测侧栏折叠、6 菜单切换、下架并换包→取消→重新上架完整闭环并恢复原状态、移动端 390px 抽屉无溢出、0 JS 报错。另同步 v1.6 详情页微调：「侵权投诉 / 权利异议」置于下载卡右上角徽标行，「来源与授权」移入右侧栏下载面板下方（联盟与广告位之上）。
- v1.8（2026-12-31）：① 前台桌面侧边栏折叠交互（参考 MakerWorld 规范）：Logo 右侧加收起按钮，折叠为 72px 图标栏后顶部默认显示 Logo 图标、鼠标悬停侧栏时原位切换为展开按钮，点击恢复展开；折叠状态持久化于 `localStorage('uisum-front-sidebar-collapsed')`，宽度与主区 padding 平滑过渡，移动端抽屉不受影响。② 新增 DN65 PN16 法兰球阀测试包生成脚本 `src/scripts/build-dn65-ball-valve.ts`：参考 PN16 DN65 法兰尺寸（D=185、K=145、4-φ18、C=22、d=122）与 GB/T 12221 面间距 290 mm 构型建模（含 RF 凸台、切角方支架法兰、4 颗六角螺栓、六角压盖、阀杆、限位压板与红色浸塑手柄套，全开位置平行流道），产水密多壳体二进制 STL（10,664 面，包围盒 295×185×242.1 mm）+ 分组 OBJ + 4 张 800×800 超采样抗锯齿渲染 WebP（总约 70 KB）；经 `pnpm preprocess` 打包并用服务端 `validateBundle` 干跑验证 `ok=true / failReasons=[]`（目标分类 `mechanical/valves` 已存在）。包文件位于 `~/Downloads/dn65-ball-valve-pn16.bundle.zip`（约 230 KB）与 `.data/seed/dn65-ball-valve-pn16.bundle.zip`，**未预入库**，供用户手动测试后台上传流程。③ 验证：`typecheck`、18 单测、`verify:p0` **161 项断言**全部通过；Playwright 实测折叠/悬停/展开/持久化与移动端抽屉 8 项检查全部通过、0 JS 报错。
- v1.9（2026-12-31）：后台侧栏混合式折叠与「分类管理」P1 上线（经讨论拍板）。① 后台侧栏（混合式折叠）：Logo 右侧加「收起侧栏」按钮，折叠 68px 后顶部默认显 `U` Logo、悬停（或聚焦）原位换成「展开侧栏」按钮；额外在吸顶工具条左侧加常驻「切换侧栏折叠」按钮（桌面可见），保证不悬停也能一键切换；移除底部 `»` 按钮，保留 `localStorage('uisum_admin_nav_collapsed')` 记忆；修复桌面折叠记忆导致移动抽屉只显图标的问题（`mobileNavOpen` 时强制完整展开），抽屉关闭改为顶部「关闭导航菜单」。② 分类管理（6 主菜单不变，「分类树」更名「分类管理」，新增 `src/app/admin/categories-panel.tsx`）：Category 新增 `is_visible`（`db/migrations/20261231_category_is_visible.sql`、`db/schema.sql`、`prisma/schema.prisma` 同步并 `prisma generate`），`GET /api/admin/categories/` 返回 `parent_id/sort_order/is_visible` 与 SQL 去重真实计数（直接挂载 + 子树两组），新增 `POST /api/admin/categories/` 与 `PATCH/DELETE /api/admin/categories/:id/`（`src/lib/admin-categories.ts` 统一序列化）。支持新建一/二级（末段 slug 自动拼父前缀、上限两层、拒绝保留字 `page` 与重复 slug）、改中文名、同级事务上移/下移、`is_visible` 前台展示开关与仅空分类可删（内联二次确认 + 409 可读原因）。slug、父级归属、depth、sort_order 在 API 层锁定，避免旧分类 URL 因路由优先级 404 及存量包换包 `CATEGORY_NOT_FOUND`；不在后台单独改资源挂载以保持 `meta.json` 唯一事实源。前台 `loadCategoryNavTree` 与 `sitemap-categories.xml` 过滤不可见分类（父级隐藏则其下级导航子树一并隐藏，直达 URL 保留但 robots 改 `noindex, follow`）。种子 SQL 为 `ON CONFLICT DO NOTHING`，重启不覆盖后台修改。③ 验证：`typecheck`、`build`、18 单测通过，`verify:p0` 扩至 **185 项断言**（新增 24 项分类管理/鉴权/前台联动断言并自动清理临时分类）；Playwright 实测后台混合折叠与分类 CRUD 22 项检查全部通过、0 JS 报错、移动端无溢出，测试后分类恢复 9 个零残留。同期确认用户手动上传的球阀 `dn65-ball-valve-pn16`（#76）已成功发布（已上架资源 21→22），予以保留。
- v1.10（2026-12-31）：修复重复上传同 slug 资源报 `500: HTTP 500` 的根因并升级后台报错可读性。① 根因：`POST /api/admin/assets/` 对重复 `slug` 直接 `prisma.asset.create` 触发唯一约束 `P2002` 未捕获异常，Next.js 生产模式返回 **HTTP 500 空响应体**（实测 `content-type: null`、`body=""`），前端旧 `readJson/errorMessage` 拼出 `500: HTTP 500`。② 后端：新建前预检 `category_slugs`（不存在 400 `CATEGORY_NOT_FOUND`，写库前拦截不留草稿）与 `slug` 占用（409 `SLUG_CONFLICT`，中文说明 + `details.existing_asset` + 并发 `P2002` 兜底转 409）；`GET /api/admin/assets/` 支持精确 `slug` 查询参数；`apiError` 支持可选 `details`；`http.ts` 新增 `withApiErrorBoundary` 与 `apiUnexpectedError`（服务端打印带 `request_id` 的完整堆栈，接口返回 JSON `INTERNAL_ERROR` 而非空响应体），用 AST 包装全部 `/api/admin/**` 21 个 HTTP 处理器。③ 前端：新增纯函数模块 `src/lib/admin-client-error.ts`（`formatAdminHttpError` 中文状态码映射、绝不显示裸 `500: HTTP 500` 或 JSON 解析异常；`AdminApiError` 携带 `existingAsset`），后台主页面、分类、看板、投诉 4 个面板统一接入；上传页选中文件或输入 slug 即通过「内存列表 + 250ms 防抖远端精确查询」弹出琥珀色重名提示（指向占用资源 ID/标题/状态），提供一键「下架该资源并换包（用当前 zip）」（走原确认弹窗，确认下架后保留当前选中 zip 并绑定重传）或「直接重传到资源 #id」/「去列表查看」，错误横幅同步带操作按钮。④ 验证：`typecheck`、`build`、**25 个单测**通过，`verify:p0` 扩至 **195 项断言**（新增 10 项重复 slug 409 / 精确查询 / 分类预检 400 断言并自动清理）全部通过；Playwright 实测用户同包重复上传全流程与一键重传保留 zip 均通过，临时数据零残留。
- v1.11（2026-12-31）：首页分类胶囊改为原地筛选并常驻 Hero（消除页面跳转大位移，经评估讨论拍板）。① 原因定位：原胶囊 `<a href="/categories/<slug>/">` 直接跳到不同模板（面包屑/分类头/子分类/同级/类内搜索全换），且旧 `showHero = !isFiltering && page === 1` 导致格式胶囊、热搜词、翻页同样卸载 Hero。② 方案：`BrowseFilterParams` 与 `homeBrowseHref` 支持 `category`（空值与第 1 页省略，生成 `/?category=mechanical%2Fvalves`）；首页解析校验 `category`（`^[a-z0-9-]+(/[a-z0-9-]+)?$`），复用 `queryPublicAssets` 已有的 `categorySlug` 子树聚合与 `format`/`q` 组合查询，无需新增接口；Hero 改为始终挂载且统计改用独立查询的全局 `globalTotal`；分类胶囊与「全部」改 `next/link` `scroll={false}`（无 JS 可抓真实 href、客户端 RSC 切换复用 Hero DOM 不重建、不滚回顶部），当前分类 `aria-current="true"` 墨色高亮且再点一次取消；格式 `FormatPills` 与分页保留 `category`，`FormatPills` 同样 `scroll={false}`；热搜词改 `<Link scroll={false}>` 并支持当前词高亮；筛选态分类条右侧展示「进入「XX」分类页 →」、非筛选态「查看全部 →」指向 `navTree[0].slug`（不再硬编码字符串写死入口），结果标题联动分类名/搜索词并内联「清除筛选」，空态文案适配分类筛选。③ SEO 与边界：`category` 纳入首页 `generateMetadata` `noindex, follow` + canonical `/`（`/categories/<slug>/` 保持唯一可收录分类落地页）；不存在或不可见分类 slug 404，非法字符格式 category 忽略。④ 验证：`typecheck`、`build`、`pnpm test`（25 单测，`browse-stats.test.ts` 补 category URL 用例）通过，`verify:p0` 扩至 **202 项断言**（新增/更新首页原地筛选、Hero 全局计数、组合筛选、404/非法参数、noindex 共 10 项断言）全部通过并自动清理；Playwright 实测 Hero `sameNode=true` 零位移、URL 联动与落地页跳转全部通过。
- v1.12（2026-12-31）：后台侧栏折叠入口收敛与 Logo 回前台（经讨论拍板），并确认主键/slug 设计不变。① 后台折叠只留单一开关：移除侧栏内 Logo 右侧「收起侧栏」按钮、折叠态 Logo 悬停/聚焦换「展开侧栏」按钮及相关 `railHover`/`railFocus` 状态与 `.adm-side-collapse-top`/`.adm-brand-expand-btn`/`.adm-brand-actions` 冗余 CSS；折叠/展开统一由右侧内容区顶栏左侧常驻「切换侧栏折叠」按钮控制（补 `aria-expanded`），`localStorage('uisum_admin_nav_collapsed')` 记忆保留；移动端抽屉「☰」与「关闭导航菜单」独立保留。② 点击 Logo 默认打开前台首页（WordPress 式）：侧栏品牌区改为 `<a href="/" target="_blank" rel="noreferrer" aria-label="打开前台首页" title="打开前台首页（新窗口）">`，展开态含 `U` 图标与文字、折叠态仅 `U` 图标，新窗口打开避免打断后台未提交表单（与顶栏右侧既有「前台首页 ↗」目标一致）；悬停文字轻微变绿作可点提示。③ 数据库唯一值口径复核（不改表）：`Asset`/`Category` 主键均为自增 `BigInt id`（`@id`），所有业务外键引用数字 `id`；`slug` 仅为 `@unique` 业务唯一约束服务于扁平详情页 URL `/assets/<slug>/`（与 WordPress `ID` + `post_name` 同理），下载/Outbox 幂等也不依赖 slug；维持改 slug 锁定，未来如需改 slug 在同一事务写 `url_redirects` 旧→新 301 即可。④ 验证：`typecheck`、`build`、25 个单测、`verify:p0` 202 项断言全部通过；Playwright 实测侧栏内折叠按钮为 0、顶栏按钮折叠 224→68 与展开恢复、悬停不变形、刷新保持折叠记忆、点击 Logo 新窗口打开 `http://localhost:3000/` 且后台 URL 不变、移动端 390px 抽屉打开与关闭正常、0 JS 报错。
- v1.13（2026-12-31）：后台资源列表服务端化改造与分类管理交互纠偏（经评估讨论拍板）。① 后台资源列表 API（`src/lib/admin-asset-query.ts` + `GET /api/admin/assets/`）：支持 `category` 子树、`q` 兼容 `#ID`/数字 ID、`issue=1`（最新 Outbox `MAX(id)` 子查询）、`page/limit` 分页与越界页码收敛；返回 `total/page/limit/total_pages`、全局 `status_counts`（`GROUP BY`）与 `issue_count`，去掉双 `limit=200` 拉取与前 200 条假计数，排序加 `id desc` 决胜。② 资源列表 UI：9 张大卡改紧凑状态胶囊 Tab + 异常同步按钮，搜索 300ms 防抖，分类 chips 显中文名，失败原因单行截断，点行展开详情，操作列收敛主操作+「换包」+「编辑」+「详情」+「更多 ▾」（重同步/下架/退回），新增底部 20/50/100 服务端分页栏；修复分类管理跳资源列表叠加旧筛选 bug。③ 分类管理（`categories-panel.tsx`）：移除常驻新建表单与父级下拉框，改为编辑/新建互斥，父级由左树入口锁定只读（顶部「+ 新建一级分类」、一级行「+ 子类」、一级编辑面板附加入口），二级分类显父级面包屑与返回链接且无新建子类入口。④ 前台分页复核：首页/分类页/格式页早已实现 `PAGE_SIZE=24` 服务端分页与 `/page/N/`、`?page=N` 链接，仅 `totalPages <= 1`（当前已上架 22 < 24）按设计隐藏分页条，逻辑不改、以 SSR 单测覆盖触发条件。⑤ 环境适配与验证：`vitest.config.ts` 开 `esbuild.jsx: "automatic"`；适配 WorkBuddy 更新后沙箱 `safe-delete` 垫片导致的 `next build` 清 `.next` `EISDIR` 问题（先 shell `rm -rf .next`）。`typecheck`、31 单测、`build`、`verify:p0` **225 项断言**全部通过，Playwright 全流程实测 0 JS 报错、临时数据零残留。
- v1.14（2026-12-31）：**下一阶段任务重点「热身修复」收口（R1-A）**。① 确认并写入 §9.3 任务重点与推进台账（重心转向充实货架内容 + 工程师找货/看货体验；工程规格结构化、尺寸表批量管线、分词搜索、格式对齐优先，积分/SSV 变现后置）。② 多关键词 AND 搜索：新增纯函数 `src/lib/search-tokens.ts`（`tokenizeSearchQuery` / `escapeLikePattern` / `activeLandingFormats`），`queryPublicAssets` 改为切词后逐词在 title/summary/slug/tags 中 ILIKE AND 匹配（参数化 + `ESCAPE '\\'`，保留 `HG/T` 斜杠与 `PL-RF` 连字符，词序无关），score 按词累加并叠加整串 trigram/tsvector；实测旧版 `DN65 法兰`、`法兰 DN65`、`PN16 DN65` 均为 0，新版分别正确命中法兰与球阀且不混 PN 等级。③ 格式供给对齐：`config/facet-whitelist.json` 增加 `obj`（置于 `stl` 后）；`/formats/[format]/` 增加 OBJ 说明文案，白名单内但 0 供给格式（当前 STEP/DXF）直接 404（`generateMetadata` 同步不给 index），未来供给出现后自动恢复 200/index；切换胶囊改用 `activeLandingFormats` 过滤；`layout.tsx` 过滤传入 `SiteChrome` 的 `formatCounts`，侧栏移除 `knownFormats` 硬编码、顶栏「热门格式直达」改为遍历真实格式。④ 验证：`typecheck`、`build`、`pnpm test`（31→35 单测，新增 `tests/search-format.test.ts`）通过，`verify:p0` 225→**239 项断言**全部通过并自动清理临时数据；Playwright 实测侧栏/顶栏仅 STL 22 与 OBJ 1、STEP 404、点击顶栏 OBJ 客户端进入 `/formats/obj/` 且展示球阀、搜索 `DN65 法兰` URL 联动并出结果、Hero 常驻、0 JS 报错。
- v1.15（2026-12-31）：**R1-B 工程规格参数结构化与详情页规格优先展示**。① Schema 与类型：`config/meta.schema.json` 顶层新增可选 `specs`（`$defs.specs`，严格白名单字段；`dimensions` 为有序数组以规避 PostgreSQL JSONB 按键排序丢失工程符号顺序的问题），`src/lib/meta-schema.ts` 增加 `DimensionSpec`/`AssetSpecs` 类型并在 AJV 之外校验 `symbol` 唯一性。② 纯函数 `src/lib/specs.ts`：`getAssetSpecs`（兼容历史无 specs meta）、`buildSpecSummaryCards`、`formatDimensionValue`、`buildSpecTags`（派生公称尺寸/压力等级/去空格标准号/型式标签并去重封顶 20）。Worker `validate-job.ts` 入库时写入完整 `meta` 并用 `buildSpecTags` 合并 `tags`，无需改表（沿用 `assets.meta` JSONB 与 `tags` TEXT[]）。③ 详情页：`src/app/assets/[slug]/page.tsx` 技术参数区优先展示工程规格卡（`data-testid="engineering-spec-cards"`）、符号/参数/数值三列表（`dimension-table`）与规格备注，下面保留几何与文件参数；无 specs 资源优雅降级。④ 回填脚本 `src/scripts/backfill-specs.ts`（支持默认 dry-run 与 `--apply`，内置与 bbox 的几何一致性自检 + `validateMetaJson` 预校验 + 同步本地 `.data/seed*` 源 `meta.json`）：已为 **21 个标准资源**（11 个 PN10 法兰、5 个 GB/T 6170 螺母、4 个弯头、1 个 PN16 球阀）回填规格并合并标签；`#1 hex-flange-bearing` 为早期 12 面演示简化件，不强塞标准号、保留几何降级（后续规划用真实标准轴承替换）。⑤ 标准尺寸核查发现（记录并纳入 R1-C 修正）：HG/T 20592-2009 全系列 RF 突面高 **f1=2 mm**（表 3.2.5-1，Partcommunity 官方 CAD BOM 与标准笔记交叉印证，部分厂家网页把 GB/T 9124 的 f1=3 混抄进了 HG 表），且 **PN 系列表列盘厚 C 已含 f1**（外圈光身厚 = C−f1，总高 = C）；当前线上 PN10 法兰网格此前按盘厚 C + 凸台 f1（部分 f1=3）建模导致总厚多算 f1，R1-C 统一尺寸表生成器时将通过真实换包链路重建修正（slug/ID 不变），PN16 新系列则直接按正确口径建模。⑥ 验证与样式修复：修复表格在 Grid 子项中触发 `min-width: auto` 最小内容撑宽导致 390px 横向溢出的问题（左栏加 `min-w-0`、表格 `table-fixed` 百分比列宽）；`typecheck`、`build`、`pnpm test`（35→40 单测，新增 `tests/specs.test.ts` 5 项）通过，`verify:p0` 扩至 **245 项断言**（新增 Worker specs 入库、派生标签合并、详情页规格块与无 specs 降级共 6 项）全部通过；Playwright 实测桌面 6 卡+10 行表格与 390px 无横向溢出、0 JS 报错。同时重启了在线 Worker 进程使新合并逻辑生效（改 Worker 代码必须重启 Worker）。
