/**
 * 数据库全量快照导出（用于本地 PGlite/开发库 → Docker PostgreSQL 等内容迁移，非备份容灾替代）。
 * 用法：pnpm exec tsx src/scripts/export-db-snapshot.ts --out /tmp/uisum-db-snapshot.json
 * 说明：保留原始自增 ID、slug 与外键关系；Redis/BullMQ 队列状态不导出（导入目标应为全新库或已有 published 终态库）。
 */
import "../lib/env";
import { writeFileSync } from "node:fs";
import { prisma } from "../lib/prisma";

import { SNAPSHOT_MODEL_ORDER } from "./db-snapshot-tables";

function argValue(flag: string, fallback: string): string {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1]! : fallback;
}

async function main(): Promise<void> {
  const outPath = argValue("--out", "/tmp/uisum-db-snapshot.json");
  const client = prisma as unknown as Record<string, { findMany: (args?: unknown) => Promise<Array<Record<string, unknown>>> }>;
  const tables: Record<string, Array<Record<string, unknown>>> = {};

  for (const model of SNAPSHOT_MODEL_ORDER) {
    const orderBy = model === "category" ? [{ depth: "asc" }, { id: "asc" }] : undefined;
    tables[model] = await client[model]!.findMany(orderBy ? { orderBy } : {});
    console.log(`[export] ${model}: ${tables[model]!.length} 行`);
  }

  const json = JSON.stringify(
    { version: 1, exportedAt: new Date().toISOString(), tables },
    (_key, value) => (typeof value === "bigint" ? { $bigint: value.toString() } : value),
    0,
  );
  writeFileSync(outPath, json, "utf8");
  console.log(`[export] 快照已写入 ${outPath}（${(Buffer.byteLength(json) / 1024 / 1024).toFixed(2)} MB）`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
