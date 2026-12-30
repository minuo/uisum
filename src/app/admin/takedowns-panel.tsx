"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import { adminHttpErrorMessage, readAdminJson } from "@/lib/admin-client-error";

interface Ticket {
  id: number;
  asset_id: number | null;
  asset_slug: string | null;
  asset_title: string | null;
  asset_status: string | null;
  target_url: string;
  complainant_name: string;
  complainant_email: string;
  reason_code: string;
  description: string;
  evidence_url: string | null;
  status: string;
  admin_note: string | null;
  created_at: string;
  resolved_at: string | null;
}

const STATUS_LABEL: Record<string, string> = { pending: "待处理", actioned: "已下架结案", rejected: "已驳回" };
const REASON_LABEL: Record<string, string> = { copyright: "著作权", trademark: "商标权", patent: "专利权", privacy: "隐私/涉密", other: "其他" };
const ASSET_STATUS_LABEL: Record<string, string> = { published: "已上架", unpublished: "已下架", rejected: "已退回", draft: "草稿", reviewed: "待审核" };

export function TakedownsPanel({ onAssetsChanged }: { onAssetsChanged?: () => void }) {
  const [statusFilter, setStatusFilter] = useState<"all" | "pending" | "actioned" | "rejected">("pending");
  const [items, setItems] = useState<Ticket[]>([]);
  const [counts, setCounts] = useState({ pending: 0, actioned: 0, rejected: 0, total: 0 });
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "warn" | "err"; text: string } | null>(null);
  const [actionModal, setActionModal] = useState<{ ticket: Ticket; action: "takedown" | "reject" } | null>(null);
  const [note, setNote] = useState("");

  const load = useCallback(async (st = statusFilter) => {
    try {
      const res = await fetch(`/api/admin/takedowns/?status=${st}`, { credentials: "same-origin" });
      const data = await readAdminJson(res);
      if (!res.ok) throw new Error(adminHttpErrorMessage(res, data));
      setItems((data.items as Ticket[] | undefined) ?? []);
      setCounts((data.counts as { pending: number; actioned: number; rejected: number; total: number } | undefined) ?? { pending: 0, actioned: 0, rejected: 0, total: 0 });
    } catch (e) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : "加载失败" });
    }
  }, [statusFilter]);

  useEffect(() => { void load(statusFilter); }, [statusFilter, load]);

  async function submitAction() {
    if (!actionModal) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/admin/takedowns/${actionModal.ticket.id}/`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: actionModal.action, note: note || undefined }),
      });
      const data = await readAdminJson(res);
      if (!res.ok) throw new Error(adminHttpErrorMessage(res, data));
      if (actionModal.action === "takedown") {
        if (data.queued === false && data.unpublished) {
          setMsg({ type: "warn", text: `工单 #${data.id} 已结案，资源已下架并写入待同步事件（pending），补偿任务会自动刷新缓存。` });
        } else {
          setMsg({
            type: "ok",
            text: data.unpublished
              ? `工单 #${data.id} 已结案，关联资源已立即下架并从前台移除。`
              : `工单 #${data.id} 已结案（关联资源此前未处于上架状态，无需重复下架）。`,
          });
        }
        onAssetsChanged?.();
      } else {
        setMsg({ type: "ok", text: `工单 #${data.id} 已标记为驳回。` });
      }
      setActionModal(null);
      setNote("");
      await load(statusFilter);
    } catch (e) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : "操作异常" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="adm-card">
      <div className="adm-card-head">
        <div>
          <h2>侵权投诉与快速下架工单</h2>
          <p className="adm-card-sub">公开表单提交后直达此处；点击「下架并结案」会立即下架关联已上架资源（写 ASSET_UNPUBLISHED 事件、移出 sitemap、拒绝下载）并将工单标记结案。</p>
        </div>
        <button type="button" className="adm-btn" onClick={() => void load(statusFilter)} disabled={busy}>刷新</button>
      </div>

      {msg && (
        <div className={`adm-msg adm-msg-${msg.type}`}>
          <span>{msg.text}</span>
          <button type="button" className="adm-msg-close" onClick={() => setMsg(null)}>×</button>
        </div>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 16 }}>
        {([
          ["pending", `待处理 (${counts.pending})`],
          ["actioned", `已下架结案 (${counts.actioned})`],
          ["rejected", `已驳回 (${counts.rejected})`],
          ["all", `全部 (${counts.total})`],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={`adm-btn adm-btn-sm${statusFilter === key ? " adm-btn-primary" : ""}`}
            onClick={() => setStatusFilter(key)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr>
              <th>编号</th>
              <th>投诉目标 / 关联资源</th>
              <th>类型</th>
              <th>投诉人</th>
              <th>状态</th>
              <th>提交时间</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {items.map((t) => (
              <Fragment key={t.id}>
                <tr className="adm-row">
                  <td className="adm-mono">#{t.id}</td>
                  <td>
                    <div className="adm-mono" style={{ fontSize: 12 }}>{t.target_url}</div>
                    {t.asset_slug ? (
                      <div style={{ marginTop: 4, fontSize: 12 }}>
                        <a href={`/assets/${t.asset_slug}/`} target="_blank" rel="noreferrer" style={{ color: "#009438" }}>
                          {t.asset_title ?? t.asset_slug}
                        </a>{" "}
                        <span className="adm-muted">（当前：{ASSET_STATUS_LABEL[t.asset_status ?? ""] ?? t.asset_status ?? "未知"}）</span>
                      </div>
                    ) : (
                      <div className="adm-muted" style={{ marginTop: 4, fontSize: 12 }}>未匹配到库内资源（可能是外部链接）</div>
                    )}
                  </td>
                  <td><span className="adm-badge adm-b-reviewed">{REASON_LABEL[t.reason_code] ?? t.reason_code}</span></td>
                  <td>
                    <div>{t.complainant_name}</div>
                    <div className="adm-muted" style={{ fontSize: 12 }}>{t.complainant_email}</div>
                  </td>
                  <td>
                    <span className={`adm-badge ${t.status === "pending" ? "adm-b-pending" : t.status === "actioned" ? "adm-b-published" : "adm-b-rejected"}`}>
                      {STATUS_LABEL[t.status] ?? t.status}
                    </span>
                  </td>
                  <td className="adm-muted" style={{ fontSize: 12 }}>{new Date(t.created_at).toLocaleString("zh-CN")}</td>
                  <td>
                    <div className="adm-actions">
                      <button type="button" className="adm-btn adm-btn-sm" onClick={() => setExpandedId(expandedId === t.id ? null : t.id)}>
                        {expandedId === t.id ? "收起" : "详情"}
                      </button>
                      {t.status !== "actioned" && (
                        <button
                          type="button"
                          className="adm-btn adm-btn-danger adm-btn-sm"
                          disabled={busy}
                          onClick={() => { setNote(""); setActionModal({ ticket: t, action: "takedown" }); }}
                        >
                          下架并结案
                        </button>
                      )}
                      {t.status !== "rejected" && (
                        <button
                          type="button"
                          className="adm-btn adm-btn-sm"
                          disabled={busy}
                          onClick={() => { setNote(""); setActionModal({ ticket: t, action: "reject" }); }}
                        >
                          驳回
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
                {expandedId === t.id && (
                  <tr key={`${t.id}-detail`} className="adm-detail-row">
                    <td colSpan={7}>
                      <div className="adm-detail-panel" style={{ padding: 12 }}>
                        <p><strong>完整投诉说明：</strong></p>
                        <p style={{ whiteSpace: "pre-wrap", marginTop: 4 }}>{t.description}</p>
                        {t.evidence_url && (
                          <p style={{ marginTop: 8 }}>权属证明：<a href={t.evidence_url} target="_blank" rel="noreferrer noopener" style={{ color: "#009438" }}>{t.evidence_url} ↗</a></p>
                        )}
                        {t.admin_note && <p style={{ marginTop: 8 }}><strong>处理备注：</strong>{t.admin_note}（{t.resolved_at ? new Date(t.resolved_at).toLocaleString("zh-CN") : ""}）</p>}
                        <p style={{ marginTop: 8 }}>
                          <a href={`/legal/takedown/?target=${encodeURIComponent(t.target_url)}`} target="_blank" rel="noreferrer" style={{ fontSize: 12, color: "#009438" }}>查看公开投诉页 ↗</a>
                        </p>
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
            {items.length === 0 && (
              <tr><td colSpan={7} className="adm-muted" style={{ padding: 24, textAlign: "center" }}>当前筛选条件下暂无投诉工单</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {actionModal && (
        <div className="adm-modal-mask" onClick={() => !busy && setActionModal(null)}>
          <div className="adm-modal" onClick={(e) => e.stopPropagation()}>
            <div className="adm-modal-head">
              <h3>{actionModal.action === "takedown" ? `下架资源并结案工单 #${actionModal.ticket.id}` : `驳回工单 #${actionModal.ticket.id}`}</h3>
              <button type="button" className="adm-msg-close" onClick={() => setActionModal(null)}>×</button>
            </div>
            {actionModal.action === "takedown" ? (
              <p className="adm-muted" style={{ fontSize: 13, marginBottom: 12 }}>
                {actionModal.ticket.asset_status === "published"
                  ? `将把「${actionModal.ticket.asset_title}」立即下架（sitemap 与下载闸门同步失效）。`
                  : "关联资源当前未在上架状态（或工单未关联到库内资源），确认后仅将工单标记为已处理结案。"}
              </p>
            ) : (
              <p className="adm-muted" style={{ fontSize: 13, marginBottom: 12 }}>驳回后工单状态变为已驳回，不会下架任何资源。</p>
            )}
            <div className="adm-field">
              <label>处理备注（建议填写核实依据，留存审核记录）</label>
              <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder={actionModal.action === "takedown" ? "例如：核实为权利人原创，先行下架处理" : "例如：投诉方未能提供权属证明，驳回"} />
            </div>
            <div className="adm-modal-actions">
              <button type="button" className="adm-btn" disabled={busy} onClick={() => setActionModal(null)}>取消</button>
              <button
                type="button"
                className={`adm-btn ${actionModal.action === "takedown" ? "adm-btn-danger" : "adm-btn-primary"}`}
                disabled={busy}
                onClick={() => void submitAction()}
              >
                {busy ? "处理中…" : "确认执行"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
