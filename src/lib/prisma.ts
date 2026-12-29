import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma = globalForPrisma.prisma ?? new PrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

// B4-04 示例以 JSON number 表达 asset_id；JS Number 在 2^53 内安全。
export function toJsonId(value: bigint): number {
  return Number(value);
}
