/**
 * 增量 SQL 迁移执行器（不依赖 psql，本地 PGlite / 托管 PG 通用）
 * 读取 db/migrations/*.sql（按文件名排序），逐条通过 Prisma 执行。
 * SQL 文件自身须保持幂等（IF NOT EXISTS），且不要包含带分号的函数体。
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import "../lib/env";
import { prisma } from "../lib/prisma";

async function main(): Promise<void> {
  const dir = path.join(process.cwd(), "db", "migrations");
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    const raw = readFileSync(path.join(dir, file), "utf8");
    const statements = raw
      .split(/;\s*(?:\n|$)/)
      .map((s) => s.replace(/--[^\n]*/g, "").trim())
      .filter(Boolean);
    for (const stmt of statements) {
      await prisma.$executeRawUnsafe(stmt);
    }
    console.log(`[migrate] applied ${file} (${statements.length} statements)`);
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
