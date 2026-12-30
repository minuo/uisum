"use client";

import { useState, type FormEvent } from "react";

const REASONS = [
  { value: "copyright", label: "著作权（原创图纸/模型被盗用）" },
  { value: "trademark", label: "商标权（未经授权使用品牌标识）" },
  { value: "patent", label: "专利权（涉嫌侵犯有效专利）" },
  { value: "privacy", label: "隐私/涉密信息（包含敏感或内部图纸）" },
  { value: "other", label: "其他合法权益受损" },
];

export function TakedownForm({ initialTarget }: { initialTarget?: string }) {
  const [targetUrl, setTargetUrl] = useState(initialTarget ?? "");
  const [reasonCode, setReasonCode] = useState("copyright");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [evidenceUrl, setEvidenceUrl] = useState("");
  const [description, setDescription] = useState("");
  const [website, setWebsite] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ticketId, setTicketId] = useState<number | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/takedown/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target_url: targetUrl,
          reason_code: reasonCode,
          complainant_name: name,
          complainant_email: email,
          evidence_url: evidenceUrl || undefined,
          description,
          website,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error?.message ?? "提交失败，请稍后重试");
      }
      setTicketId(typeof data?.ticket_id === "number" ? data.ticket_id : 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "网络异常，请稍后重试");
    } finally {
      setBusy(false);
    }
  }

  if (ticketId !== null) {
    return (
      <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-5 text-sm text-emerald-900" role="status">
        <div className="text-base font-semibold">投诉已受理</div>
        <p className="mt-2">
          {ticketId > 0 ? <>受理编号：<strong className="font-mono">#{ticketId}</strong>（请妥善保存此编号）。</> : "我们已收到您的请求。"}
          管理后台已生成待处理工单，我们将在 <strong>48 小时内</strong>完成初审；对权利关系明确、材料充分的投诉，将先行下架相关资源再与您核实细节。
        </p>
        <button
          type="button"
          className="mt-4 rounded border border-emerald-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-emerald-100"
          onClick={() => {
            setTicketId(null);
            setDescription("");
            setEvidenceUrl("");
          }}
        >
          提交另一条投诉
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4 rounded-lg border border-slate-200 bg-slate-50 p-5">
      {/* 蜜罐字段：对真人不可见 */}
      <div aria-hidden="true" style={{ position: "absolute", left: "-9999px", top: 0 }}>
        <label htmlFor="td-website">网站</label>
        <input id="td-website" value={website} onChange={(e) => setWebsite(e.target.value)} tabIndex={-1} autoComplete="off" />
      </div>

      <div>
        <label htmlFor="td-target" className="mb-1 block text-xs font-semibold text-slate-700">涉嫌侵权的资源地址或 slug *</label>
        <input
          id="td-target"
          required
          value={targetUrl}
          onChange={(e) => setTargetUrl(e.target.value)}
          placeholder="例如：https://…/assets/xxx/ 或资源 slug"
          className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm"
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="td-reason" className="mb-1 block text-xs font-semibold text-slate-700">投诉类型 *</label>
          <select
            id="td-reason"
            value={reasonCode}
            onChange={(e) => setReasonCode(e.target.value)}
            className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            {REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="td-name" className="mb-1 block text-xs font-semibold text-slate-700">您的姓名 / 机构名称 *</label>
          <input
            id="td-name"
            required
            minLength={2}
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm"
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="td-email" className="mb-1 block text-xs font-semibold text-slate-700">联系邮箱（用于反馈处理结果）*</label>
          <input
            id="td-email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label htmlFor="td-evidence" className="mb-1 block text-xs font-semibold text-slate-700">权属证明链接（可选，http/https）</label>
          <input
            id="td-evidence"
            type="url"
            value={evidenceUrl}
            onChange={(e) => setEvidenceUrl(e.target.value)}
            placeholder="原始作品链接、登记证书链接等"
            className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm"
          />
        </div>
      </div>

      <div>
        <label htmlFor="td-desc" className="mb-1 block text-xs font-semibold text-slate-700">
          侵权情况说明 * <span className="font-normal text-slate-400">（至少 20 字，请说明原作品来源、发布时间、具体侵权点）</span>
        </label>
        <textarea
          id="td-desc"
          required
          minLength={20}
          maxLength={2000}
          rows={5}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm"
          placeholder="请具体描述权属依据与被侵权内容，以便我们快速核实并先行下架。"
        />
      </div>

      {error && <div role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}

      <button
        type="submit"
        disabled={busy}
        className="rounded bg-slate-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
      >
        {busy ? "正在提交…" : "提交侵权投诉"}
      </button>
      <p className="text-xs text-slate-500">提交即表示您承诺所填信息真实有效，并同意我们仅为处理本次投诉之目的使用您的联系方式。</p>
    </form>
  );
}
