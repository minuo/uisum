import { createHmac, createHash, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { env, publicAssetUrl } from "./env";

export type BucketKind = "private" | "public";

export interface SignedLocation {
  url: string;
  storageKey: string;
  bucketKind: BucketKind;
}

function safeKey(key: string): string {
  const normalized = path.posix.normalize(key);
  if (normalized.startsWith("/") || normalized.includes("..") || normalized.includes("\\")) {
    throw new Error("INVALID_STORAGE_KEY");
  }
  return normalized;
}

function localFilePath(key: string, bucketKind: BucketKind): string {
  return path.join(env.STORAGE_LOCAL_DIR, bucketKind, safeKey(key));
}

export function signLocalToken(key: string, expiresAt: number): string {
  return createHmac("sha256", env.SIGNING_SECRET).update(`${key}:${expiresAt}`).digest("hex");
}

export function verifyLocalToken(key: string, expiresAt: number, signature: string): boolean {
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now()) return false;
  const expected = signLocalToken(key, expiresAt);
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(signature, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

// 本地开发私有桶签名 URL；生产由 S3 兼容对象存储 SigV4 预签名替代。
export function signLocalPrivateUrl(key: string, expiresSec = 600): string {
  const expiresAt = Date.now() + expiresSec * 1000;
  const sig = signLocalToken(key, expiresAt);
  return `${env.PUBLIC_BASE_URL.replace(/\/$/, "")}/api/blobs/private/?key=${encodeURIComponent(key)}&exp=${expiresAt}&sig=${sig}`;
}

// 纯 crypto 实现 S3 SigV4 预签名（OSS/COS/R2 path-style），不引入 AWS SDK。
function signS3Url(key: string, bucket: string, expiresSec: number): string {
  const endpoint = env.S3_ENDPOINT.replace(/\/$/, "");
  const endpointUrl = new URL(endpoint);
  const encodedKey = safeKey(key).split("/").map(encodeURIComponent).join("/");
  const canonicalUri = `/${bucket}/${encodedKey}`;
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const scope = `${dateStamp}/${env.S3_REGION}/s3/aws4_request`;
  const credential = `${env.S3_ACCESS_KEY_ID}/${scope}`;
  const canonicalQuery = [
    `X-Amz-Algorithm=AWS4-HMAC-SHA256`,
    `X-Amz-Credential=${encodeURIComponent(credential)}`,
    `X-Amz-Date=${amzDate}`,
    `X-Amz-Expires=${expiresSec}`,
    `X-Amz-SignedHeaders=host`,
  ].join("&");
  const canonicalRequest = `GET\n${canonicalUri}\n${canonicalQuery}\nhost:${endpointUrl.host}\n\nhost`;
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${createHash("sha256").update(canonicalRequest).digest("hex")}`;
  const hmac = (data: string, secret: string | Buffer) => createHmac("sha256", secret).update(data).digest();
  const kDate = hmac(dateStamp, `AWS4${env.S3_SECRET_ACCESS_KEY}`);
  const kRegion = hmac(env.S3_REGION, kDate);
  const kService = hmac("s3", kRegion);
  const kSigning = hmac("aws4_request", kService);
  const signature = createHmac("sha256", kSigning).update(stringToSign).digest("hex");
  return `${endpoint}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

export async function putObject(key: string, data: Buffer, bucketKind: BucketKind): Promise<void> {
  if (env.STORAGE_DRIVER === "local") {
    const file = localFilePath(key, bucketKind);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, data);
  }
}

export async function readLocalObject(key: string, bucketKind: BucketKind): Promise<Buffer> {
  return readFile(localFilePath(key, bucketKind));
}

export function signUrl(key: string, bucketKind: BucketKind, expiresSec = 600): SignedLocation {
  // 公开预览产物永远走公开/CDN 域名直链（长缓存），不走签名 URL。
  if (bucketKind === "public") {
    const previewPath = `/preview/${safeKey(key).split("/").map(encodeURIComponent).join("/")}`;
    return { url: publicAssetUrl(previewPath), storageKey: key, bucketKind };
  }
  if (env.STORAGE_DRIVER === "s3") {
    const bucket = env.S3_BUCKET_PRIVATE;
    if (!bucket || !env.S3_ENDPOINT) throw new Error("SIGNING_FAILED");
    return {
      url: signS3Url(key, bucket, expiresSec),
      storageKey: key,
      bucketKind,
    };
  }
  return { url: signLocalPrivateUrl(key, expiresSec), storageKey: key, bucketKind };
}
