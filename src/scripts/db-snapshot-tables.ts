/**
 * 快照导入/导出共享的表顺序常量（纯常量无副作用，禁止在此文件执行任何 DB 或 IO 操作）。
 * 按外键依赖先后顺序排列全部业务表（categories 由导出端按 depth 升序保证父先子后）。
 */
export const SNAPSHOT_MODEL_ORDER = [
  "assetBlob",
  "category",
  "asset",
  "assetCategory",
  "assetFile",
  "assetPreview",
  "subjectAlias",
  "downloadGrant",
  "downloadLog",
  "assetPublishOutbox",
  "urlRedirect",
  "assetReview",
  "takedownRequest",
  "creditLedger",
  "creditBalance",
] as const;
