/**
 * 幂等同步分类种子（读取 db/seed-categories.sql，不依赖 psql）
 * 用法：pnpm db:seed
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import "../lib/env";
import { prisma } from "../lib/prisma";

async function main(): Promise<void> {
  const sql = readFileSync(path.join(process.cwd(), "db", "seed-categories.sql"), "utf8");
  const statements = sql
    .split(/;\s*\n/)
    .map((s) => s.replace(/--[^\n]*/g, "").trim())
    .filter(Boolean);
  for (const stmt of statements) {
    await prisma.$executeRawUnsafe(stmt);
  }
  const count = await prisma.category.count();
  console.log(`[seed] 分类种子已同步，当前分类总数：${count}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
