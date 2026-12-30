"use client";

import { useState } from "react";
import { IconDownload } from "@/components/icons";

interface Props {
  assetId: number;
  variantName: string;
  format: string;
  sizeLabel: string;
  primary?: boolean;
}

// 签名 URL 绝不落首屏 HTML：点击后调下载闸门 JSON API，再跳转短时签名 URL 触发浏览器下载。
export function DownloadButton({ assetId, variantName, format, sizeLabel, primary = false }: Props) {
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
    <div className="space-y-1.5">
      <button
        type="button"
        onClick={handleClick}
        disabled={state === "loading"}
        className={
          primary
            ? "flex w-full items-center justify-between rounded-xl bg-brand px-4 py-3 text-left text-white shadow-sm shadow-brand/25 transition hover:bg-brand-hover disabled:opacity-60"
            : "flex w-full items-center justify-between rounded-xl border border-[#e8eaee] bg-white px-4 py-2.5 text-left text-[#3c4048] transition hover:border-brand/40 hover:bg-brand-soft/30 hover:text-brand disabled:opacity-60"
        }
      >
        <span className="flex items-center gap-2 text-sm font-semibold">
          <IconDownload className="h-4 w-4" />
          <span>{state === "loading" ? "准备中…" : `下载 ${format.toUpperCase()}`}</span>
        </span>
        <span className={`text-xs ${primary ? "text-white/85" : "text-[#8a9099]"}`}>{sizeLabel}</span>
      </button>
      {note && (
        <p className={`text-xs leading-relaxed ${state === "error" ? "text-red-600" : "text-[#6b7280]"}`} role={state === "error" ? "alert" : "status"}>
          {note}
        </p>
      )}
    </div>
  );
}
