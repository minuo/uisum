"use client";

import { useState } from "react";

interface Props {
  assetId: number;
  variantName: string;
  format: string;
  sizeLabel: string;
}

// 签名 URL 绝不落首屏 HTML：点击后调下载闸门 JSON API，再跳转短时签名 URL 触发浏览器下载。
export function DownloadButton({ assetId, variantName, format, sizeLabel }: Props) {
  const [state, setState] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [note, setNote] = useState("");

  async function handleClick() {
    if (state === "loading") return;
    setState("loading");
    setNote("正在签发下载凭证…");
    try {
      const res = await fetch(
        `/api/assets/${assetId}/download/?variant=${encodeURIComponent(variantName)}`,
        { credentials: "same-origin", cache: "no-store" },
      );
      const data = (await res.json()) as {
        download_url?: string;
        filename?: string;
        error?: { message?: string };
      };
      if (!res.ok || !data.download_url) {
        throw new Error(data.error?.message ?? `请求失败（HTTP ${res.status}）`);
      }
      setState("done");
      setNote(`已开始下载 ${data.filename ?? ""}（链接 10 分钟内有效）`);
      window.location.assign(data.download_url);
    } catch (e) {
      setState("error");
      setNote(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="space-y-1">
      <button
        type="button"
        onClick={handleClick}
        disabled={state === "loading"}
        className="flex w-full items-center justify-between rounded border border-slate-200 px-3 py-2 text-left text-sm hover:border-slate-400 hover:bg-slate-50 disabled:opacity-60"
      >
        <span className="font-medium uppercase">{state === "loading" ? "准备中…" : `下载 ${format}`}</span>
        <span className="text-xs text-slate-500">{sizeLabel}</span>
      </button>
      {note && (
        <p className={`text-xs ${state === "error" ? "text-red-600" : "text-slate-500"}`} role={state === "error" ? "alert" : "status"}>
          {note}
        </p>
      )}
    </div>
  );
}
