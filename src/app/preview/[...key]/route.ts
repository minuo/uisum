import { NextResponse } from "next/server";
import { readLocalObject } from "@/lib/storage";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

const MIME: Record<string, string> = {
  webp: "image/webp",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  pdf: "application/pdf",
};

// 本地开发公开预览产物；生产由 CDN.BASE_URL 直接服务，带长缓存。
export async function GET(_request: Request, context: { params: Promise<{ key: string[] }> }) {
  if (env.STORAGE_DRIVER !== "local") {
    return new NextResponse(null, { status: 404 });
  }
  const { key } = await context.params;
  const storageKey = key.map(decodeURIComponent).join("/");
  const ext = storageKey.split(".").pop()?.toLowerCase() ?? "";
  try {
    const data = await readLocalObject(storageKey, "public");
    return new NextResponse(new Uint8Array(data), {
      status: 200,
      headers: {
        "Content-Type": MIME[ext] ?? "application/octet-stream",
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    });
  } catch {
    return new NextResponse(null, { status: 404 });
  }
}
