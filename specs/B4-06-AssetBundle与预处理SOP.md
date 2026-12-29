# B4-06 AssetBundle 目录规范与本地预处理 SOP

基线：`技术图纸3D平台-架构讨论纪要.md` v2.6（6.2/6.3/6.4/7/9.3 B1）。
**服务端不做 CAD 转码与渲染**，所有预览产物由管理员在本地预处理后随原文件同步上传。

## 1. AssetBundle 目录规范

```
<asset-slug>/
├── meta.json                         # 必要，符合 B4-03-meta.schema.json
├── sources/                          # 必要，下载变体，全部私有桶
│   ├── <name>.stl
│   ├── <name>.step
│   └── ...
└── previews/                         # 公开 CDN 桶
    ├── turntable_1.webp              # 3D 必要
    ├── turntable_2.webp              # 3D 必要
    ├── turntable_3.webp              # 3D 必要
    ├── turntable_4.webp              # 3D 必要
    ├── <preview_glb_sha16>.glb       # 3D 可选，验证期不接收（V1.1 启用）
    ├── drawing.pdf                   # 2D 必要（同时供放大看标注）
    ├── first_page.webp               # 2D 必要，低分辨率首屏图
    └── drawing.svg                   # 2D 可选，验证期不接收（V1.1 启用）
```

### 1.1 产物约束表

| 产物 | 必要性 | 体积/规格上限 | 说明 |
|---|---|---|---|
| 下载变体（每文件） | 必要 | 单文件 ≤50 MB | 格式白名单见 B4-03 `formats.format`；全部私有桶 |
| 4 张转台 WebP | 3D 必要 | 合计 ≤2 MB，单张 ≤600 KB，建议 1200×900 | 对应 `turntable_1..4`，供卡片与详情页首屏 |
| `preview.glb` | 3D 可选（验证期不接收） | ≤15 MB、≤200k 面、纹理 ≤2048px 且 ≤8 张、禁外部 URI | 文件名 `<自身 sha256 前16>.glb`，满足 Google `3DModel` 的 `.glb` 后缀要求；V1.1 启用 |
| PDF | 2D 必要 | ≤50 MB | 由本地 CAD 打印产出，含标注图层 |
| 低分辨率首屏预览图 | 2D 必要 | 宽 ≤800px、≤150 KB，WebP/JPEG | 仅用于卡片与首屏，不加载 PDF 正文 |
| SVG | 2D 可选（验证期不接收） | 需消毒与隔离渲染 | V1.1 启用 |
| `meta.json` | 必要 | 逐项通过 JSON Schema | 与产物实测值一致，不一致退回 |

### 1.2 命名消歧（`source.glb` vs `preview.glb`）

| 概念 | 归属 | 上限 | 用途 |
|---|---|---|---|
| `sources/*.glb` | `asset_files`（下载变体） | ≤50 MB | 用户下载的原始 GLB，私有桶 |
| `previews/<sha16>.glb` | `asset_previews.glb_key`（可选预览） | ≤15 MB、≤200k 面 | 仅用于 `<model-viewer>` 与 `3DModel` 富媒体标记，公开 CDN |

`sha16` 取**该预览 GLB 自身 SHA-256 的前 16 位**，确保内容哈希寻址、跨资源复用与 CDN 长缓存；下载变体去重使用 `asset_blobs.sha256`（完整 64 位）。

## 2. 服务端校验顺序与原因码

Worker（TS + BullMQ）严格按顺序执行，任一步失败即记录原因码：

1. `bundle.zip` 解压安全：压缩包炸弹（总大小/文件数上限）、路径穿越 → `BUNDLE_INVALID`
2. 扩展名白名单 + magic number 校验 → `INVALID_FORMAT`
3. 单文件 ≤50 MB → `FILE_TOO_LARGE`
4. 本地预处理机按需杀毒结果核验（验证期不部署 ClamAV 常驻；开放投稿时在此步加回 ClamAV）→ `SCAN_INFECTED`
5. `sha256` 计算与 `asset_blobs` 去重 → `HASH_MISMATCH`
6. `meta.json` JSON Schema 校验（可推导字段由本地脚本生成，来源/授权/分类/软件版本人工填写）→ `META_INVALID`
7. 必要预览产物检查（3D：4 张 WebP 合计 ≤2 MB；2D：PDF + 宽 ≤800px 且 ≤150 KB 预览图；DWG 必须附 PDF）→ `MISSING_REQUIRED_PREVIEW`
8. 必要元数据与产物一致性（面数、包围盒、单位、格式/软件版本、来源与授权声明）→ `META_MISMATCH`
9. 写 `asset_files` / `asset_previews` / `preview_status` 与失败原因

**验证期边界**：GLB 与 SVG 彻底不接收，不写 GLB 解析、SVG 消毒、`<model-viewer>` 与 `3DModel` 条件分支；`asset_previews.glb_key` 等预留列保留在 DDL 中，V1.1 启用时再加回可选产物条件校验与 `degraded` 降级分支。第 1–8 步任一失败一律 `rejected` 退回，不带病上架。

## 3. 本地预处理 SOP

### 3.1 3D 资源

1. 在 Blender / CAD 中核对单位、包围盒、面数、水密性与可打印性；
2. 导出下载变体到 `sources/`（STL / STEP / OBJ / 3MF / FBX 等，单文件 ≤50 MB）；
3. 以固定 4 个角度（如 0°/90°/180°/270°）批量渲染 4 张转台 WebP，建议 1200×900，压缩到合计 ≤2 MB；
4. 验证期跳过 `preview.glb`；V1.1 启用时导出轻量 `preview.glb`（≤15 MB、≤200k 面、纹理 ≤2048px 且 ≤8 张、无外部 URI），计算其 SHA-256 前 16 位并重命名；
5. 填写 `meta.json` 的 `geometry` 与 `previews.turntable`（及可选 `previews.glb`）。

示例命令（工具需本地安装，命令仅作参考）：

```bash
# 生成预览 GLB 的哈希命名
PREFIX=$(shasum -a 256 previews/temp.glb | cut -c1-16)
mv previews/temp.glb "previews/${PREFIX}.glb"

# 用 ImageMagick 压缩转台图到 WebP（合计 ≤2 MB）
magick turntable_1.png -resize 1200x900 -quality 78 previews/turntable_1.webp
```

### 3.2 2D 资源

1. 用 AutoCAD / LibreCAD / ODA 在本地把 DWG/DXF 打印为矢量 PDF，保留标注图层，输出到 `previews/drawing.pdf` 并同步作为 `sources/drawing.pdf`；
2. 从 PDF 首页导出低分辨率预览图，宽 ≤800px、≤150 KB（WebP 优先）；
3. 验证期跳过 SVG；V1.1 启用时导出 SVG 并本地消毒（移除 `<script>`、外部引用、事件属性）；
4. 填写 `meta.json` 的 `source`、`license`、`formats`（含软件与版本）、`previews.pdf` 与 `previews.first_page`。

示例命令：

```bash
# PDF 首页转低分辨率预览图（宽 ≤800px，≤150 KB）
pdftoppm -f 1 -l 1 -r 72 -png -singlefile previews/drawing.pdf /tmp/first_page
magick /tmp/first_page.png -resize 800x -quality 70 -strip previews/first_page.webp
```

### 3.3 本地脚本打包与提交审核（验证期）

1. 本地预处理脚本自动生成可推导字段（面数、包围盒、水密性、SHA-256、预览图尺寸与体积）并产出 `meta.json` 骨架；**人工补齐不可推导字段**（软件版本、来源与授权声明、分类与标签、可打印性）；
2. 按 `B4-03-meta.schema.json` 本地预校验 `meta.json`，并把 AssetBundle 打包为 `bundle.zip`；
3. Admin 后台拖入 `bundle.zip` → 整体上传（`POST /admin/assets` → `POST /admin/assets/:id/bundle/complete`），不做分片；
4. Worker 校验回写 `preview_status`，并在本地预处理机按需杀毒后写入 `asset_blobs.scan_status`；
5. 人工核对来源与授权声明、必要产物完整性，执行 `POST /admin/assets/:id/review`；
6. 合规文本（B6）未就位前，不得发布首个资源。
