/**
 * 数据库快照导入（配合 export-db-snapshot.ts，把完整货架导入全新 Docker PostgreSQL）。
 * 用法：DATABASE_URL="postgresql://..." pnpm exec tsx src/scripts/import-db-snapshot.ts --file /tmp/uisum-db-snapshot.json
 * 特性：
 * - 幂等：目标库 assets 非空时直接跳过，绝不覆盖已有业务数据；
 * - 通过 Prisma 运行时 DMMF 字段类型自动把 $bigint 标记与 ISO 时间字符串还原为 BigInt / Date；
 * - 清空 docker-entrypoint-initdb.d 预插入的默认分类种子后按原始 ID/slug 导入，保持跨环境 ID 完全一致；
 * - 导入后自动重置所有 identity/serial 自增序列，避免后续新建资源撞主键。
 */
import "../lib/env";
import { readFileSync } from "node:fs";
import { prisma } from "../lib/prisma";
import { SNAPSHOT_MODEL_ORDER } from "./db-snapshot-tables";

interface DmmfField {
  name: string;
  kind: string;
  type: string;
}

interface DmmfModel {
  name: string;
  fields: DmmfField[];
}

function argValue(flag: string, fallback: string): string {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1]! : fallback;
}

function decodeValue(value: unknown, fieldType: string): unknown {
  if (value === null || value === undefined) return value;
  if (fieldType === "BigInt") {
    if (typeof value === "object" && value !== null && "$bigint" in (value as Record<string, unknown>)) {
      return BigInt(String((value as Record<string, unknown>).$bigint));
    }
    return BigInt(String(value));
  }
  if (fieldType === "DateTime" && typeof value === "string") {
    return new Date(value);
  }
  return value;
}

async function resetSequences(): Promise<void> {
  const seqCols = await prisma.$queryRawUnsafe<Array<{ table_name: string; column_name: string }>>(
    `SELECT table_name, column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND (is_identity = 'YES' OR column_default LIKE 'nextval(%')`,
  );
  for (const { table_name, column_name } of seqCols) {
    await prisma.$queryRawUnsafe(
      `SELECT setval(pg_get_serial_sequence($1, $2), COALESCE(MAX("${column_name}"), 1), MAX("${column_name}") IS NOT NULL) FROM "${table_name}"`,
      table_name,
      column_name,
    );
  }
  console.log(`[import] 已重置 ${seqCols.length} 个自增序列`);
}

async function main(): Promise<void> {
  const filePath = argValue("--file", "/tmp/uisum-db-snapshot.json");
  const existing = await prisma.asset.count();
  if (existing > 0) {
    console.log(`[import] 目标库已有 ${existing} 个资源，跳过快照导入（幂等保护）`);
    return;
  }

  const raw = JSON.parse(readFileSync(filePath, "utf8")) as {
    tables: Record<string, Array<Record<string, unknown>>>;
  };
  const dmmfModels = (prisma as unknown as { _runtimeDataModel: { models: Record<string, DmmfModel> } })._runtimeDataModel.models;

  await prisma.$transaction(
    async (tx) => {
      const txClient = tx as unknown as Record<string, { createMany: (args: { data: unknown[] }) => Promise<unknown> }>;
      // 清理 initdb 默认分类种子（空库状态下无业务资源引用）
      await tx.$executeRawUnsafe(`TRUNCATE TABLE "categories" RESTART IDENTITY CASCADE`);
      for (const model of SNAPSHOT_MODEL_ORDER) {
        const rows = raw.tables[model] ?? [];
        const meta = dmmfModels[Object.keys(dmmfModels).find((k) => k.toLowerCase() === model.toLowerCase()) ?? ""];
        const fieldTypeByName = new Map((meta?.fields ?? []).map((f) => [f.name, f.type]));
        const mapped = rows.map((row) => {
          const out: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(row)) {
            out[k] = decodeValue(v, fieldTypeByName.get(k) ?? "");
          }
          return out;
        });
        if (mapped.length === 0) {
          console.log(`[import] ${model}: 0 行，跳过`);
          continue;
        }
        for (let i = 0; i < mapped.length; i += 200) {
          await txClient[model]!.createMany({ data: mapped.slice(i, i + 200) });
        }
        console.log(`[import] ${model}: 导入 ${mapped.length} 行`);
      }
    },
    { timeout: 120_000, maxWait: 10_000 },
  );

  await resetSequences();
  const count = await prisma.asset.count();
  console.log(`[import] 导入完成，当前 assets 总数：${count}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
