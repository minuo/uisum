"use client";

import { useCallback, useEffect, useState } from "react";
import type { AdminDashboardStats } from "@/lib/admin-stats";
import { adminHttpErrorMessage, readAdminJson } from "@/lib/admin-client-error";

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function TrendChart({ data }: { data: AdminDashboardStats["daily"] }) {
  const width = 760;
  const height = 230;
  const padLeft = 34;
  const padRight = 12;
  const padTop = 16;
  const padBottom = 30;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const maxVal = Math.max(1, ...data.flatMap((d) => [d.downloads, d.clicks]));
  const step = plotW / Math.max(data.length, 1);
  const barW = Math.min(14, step * 0.32);
  const y = (v: number) => padTop + plotH - (v / maxVal) * plotH;

  return (
    <div style={{ overflowX: "auto" }}>
      <svg viewBox={`0 0 ${width} ${height}`} style={{ width: "100%", minWidth: 520, height: "auto", display: "block" }} role="img" aria-label="近 14 天下载签发与联盟点击趋势">
        {[0, 0.5, 1].map((r) => {
          const yy = padTop + plotH * (1 - r);
          return (
            <g key={r}>
              <line x1={padLeft} x2={width - padRight} y1={yy} y2={yy} stroke="#e2e8f0" strokeDasharray={r === 0 ? undefined : "3 3"} />
              <text x={padLeft - 6} y={yy + 4} textAnchor="end" fontSize="10" fill="#94a3b8">{Math.round(maxVal * r)}</text>
            </g>
          );
        })}
        {data.map((d, i) => {
          const cx = padLeft + step * i + step / 2;
          const dlH = d.downloads > 0 ? Math.max(2, padTop + plotH - y(d.downloads)) : 0;
          const ckH = d.clicks > 0 ? Math.max(2, padTop + plotH - y(d.clicks)) : 0;
          return (
            <g key={d.date}>
              <rect x={cx - barW - 1} y={y(d.downloads)} width={barW} height={dlH} rx={2} fill="#00ae42">
                <title>{`${d.date} 下载签发：${d.downloads}`}</title>
              </rect>
              <rect x={cx + 1} y={y(d.clicks)} width={barW} height={ckH} rx={2} fill="#10b981">
                <title>{`${d.date} 联盟点击：${d.clicks}`}</title>
              </rect>
              {(i % 2 === 0 || i === data.length - 1) && (
                <text x={cx} y={height - 10} textAnchor="middle" fontSize="10" fill="#64748b">{d.date.slice(5)}</text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function StatsPanel() {
  const [data, setData] = useState<AdminDashboardStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/stats/", { credentials: "same-origin", cache: "no-store" });
      const body = await readAdminJson(res);
      if (!res.ok) throw new Error(adminHttpErrorMessage(res, body));
      setData(body as AdminDashboardStats);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const published = data?.assets_by_status.published ?? 0;
  const reviewed = data?.assets_by_status.reviewed ?? 0;
  const outboxIssue = data ? data.outbox.pending + data.outbox.processing + data.outbox.failed : 0;
  const totalDownloads = data?.downloads.total ?? 0;
  const maxFormatDl = Math.max(1, ...(data?.format_breakdown.map((f) => f.downloads) ?? [1]));

  return (
    <div>
      <div className="adm-stats" style={{ marginBottom: 16 }}>
        <div className="adm-stat"><div className="adm-stat-num">{published}</div><div className="adm-stat-label">已上架资源</div></div>
        <div className="adm-stat"><div className="adm-stat-num">{data?.downloads.last_7d ?? 0}</div><div className="adm-stat-label">近 7 天下载签发</div></div>
        <div className="adm-stat"><div className="adm-stat-num">{totalDownloads}</div><div className="adm-stat-label">累计下载签发</div></div>
        <div className="adm-stat"><div className="adm-stat-num">{data?.downloads.unique_subjects_30d ?? 0}</div><div className="adm-stat-label">近 30 天独立下载主体</div></div>
        <div className="adm-stat"><div className="adm-stat-num">{data?.affiliate.total_clicks ?? 0}</div><div className="adm-stat-label">联盟出站点击（累计）</div></div>
        <div className="adm-stat"><div className={`adm-stat-num ${outboxIssue + reviewed + (data?.takedowns_pending ?? 0) > 0 ? "adm-stat-danger" : ""}`} style={outboxIssue + reviewed + (data?.takedowns_pending ?? 0) > 0 ? { color: "#b45309" } : undefined}>{outboxIssue + reviewed + (data?.takedowns_pending ?? 0)}</div><div className="adm-stat-label">待办：同步异常/待审/工单</div></div>
      </div>

      <div className="adm-card">
        <div className="adm-card-head">
          <div>
            <h2>近 14 天运营趋势</h2>
            <p className="adm-card-sub">按 UTC 日期分桶；下载签发以签发凭证并写 download_logs 计，联盟点击按 /go/ 302 跳转折入计</p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <span style={{ fontSize: 12, color: "#475569" }}><i style={{ display: "inline-block", width: 10, height: 10, background: "#00ae42", borderRadius: 2, marginRight: 5 }} />下载签发</span>
            <span style={{ fontSize: 12, color: "#475569" }}><i style={{ display: "inline-block", width: 10, height: 10, background: "#10b981", borderRadius: 2, marginRight: 5 }} />联盟点击</span>
            <button type="button" className="adm-btn adm-btn-sm" onClick={() => void load()} disabled={loading}>{loading ? "刷新中…" : "刷新数据"}</button>
          </div>
        </div>
        {error && <div className="adm-msg adm-msg-err" style={{ marginBottom: 12 }}>{error}</div>}
        {data ? <TrendChart data={data.daily} /> : <p className="adm-muted">正在加载统计数据…</p>}
      </div>

      {data && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))", gap: 18, alignItems: "start" }}>
            <div className="adm-card" style={{ marginBottom: 0 }}>
              <div className="adm-card-head">
                <div><h2>下载格式分布</h2><p className="adm-card-sub">累计签发字节 {formatBytes(data.downloads.bytes_total)} · 近 30 天签发 {data.downloads.last_30d} 次</p></div>
              </div>
              {data.format_breakdown.length === 0 ? (
                <p className="adm-muted">暂无下载日志。</p>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {data.format_breakdown.map((f) => (
                    <div key={f.format}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 4 }}>
                        <strong>{f.format}</strong><span className="adm-muted">{f.downloads} 次</span>
                      </div>
                      <div style={{ height: 8, borderRadius: 4, background: "#f1f5f9", overflow: "hidden" }}>
                        <div style={{ width: `${Math.max(2, Math.round((f.downloads / maxFormatDl) * 100))}%`, height: "100%", background: "#00ae42" }} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="adm-card" style={{ marginBottom: 0 }}>
              <div className="adm-card-head">
                <div><h2>联盟渠道点击</h2><p className="adm-card-sub">计数存于 Redis KV（go:clicks:*），不查询业务库{data.affiliate.redis_available ? "" : "；当前 Redis 读取失败"}</p></div>
              </div>
              {data.affiliate_channels.length === 0 ? (
                <p className="adm-muted">暂无联盟渠道或点击记录。配置 AFFILIATE_CHANNELS 并产生 /go/ 跳转后显示。</p>
              ) : (
                <table className="adm-mini-table">
                  <thead><tr><th>渠道 ID</th><th>标题</th><th>近 14 天</th><th>累计点击</th></tr></thead>
                  <tbody>
                    {data.affiliate_channels.map((c) => (
                      <tr key={c.channel_id}>
                        <td className="adm-mono">{c.channel_id}</td>
                        <td>{c.title}</td>
                        <td>{c.clicks_14d}</td>
                        <td><strong>{c.total_clicks}</strong></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          <div className="adm-card" style={{ marginTop: 18 }}>
            <div className="adm-card-head">
              <div><h2>下载排行 Top 10</h2><p className="adm-card-sub">按 download_logs 签发次数汇总；待审 {reviewed} · 投诉待处理 {data.takedowns_pending} · Outbox 待同步 {outboxIssue}</p></div>
            </div>
            {data.top_assets.length === 0 ? (
              <p className="adm-muted">暂无下载记录。</p>
            ) : (
              <div className="adm-table-wrap">
                <table className="adm-table">
                  <thead><tr><th>#</th><th>资源</th><th>状态</th><th>下载签发</th><th>独立下载主体</th><th>操作</th></tr></thead>
                  <tbody>
                    {data.top_assets.map((a, i) => (
                      <tr key={a.asset_id} className="adm-row">
                        <td>{i + 1}</td>
                        <td><div className="adm-title">{a.title}</div><div className="adm-meta">{a.slug}</div></td>
                        <td><span className={`adm-badge adm-b-${a.status}`}>{a.status}</span></td>
                        <td><strong>{a.downloads}</strong></td>
                        <td>{a.unique_subjects}</td>
                        <td><a href={`/assets/${a.slug}/`} target="_blank" rel="noreferrer" style={{ color: "#00ae42", fontSize: 12 }}>查看前台 ↗</a></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
