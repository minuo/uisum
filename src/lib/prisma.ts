import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

// 本地 PGlite 无独立连接池进程，限制每个 Prisma 实例默认最多 5 条连接（可用 PRISMA_CONNECTION_LIMIT 覆盖），
// 避免 Prisma 默认按 CPU 核数放大池子、叠加 Web/Worker 后占满 PGlite socket 连接上限。
function resolveDatabaseUrl(): string | undefined {
  const raw = process.env.DATABASE_URL;
  if (!raw || raw.includes("connection_limit=")) return raw;
  const limit = (process.env.PRISMA_CONNECTION_LIMIT ?? "5").trim();
  if (!/^\d+$/.test(limit) || Number(limit) < 1) return raw;
  return `${raw}${raw.includes("?") ? "&" : "?"}connection_limit=${limit}`;
}

const url = resolveDatabaseUrl();
export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient(url ? { datasources: { db: { url } } } : undefined);

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

// B4-04 示例以 JSON number 表达 asset_id；JS Number 在 2^53 内安全。
export function toJsonId(value: bigint): number {
  return Number(value);
}
