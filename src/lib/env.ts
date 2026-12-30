import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";

// 独立 Worker / 脚本由 tsx 直接运行，不经过 Next.js 的 .env.local 加载；此处补齐且不覆盖已有环境变量。
for (const file of [".env", ".env.local"]) {
  const full = path.join(process.cwd(), file);
  if (!existsSync(full)) continue;
  for (const line of readFileSync(full, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m || !m[1]) continue;
    if (process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2]?.replace(/^["']|["']$/g, "") ?? "";
  }
}

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  PUBLIC_BASE_URL: z.string().url().default("http://localhost:3000"),
  CDN_BASE_URL: z.string().default(""),
  CDN_PURGE_ENDPOINT: z.string().default(""),
  CDN_PURGE_TOKEN: z.string().default(""),
  STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
  STORAGE_LOCAL_DIR: z.string().default("./.data/storage"),
  S3_ENDPOINT: z.string().default(""),
  S3_REGION: z.string().default("auto"),
  S3_BUCKET_PRIVATE: z.string().default(""),
  S3_BUCKET_PUBLIC: z.string().default(""),
  S3_ACCESS_KEY_ID: z.string().default(""),
  S3_SECRET_ACCESS_KEY: z.string().default(""),
  SIGNING_SECRET: z.string().min(16).default("local-dev-signing-secret-change-me"),
  IP_HASH_SALT: z.string().min(16).default("local-dev-ip-salt-change-me"),
  ADMIN_API_TOKEN: z.string().min(8).default("local-dev-admin-token"),
  ADMIN_CSRF_TOKEN: z.string().min(8).default("local-dev-csrf-token"),
  ADMIN_IP_ALLOWLIST: z.string().default("127.0.0.1,::1"),
  MAX_BUNDLE_BYTES: z.coerce.number().int().default(52428800),
  AFFILIATE_CHANNELS: z.string().default(""),
});

// 环境变量在模块加载时解析一次；缺失必填项立即失败，不静默降级。
export const env = schema.parse(process.env);

export function publicAssetUrl(path: string): string {
  const base = env.CDN_BASE_URL.replace(/\/$/, "");
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return base ? `${base}${normalized}` : `${env.PUBLIC_BASE_URL.replace(/\/$/, "")}${normalized}`;
}
