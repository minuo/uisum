/**
 * 本地无 Docker PostgreSQL（PGlite + PG Wire Protocol）
 * 用法：pnpm db:local
 *
 * 仅用于本机开发/验证：把 db/schema.sql 跑在持久化 PGlite 实例上，
 * 并在 127.0.0.1:5432 暴露标准 PostgreSQL 协议给 Prisma / psql 连接。
 * 生产仍使用托管 PostgreSQL 16，不使用本脚本。
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const root = process.cwd();
const dataDir = path.join(root, ".data", "pgdata");
const ddlPath = path.join(root, "db", "schema.sql");
const port = Number(process.env.LOCAL_PG_PORT ?? 5432);

async function main(): Promise<void> {
  mkdirSync(dataDir, { recursive: true });
  const db = await PGlite.create({ dataDir, extensions: { pg_trgm } });

  const { rows } = await db.query<{ exists: boolean }>(
    "SELECT to_regclass('public.assets') IS NOT NULL AS exists"
  );
  if (!rows[0]?.exists) {
    console.log("[local-pg] 首次启动，执行 db/schema.sql ...");
    await db.exec(readFileSync(ddlPath, "utf8"));
    console.log("[local-pg] DDL 执行完成");
  } else {
    console.log("[local-pg] 表已存在，跳过 DDL");
  }

  // 分类种子幂等补齐：保证全新环境或旧库缺分类时开箱可用。
  const seedPath = path.join(root, "db", "seed-categories.sql");
  // 幂等增量迁移（与 db:upgrade 保持一致，重启 db:local 自动补齐新增表）
  const migrationsDir = path.join(root, "db", "migrations");
  if (existsSync(migrationsDir)) {
    const { readdirSync } = await import("node:fs");
    for (const f of readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort()) {
      await db.exec(readFileSync(path.join(migrationsDir, f), "utf8"));
    }
    console.log("[local-pg] 增量迁移已同步");
  }

  if (existsSync(seedPath)) {
    await db.exec(readFileSync(seedPath, "utf8"));
    console.log("[local-pg] 分类种子已同步");
  }

  // 本地无连接池中间件，Web/Worker/CLI 各自持有 Prisma 连接池；默认上限调到 50 防 idle 占满导致新连接挂起。
  const maxConnections = Number(process.env.LOCAL_PG_MAX_CONNECTIONS ?? 50);
  const server = new PGLiteSocketServer({ db, port, host: "127.0.0.1", maxConnections });
  await server.start();
  console.log(`[local-pg] 就绪：postgresql://postgres:postgres@127.0.0.1:${port}/postgres?schema=public`);

  const shutdown = async () => {
    await server.stop();
    await db.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error) => {
  console.error("[local-pg] 启动失败：", error);
  process.exit(1);
});
