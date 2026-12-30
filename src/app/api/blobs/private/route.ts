import { NextResponse } from "next/server";
import { readLocalObject, verifyLocalToken } from "@/lib/storage";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

// 本地开发的私有桶签名端点；生产切 S3/OSS/COS 原生预签名 URL，不走此路由。
export async function GET(request: Request) {
  const url = new URL(request.url);
  const key = url.searchParams.get("key") ?? "";
  const exp = Number(url.searchParams.get("exp") ?? "0");
  const sig = url.searchParams.get("sig") ?? "";

  if (env.STORAGE_DRIVER !== "local" || !key || !verifyLocalToken(key, exp, sig)) {
    return NextResponse.json({ error: { code: "INVALID_SIGNATURE", message: "签名无效或已过期" } }, {
      status: 403,
      headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" },
    });
  }

  try {
    const data = await readLocalObject(key, "private");
    const rawName = url.searchParams.get("filename") ?? "";
    const filename = /^[A-Za-z0-9._-]{1,120}$/.test(rawName) ? rawName : (key.split("/").pop() ?? "download");
    return new NextResponse(new Uint8Array(data), {
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex, nofollow",
      },
    });
  } catch {
    return NextResponse.json({ error: { code: "BLOB_NOT_FOUND", message: "文件不存在" } }, { status: 404 });
  }
}
