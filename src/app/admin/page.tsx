"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { TakedownsPanel } from "./takedowns-panel";
import { StatsPanel } from "./stats-panel";

type Category = { id: number; slug: string; name: string; depth: number };
type OutboxBrief = {
  version: number;
  event_type: string;
  status: string;
  retry_count: number;
  last_error: string | null;
} | null;
type AssetRow = {
  asset_id: number;
  slug: string;
  title: string;
  summary: string;
  tags: string[];
  kind: string;
  status: string;
  preview_status: string;
  preview_fail_reason: string | null;
  version: number;
  categories: string[];
  file_formats: string[];
  last_outbox: OutboxBrief;
  published_at: string | null;
  updated_at: string;
};
type DetailFile = { variant: string; format: string; sha256: string; byte_size: number; scan_status: string };
type DetailReview = { id: number; decision: string; reason: string | null; reviewer: string; created_at: string };
type DetailOutbox = {
  id: number;
  version: number;
  event_type: string;
  status: string;
  retry_count: number;
  last_error: string | null;
  processed_at: string | null;
  created_at: string;
};
type Detail = {
  asset_id: number;
  slug: string;
  title: string;
  summary: string;
  tags: string[];
  kind: string;
  status: string;
  preview_status: string;
  preview_fail_reason: string | null;
  version: number;
  source_statement: string;
  license_statement: string;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  categories: string[];
  files: DetailFile[];
  reviews: DetailReview[];
  outbox: DetailOutbox[];
  preview: unknown;
};
type Msg = { type: "ok" | "warn" | "err" | "info"; text: string } | null;
type EditState = { row: AssetRow; title: string; summary: string; tags: string } | null;
type ReasonState = { row: AssetRow; action: "reject" | "unpublish"; reason: string } | null;

const API = "/api/admin";
const STATUS_LABELS: Record<string, string> = {
  draft: "草稿",
  uploaded: "已上传",
  validating: "校验中",
  reviewed: "待审核",
  published: "已上架",
  rejected: "已退回",
  unpublished: "已下架",
};
const OUTBOX_LABELS: Record<string, string> = {
  pending: "待投递/补偿中",
  processing: "同步中",
  processed: "已同步",
  failed: "同步失败",
};
const DECISION_LABELS: Record<string, string> = {
  submit: "提交审核",
  publish: "发布/更新",
  reject: "退回",
  unpublish: "下架",
};
const UPLOAD_STEPS = ["创建草稿", "上传 bundle.zip", "投递校验任务", "Worker 校验"];

function slugify(name: string): string {
  return name
    .replace(/\.(bundle\.)?zip$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function formatTime(iso?: string | null): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { error: { message: text || `HTTP ${res.status}` } };
  }
}

function errorMessage(res: Response, data: Record<string, unknown>): string {
  const err = (data as { error?: { code?: string; message?: string } }).error;
  return err ? `${err.code ?? res.status}: ${err.message ?? "请求失败"}` : `HTTP ${res.status}`;
}

export default function AdminPage() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [token, setToken] = useState("");
  const [csrf, setCsrf] = useState("");
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<"assets" | "upload" | "redirects" | "takedowns" | "stats">("assets");
  const [reuploadTarget, setReuploadTarget] = useState<{ asset_id: number; slug: string } | null>(null);
  const [redirects, setRedirects] = useState<Array<{ id: number; from_path: string; to_path: string; http_status: number; note: string | null }>>([]);
  const [rdFrom, setRdFrom] = useState("");
  const [rdTo, setRdTo] = useState("");
  const [rdNote, setRdNote] = useState("");

  const [assets, setAssets] = useState<AssetRow[]>([]);
  const [allAssets, setAllAssets] = useState<AssetRow[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [filterStatus, setFilterStatus] = useState("");
  const [filterIssue, setFilterIssue] = useState(false);
  const [filterQ, setFilterQ] = useState("");
  const [loadingList, setLoadingList] = useState(false);
  const [detailMap, setDetailMap] = useState<Record<number, Detail | null>>({});

  const [file, setFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [kind, setKind] = useState<"3d" | "2d">("3d");
  const [catSlugs, setCatSlugs] = useState<string[]>([]);
  const [tags, setTags] = useState("");
  const [sourceStmt, setSourceStmt] = useState("自产建模，由本地预处理工具打包");
  const [licenseStmt, setLicenseStmt] = useState("CC0-1.0 公有领域奉献");
  const [stepIndex, setStepIndex] = useState(-1);
  const [stepFailed, setStepFailed] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const [editState, setEditState] = useState<EditState>(null);
  const [reasonState, setReasonState] = useState<ReasonState>(null);

  const loadList = useCallback(async (status = filterStatus, q = filterQ, silent = false) => {
    if (!silent) setLoadingList(true);
    try {
      const params = new URLSearchParams({ limit: "200" });
      if (status) params.set("status", status);
      if (q) params.set("q", q);
      const [filteredRes, allRes] = await Promise.all([
        fetch(`${API}/assets/?${params.toString()}`, { credentials: "same-origin", cache: "no-store" }),
        fetch(`${API}/assets/?limit=200`, { credentials: "same-origin", cache: "no-store" }),
      ]);
      const data = await readJson(filteredRes);
      if (!filteredRes.ok) throw new Error(errorMessage(filteredRes, data));
      setAssets((data.items as AssetRow[]) ?? []);
      if (allRes.ok) {
        const allData = await readJson(allRes);
        setAllAssets((allData.items as AssetRow[]) ?? []);
      }
    } finally {
      if (!silent) setLoadingList(false);
    }
  }, [filterStatus, filterQ]);

  const fetchCategories = useCallback(async () => {
    const catRes = await fetch(`${API}/categories/`, { credentials: "same-origin", cache: "no-store" });
    if (catRes.ok) {
      const catData = await readJson(catRes);
      setCategories((catData.items as Category[]) ?? []);
    }
  }, []);

  useEffect(() => {
    (async () => {
      const res = await fetch(`${API}/session/`, { credentials: "same-origin", cache: "no-store" });
      if (!res.ok) {
        setAuthed(false);
        return;
      }
      setAuthed(true);
      try {
        await loadList("", "");
        await fetchCategories();
      } catch (e) {
        setMsg({ type: "err", text: e instanceof Error ? e.message : String(e) });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 成功/提示类消息 6 秒自动消隐，错误与警告保留手动关闭。
  useEffect(() => {
    if (!msg || msg.type === "err" || msg.type === "warn") return;
    const t = setTimeout(() => setMsg(null), 6000);
    return () => clearTimeout(t);
  }, [msg]);

  // 有正在校验或同步中的资源时自动静默刷新。
  const hasActiveWork = assets.some(
    (a) => ["uploaded", "validating"].includes(a.status) || ["pending", "processing"].includes(a.last_outbox?.status ?? ""),
  );
  useEffect(() => {
    if (!authed || !hasActiveWork) return;
    const t = setTimeout(() => {
      loadList().catch(() => undefined);
    }, 4000);
    return () => clearTimeout(t);
  }, [authed, hasActiveWork, loadList, assets]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`${API}/session/`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, csrf_token: csrf }),
      });
      const data = await readJson(res);
      if (!res.ok) throw new Error(errorMessage(res, data));
      setToken("");
      setCsrf("");
      setAuthed(true);
      setMsg({ type: "ok", text: "登录成功，会话有效期 12 小时。" });
      await loadList("", "");
      await fetchCategories();
    } catch (e) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  async function handleLogout() {
    await fetch(`${API}/session/`, { method: "DELETE", credentials: "same-origin" });
    setAuthed(false);
    setAssets([]);
    setDetailMap({});
  }

  function pickFile(f: File | null) {
    setFile(f);
    if (f && !slugTouched) {
      const s = slugify(f.name);
      setSlug(s);
      if (!title) setTitle(s.replace(/-/g, " "));
    }
  }

  async function uploadAndValidate(e: React.FormEvent) {
    e.preventDefault();
    if (!file) {
      setMsg({ type: "err", text: "请先选择本地预处理生成的 bundle.zip" });
      return;
    }
    setBusy(true);
    setStepFailed(false);
    setStepIndex(reuploadTarget ? 1 : 0);
    setMsg({ type: "info", text: reuploadTarget ? `重传模式：复用现有资源 #${reuploadTarget.asset_id}（不新建草稿）…` : "步骤 1/4：创建资源草稿…" });
    try {
      let assetId: number;
      if (reuploadTarget) {
        assetId = reuploadTarget.asset_id;
      } else {
        const createRes = await fetch(`${API}/assets/`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            slug,
            title,
            summary,
            kind,
            category_slugs: catSlugs,
            tags: tags.split(/[,，\s]+/).filter(Boolean).slice(0, 20),
            source_statement: sourceStmt,
            license_statement: licenseStmt,
          }),
        });
        const created = await readJson(createRes);
        if (!createRes.ok) throw new Error(errorMessage(createRes, created));
        assetId = Number(created.asset_id);
      }

      setStepIndex(1);
      setMsg({ type: "info", text: `步骤 2/4：上传 ${file.name} 到资源 #${assetId}…` });
      const buf = await file.arrayBuffer();
      const upRes = await fetch(`${API}/assets/${assetId}/bundle/`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/zip" },
        body: buf,
      });
      const upData = await readJson(upRes);
      if (!upRes.ok) throw new Error(errorMessage(upRes, upData));

      setStepIndex(2);
      setMsg({ type: "info", text: `步骤 3/4：投递 Worker 校验任务（#${assetId}）…` });
      const compRes = await fetch(`${API}/assets/${assetId}/bundle/complete/`, {
        method: "POST",
        credentials: "same-origin",
      });
      const compData = await readJson(compRes);
      if (!compRes.ok) throw new Error(errorMessage(compRes, compData));

      setStepIndex(3);
      setMsg({ type: "info", text: `步骤 4/4：Worker 校验中（#${assetId}），每 2 秒自动查询…` });
      const deadline = Date.now() + 120000;
      let detail: Record<string, unknown> = {};
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 2000));
        const res = await fetch(`${API}/assets/${assetId}/`, { credentials: "same-origin", cache: "no-store" });
        const data = await readJson(res);
        if (res.ok) {
          detail = data;
          if (detail.status === "reviewed" || detail.status === "rejected") break;
        }
      }
      await loadList("", "");
      if (detail.status === "reviewed") {
        setStepIndex(4);
        setMsg({
          type: "ok",
          text: `资源 #${assetId} ${reuploadTarget ? "重传并" : ""}校验通过，已按 meta.json 同步标题与分类并进入待审核（已展开详情，确认无误点「发布」）。`,
        });
        setReuploadTarget(null);
        setFile(null);
        setSlug("");
        setTitle("");
        setSummary("");
        setSlugTouched(false);
        if (inputRef.current) inputRef.current.value = "";
        setFilterStatus("");
        setFilterIssue(false);
        setFilterQ("");
        await loadList("", "");
        setTab("assets");
        openDetail(assetId);
      } else {
        setStepFailed(true);
        setMsg({ type: "err", text: `资源 #${assetId} 校验未通过：${String(detail.preview_fail_reason ?? "超时或未知状态，请切到资源列表查看详情")}` });
      }
    } catch (e) {
      setStepFailed(true);
      setMsg({ type: "err", text: e instanceof Error ? e.message : String(e) });
      await loadList().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  async function runPublishLike(row: AssetRow, action: "publish" | "reject" | "unpublish", reason?: string) {
    setBusy(true);
    try {
      const url = action === "unpublish" ? `${API}/assets/${row.asset_id}/unpublish/` : `${API}/assets/${row.asset_id}/review/`;
      const body = action === "unpublish" ? { reason } : { decision: action, reason };
      const res = await fetch(url, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await readJson(res);
      if (!res.ok) throw new Error(errorMessage(res, data));

      if (action === "publish") {
        const isRepublish = row.status === "published";
        if (data.queued === false) {
          setMsg({
            type: "warn",
            text: `资源 #${row.asset_id} 已写入数据库（v${String(data.version)}），但 Redis 投递失败（queued=false）。事件已保留 pending，补偿任务会自动重投；恢复后也可点「重同步」。`,
          });
        } else {
          setMsg({
            type: "ok",
            text: isRepublish
              ? `资源 #${row.asset_id} 已触发重同步（v${String(data.version)}），Outbox 正在异步刷新页面缓存与 sitemap。`
              : `资源 #${row.asset_id} 已发布（v${String(data.version)}），Outbox 正在异步同步 sitemap 与缓存。`,
          });
        }
      } else if (action === "reject") {
        setMsg({ type: "ok", text: `资源 #${row.asset_id} 已退回。` });
      } else {
        if (data.queued === false) {
          setMsg({
            type: "warn",
            text: `资源 #${row.asset_id} 已标记下架，但队列投递失败（queued=false）。下架事件已留 pending，补偿任务会补发；若长时间未同步可检查 Redis 与 Worker。`,
          });
        } else {
          setMsg({ type: "ok", text: `资源 #${row.asset_id} 已下架，Outbox 正在异步清理 sitemap 与缓存。` });
        }
      }
      await loadList();
      if (detailMap[row.asset_id]) await refreshDetail(row.asset_id);
    } catch (e) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  function openReasonModal(row: AssetRow, action: "reject" | "unpublish") {
    setReasonState({ row, action, reason: "" });
  }

  async function submitReasonModal(e: React.FormEvent) {
    e.preventDefault();
    if (!reasonState) return;
    const { row, action, reason } = reasonState;
    setReasonState(null);
    await runPublishLike(row, action, reason.trim() || undefined);
  }

  async function submitEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editState) return;
    const { row } = editState;
    const tagList = editState.tags.split(/[,，\s]+/).filter(Boolean).slice(0, 20);
    setBusy(true);
    try {
      const res = await fetch(`${API}/assets/${row.asset_id}/`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: editState.title.trim(), summary: editState.summary, tags: tagList }),
      });
      const data = await readJson(res);
      if (!res.ok) throw new Error(errorMessage(res, data));
      if (row.status === "published") {
        if (data.queued === false) {
          setMsg({
            type: "warn",
            text: `资料已保存（version ${String(data.version)}），但 Redis 投递失败（queued=false），ASSET_UPDATED 已留 pending 等待补偿。`,
          });
        } else {
          setMsg({ type: "ok", text: `资料已保存并触发前台重发（version ${String(data.version)}），缓存与 sitemap 将异步刷新。` });
        }
      } else {
        setMsg({ type: "ok", text: `资料已保存（version ${String(data.version)}，未上架不触发队列事件）。` });
      }
      setEditState(null);
      await loadList();
      if (detailMap[row.asset_id]) await refreshDetail(row.asset_id);
    } catch (e) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  async function refreshDetail(id: number) {
    const res = await fetch(`${API}/assets/${id}/`, { credentials: "same-origin", cache: "no-store" });
    const data = await readJson(res);
    if (res.ok) setDetailMap((prev) => ({ ...prev, [id]: data as unknown as Detail }));
  }

  async function toggleDetail(id: number) {
    if (Object.prototype.hasOwnProperty.call(detailMap, id)) {
      setDetailMap((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      return;
    }
    await openDetail(id);
  }

  async function openDetail(id: number) {
    setDetailMap((prev) => ({ ...prev, [id]: null }));
    await refreshDetail(id);
  }

  function renderOutboxCell(row: AssetRow) {
    const ob = row.last_outbox;
    if (!ob) return <span className="adm-muted">-</span>;
    if (ob.status === "processed") {
      return <div className="adm-outbox-cell"><span className="adm-outbox-ok">● 已同步</span> <span className="adm-muted">v{ob.version}</span></div>;
    }
    return (
      <div className="adm-outbox-cell">
        <span className={ob.status === "failed" ? "adm-outbox-bad" : "adm-outbox-wait"}>
          ● {OUTBOX_LABELS[ob.status] ?? ob.status}
        </span>
        <div className="adm-muted">
          v{ob.version} · {ob.event_type}
          {ob.retry_count > 0 && ` · 重试 ${ob.retry_count}/5`}
        </div>
        {ob.last_error && <div className="adm-err-text" title={ob.last_error}>{ob.last_error}</div>}
      </div>
    );
  }

  function renderDetail(detail: Detail | null) {
    if (detail === null) return <div className="adm-detail-panel adm-muted">正在加载详情…</div>;
    return (
      <div className="adm-detail-panel">
        <dl className="adm-kv">
          <dt>摘要</dt><dd>{detail.summary || <span className="adm-muted">（未填写）</span>}</dd>
          <dt>标签</dt><dd>{detail.tags.length ? detail.tags.join(", ") : "-"}</dd>
          <dt>来源声明</dt><dd>{detail.source_statement || "-"}</dd>
          <dt>授权声明</dt><dd>{detail.license_statement || "-"}</dd>
          <dt>时间</dt><dd>发布于 {formatTime(detail.published_at)} · 更新于 {formatTime(detail.updated_at)}</dd>
        </dl>
        <div className="adm-detail-grid">
          <div className="adm-detail-block">
            <h4>文件清单（{detail.files.length}）</h4>
            <table className="adm-mini-table">
              <thead><tr><th>变体</th><th>格式</th><th>大小</th><th>SHA-256</th></tr></thead>
              <tbody>
                {detail.files.map((f, i) => (
                  <tr key={`${f.variant}-${f.format}-${i}`}>
                    <td>{f.variant}</td>
                    <td>{f.format}</td>
                    <td>{formatBytes(f.byte_size)}</td>
                    <td className="adm-mono" title={f.sha256}>{f.sha256.slice(0, 12)}…</td>
                  </tr>
                ))}
                {detail.files.length === 0 && <tr><td colSpan={4} className="adm-muted">暂无文件</td></tr>}
              </tbody>
            </table>
            <h4>最近审核记录（{detail.reviews.length}）</h4>
            <table className="adm-mini-table">
              <thead><tr><th>结论</th><th>原因 / 说明</th><th>时间</th></tr></thead>
              <tbody>
                {detail.reviews.map((r) => (
                  <tr key={r.id}>
                    <td><span className={`adm-badge adm-b-${r.decision}`}>{DECISION_LABELS[r.decision] ?? r.decision}</span></td>
                    <td>{r.reason || "-"}</td>
                    <td className="adm-muted">{formatTime(r.created_at)}</td>
                  </tr>
                ))}
                {detail.reviews.length === 0 && <tr><td colSpan={3} className="adm-muted">暂无审核记录</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="adm-detail-block">
            <h4>Outbox 事件（最近 {detail.outbox.length} 条）</h4>
            <table className="adm-mini-table">
              <thead><tr><th>版本</th><th>事件</th><th>状态</th><th>重试</th><th>处理时间</th></tr></thead>
              <tbody>
                {detail.outbox.map((e) => (
                  <tr key={e.id}>
                    <td>v{e.version}</td>
                    <td className="adm-mono">{e.event_type}</td>
                    <td>
                      <span className={`adm-badge adm-b-${e.status}`}>{OUTBOX_LABELS[e.status] ?? e.status}</span>
                      {e.last_error && <div className="adm-err-text" title={e.last_error}>{e.last_error}</div>}
                    </td>
                    <td>{e.retry_count}</td>
                    <td className="adm-muted">{formatTime(e.processed_at)}</td>
                  </tr>
                ))}
                {detail.outbox.length === 0 && <tr><td colSpan={5} className="adm-muted">尚无 Outbox 事件</td></tr>}
              </tbody>
            </table>
            <details className="adm-raw">
              <summary>查看原始 JSON（调试用）</summary>
              <pre className="adm-detail">{JSON.stringify(detail, null, 2)}</pre>
            </details>
          </div>
        </div>
      </div>
    );
  }

  if (authed === null) {
    return <div className="adm-page"><p className="adm-muted" style={{ padding: 40, textAlign: "center" }}>正在检查会话…</p></div>;
  }

  if (!authed) {
    return (
      <div className="adm-page">
        <div className="adm-login-card">
          <h2>UISUM 管理后台</h2>
          <p className="adm-muted" style={{ marginBottom: 18 }}>
            需本机 IP 在白名单内；令牌与 .env.local 的 ADMIN_API_TOKEN / ADMIN_CSRF_TOKEN 一致。
          </p>
          {msg && <div className={`adm-msg adm-msg-${msg.type}`} style={{ marginBottom: 14 }}><span>{msg.text}</span></div>}
          <form onSubmit={handleLogin}>
            <div className="adm-field" style={{ marginBottom: 12 }}>
              <label>Admin Token</label>
              <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="ADMIN_API_TOKEN" required />
            </div>
            <div className="adm-field" style={{ marginBottom: 18 }}>
              <label>CSRF Token</label>
              <input type="password" value={csrf} onChange={(e) => setCsrf(e.target.value)} placeholder="ADMIN_CSRF_TOKEN" required />
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              <button className="adm-btn adm-btn-primary" type="submit" disabled={busy}>{busy ? "校验中…" : "登录后台"}</button>
              <a href="/" className="adm-muted">返回前台</a>
            </div>
          </form>
        </div>
      </div>
    );
  }

  const statusCounts: Record<string, number> = {};
  for (const a of allAssets) statusCounts[a.status] = (statusCounts[a.status] ?? 0) + 1;
  const issueCount = allAssets.filter((a) => a.last_outbox && a.last_outbox.status !== "processed").length;
  const displayedAssets = filterIssue ? assets.filter((a) => a.last_outbox && a.last_outbox.status !== "processed") : assets;

  return (
    <div className="adm-page">
      <header className="adm-header">
        <div className="adm-header-inner">
          <div className="adm-brand">
            <h1>UISUM 管理后台</h1>
            <span className="adm-env">本地环境</span>
          </div>
          <nav className="adm-tabs">
            <button type="button" className={`adm-tab${tab === "assets" ? " active" : ""}`} onClick={() => setTab("assets")}>资源管理</button>
            <button type="button" className={`adm-tab${tab === "upload" ? " active" : ""}`} onClick={() => { setReuploadTarget(null); setTab("upload"); }}>上传新资源</button>
            <button
              type="button"
              className={`adm-tab${tab === "redirects" ? " active" : ""}`}
              onClick={() => {
                setTab("redirects");
                fetch(`${API}/redirects/`, { credentials: "same-origin" })
                  .then((r) => r.json())
                  .then((d) => setRedirects(d.items ?? []))
                  .catch(() => undefined);
              }}
            >
              301 映射
            </button>
            <button type="button" className={`adm-tab${tab === "takedowns" ? " active" : ""}`} onClick={() => setTab("takedowns")}>侵权投诉</button>
            <button type="button" className={`adm-tab${tab === "stats" ? " active" : ""}`} onClick={() => setTab("stats")}>数据看板</button>
          </nav>
          <div className="adm-header-links">
            <a href="/" target="_blank" rel="noreferrer">前台首页 ↗</a>
            <a href="/sitemap-assets.xml" target="_blank" rel="noreferrer">sitemap ↗</a>
            <button className="adm-btn adm-btn-sm" onClick={handleLogout}>退出登录</button>
          </div>
        </div>
      </header>

      <div className="adm-shell">
        {msg && (
          <div className="adm-msg-wrap">
            <div className={`adm-msg adm-msg-${msg.type}`}>
              <span>{msg.text}</span>
              <button type="button" className="adm-msg-close" onClick={() => setMsg(null)} aria-label="关闭提示">×</button>
            </div>
          </div>
        )}

        {tab === "assets" ? (
          <>
            <div className="adm-stats">
              <button type="button" className={`adm-stat${filterStatus === "" && !filterIssue ? " active" : ""}`} onClick={() => { setFilterStatus(""); setFilterIssue(false); loadList("", filterQ).catch(() => undefined); }}>
                <div className="adm-stat-num">{allAssets.length}</div>
                <div className="adm-stat-label">全部资源</div>
              </button>
              {Object.entries(STATUS_LABELS).map(([k, v]) => (
                <button
                  key={k}
                  type="button"
                  className={`adm-stat${filterStatus === k && !filterIssue ? " active" : ""}`}
                  onClick={() => { setFilterStatus(k); setFilterIssue(false); loadList(k, filterQ).catch(() => undefined); }}
                >
                  <div className="adm-stat-num">{statusCounts[k] ?? 0}</div>
                  <div className="adm-stat-label">{v}</div>
                </button>
              ))}
              <button
                type="button"
                className={`adm-stat adm-stat-danger${filterIssue ? " active" : ""}`}
                onClick={() => { setFilterIssue((prev) => !prev); loadList().catch(() => undefined); }}
              >
                <div className="adm-stat-num">{issueCount}</div>
                <div className="adm-stat-label">Outbox 待同步/异常</div>
              </button>
            </div>

            <div className="adm-card">
              <div className="adm-bar" style={{ marginBottom: 14 }}>
                <select
                  className="adm-select"
                  value={filterStatus}
                  onChange={(e) => { setFilterStatus(e.target.value); setFilterIssue(false); loadList(e.target.value, filterQ).catch((err) => setMsg({ type: "err", text: String(err) })); }}
                >
                  <option value="">全部状态</option>
                  {Object.entries(STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}（{k}）</option>)}
                </select>
                <input
                  className="adm-input"
                  style={{ width: 240 }}
                  value={filterQ}
                  onChange={(e) => setFilterQ(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") loadList(filterStatus, filterQ).catch(() => undefined); }}
                  placeholder="搜索标题 / slug 后回车"
                />
                <button className="adm-btn" disabled={loadingList} onClick={() => loadList().catch((e) => setMsg({ type: "err", text: String(e) }))}>查询</button>
                <button
                  className="adm-btn"
                  disabled={loadingList}
                  onClick={() => { setFilterStatus(""); setFilterIssue(false); setFilterQ(""); loadList("", "").then(() => setMsg({ type: "info", text: "列表已刷新" })).catch(() => undefined); }}
                >
                  {loadingList ? "刷新中…" : "刷新"}
                </button>
                <div className="adm-bar-spacer" />
                <button className="adm-btn adm-btn-primary" onClick={() => { setReuploadTarget(null); setTab("upload"); }}>+ 上传 bundle.zip</button>
              </div>

              <div className="adm-table-wrap">
                <table className="adm-table">
                  <thead>
                    <tr>
                      <th style={{ width: 54 }}>ID</th>
                      <th style={{ minWidth: 240 }}>资源</th>
                      <th style={{ minWidth: 110 }}>分类</th>
                      <th style={{ minWidth: 100 }}>状态 / 预览</th>
                      <th style={{ minWidth: 150 }}>缓存同步 (Outbox)</th>
                      <th style={{ width: 96 }}>更新时间</th>
                      <th style={{ minWidth: 210 }}>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayedAssets.length === 0 && (
                      <tr><td colSpan={7} className="adm-muted" style={{ padding: 32, textAlign: "center" }}>{loadingList ? "加载中…" : "暂无符合条件的资源"}</td></tr>
                    )}
                    {displayedAssets.map((row) => {
                      const expanded = Object.prototype.hasOwnProperty.call(detailMap, row.asset_id);
                      return (
                        <Fragment key={row.asset_id}>
                          <tr className="adm-row">
                            <td className="adm-muted adm-mono">#{row.asset_id}</td>
                            <td>
                              <div className="adm-title">{row.title}</div>
                              <div className="adm-meta">
                                <span className="adm-mono">{row.slug}</span>
                                <span>·</span>
                                <span>{row.kind}</span>
                                <span>·</span>
                                <span>{row.file_formats.join("/").toUpperCase() || "无文件"}</span>
                                <span>·</span>
                                <span>v{row.version}</span>
                                {row.status === "published" && (
                                  <>
                                    <span>·</span>
                                    <a href={`/assets/${row.slug}/`} target="_blank" rel="noreferrer">查看前台 ↗</a>
                                  </>
                                )}
                              </div>
                            </td>
                            <td>
                              <div className="adm-chips">
                                {row.categories.map((c) => <span key={c} className="adm-chip" title={c}>{c}</span>)}
                                {row.categories.length === 0 && <span className="adm-muted">-</span>}
                              </div>
                            </td>
                            <td>
                              <span className={`adm-badge adm-b-${row.status}`}>{STATUS_LABELS[row.status] ?? row.status}</span>
                              <div className="adm-muted" style={{ marginTop: 3 }}>{row.preview_status}</div>
                              {row.preview_fail_reason && <div className="adm-err-text" title={row.preview_fail_reason}>{row.preview_fail_reason}</div>}
                            </td>
                            <td>{renderOutboxCell(row)}</td>
                            <td className="adm-muted" title={row.updated_at}>{formatTime(row.updated_at)}</td>
                            <td>
                              <div className="adm-actions">
                                {row.status === "reviewed" && (
                                  <button className="adm-btn adm-btn-primary adm-btn-sm" disabled={busy} onClick={() => runPublishLike(row, "publish")}>发布</button>
                                )}
                                {row.status === "published" && (
                                  <>
                                    <button className="adm-btn adm-btn-sm" disabled={busy} onClick={() => runPublishLike(row, "publish")} title="重发 ASSET_UPDATED 事件，刷新缓存与 sitemap">重同步</button>
                                    <button className="adm-btn adm-btn-danger adm-btn-sm" disabled={busy} onClick={() => openReasonModal(row, "unpublish")}>下架</button>
                                  </>
                                )}
                                {row.status === "unpublished" && (
                                  <button className="adm-btn adm-btn-primary adm-btn-sm" disabled={busy} onClick={() => runPublishLike(row, "publish")}>重新上架</button>
                                )}
                                {["draft", "rejected", "unpublished"].includes(row.status) && (
                                  <button
                                    className="adm-btn adm-btn-sm"
                                    title="往该资源重新上传 bundle.zip 并重新校验（不新建资源）"
                                    onClick={() => { setReuploadTarget({ asset_id: row.asset_id, slug: row.slug }); setFile(null); setStepIndex(-1); setStepFailed(false); setTab("upload"); }}
                                  >
                                    重传
                                  </button>
                                )}
                                <button
                                  className="adm-btn adm-btn-sm"
                                  onClick={() => setEditState({ row, title: row.title, summary: row.summary ?? "", tags: (row.tags ?? []).join(", ") })}
                                >
                                  编辑
                                </button>
                                {["reviewed", "draft", "uploaded"].includes(row.status) && (
                                  <button className="adm-btn adm-btn-sm" disabled={busy} onClick={() => openReasonModal(row, "reject")}>退回</button>
                                )}
                                <button className="adm-btn adm-btn-sm" onClick={() => toggleDetail(row.asset_id)}>{expanded ? "收起" : "详情"}</button>
                              </div>
                            </td>
                          </tr>
                          {expanded && (
                            <tr className="adm-detail-row">
                              <td colSpan={7}>{renderDetail(detailMap[row.asset_id] ?? null)}</td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        ) : tab === "upload" ? (
          <div className="adm-card">
            <div className="adm-card-head">
              <div>
                <h2>{reuploadTarget ? `重传 bundle 到现有资源 #${reuploadTarget.asset_id}` : "上传新资源（bundle.zip）"}</h2>
                <p className="adm-card-sub">
                  {reuploadTarget
                    ? `目标资源：${reuploadTarget.slug}（直接覆盖 bundle 并重新走 Worker 校验，不新建草稿）`
                    : "本地用 pnpm preprocess 打包后上传；Worker 9 步校验通过后进入待审核，发布需人工确认。"}
                </p>
              </div>
              {reuploadTarget && (
                <button type="button" className="adm-btn adm-btn-sm" onClick={() => { setReuploadTarget(null); setStepIndex(-1); }}>取消重传，改为新建</button>
              )}
            </div>

            <div className="adm-steps">
              {UPLOAD_STEPS.map((label, i) => {
                const cls = stepFailed && stepIndex === i ? " current" : i < stepIndex ? " done" : stepIndex === i ? " current" : "";
                return (
                  <div key={label} className={`adm-step${cls}`}>
                    <span className="adm-step-dot">{i < stepIndex ? "✓" : i + 1}</span>
                    <span>{label}{stepFailed && stepIndex === i ? "（失败）" : ""}</span>
                  </div>
                );
              })}
            </div>

            <form onSubmit={uploadAndValidate}>
              <div
                className={`adm-drop${dragOver ? " over" : ""}`}
                onClick={() => inputRef.current?.click()}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => { e.preventDefault(); setDragOver(false); pickFile(e.dataTransfer.files?.[0] ?? null); }}
              >
                {file ? (
                  <span><strong>{file.name}</strong>（{formatBytes(file.size)}）— 点击可重新选择</span>
                ) : (
                  <span>拖拽 <code>*.bundle.zip</code> 到这里，或点击选择文件（上限 50 MB）</span>
                )}
                <input ref={inputRef} type="file" accept=".zip,application/zip" hidden onChange={(e) => pickFile(e.target.files?.[0] ?? null)} />
              </div>

              {!reuploadTarget && (
              <div className="adm-grid2">
                <div className="adm-field">
                  <label>标题（2–160 字）</label>
                  <input value={title} onChange={(e) => setTitle(e.target.value)} required minLength={2} maxLength={160} placeholder="例如：DN65 PN10 平板 RF 法兰 PL-RF" />
                </div>
                <div className="adm-field">
                  <label>URL slug<span className="adm-hint">小写字母 / 数字 / 连字符，不可修改</span></label>
                  <input value={slug} onChange={(e) => { setSlug(e.target.value); setSlugTouched(true); }} pattern="[a-z0-9]+(-[a-z0-9]+)*" required placeholder="dn65-pn10-flange" />
                </div>
                <div className="adm-field">
                  <label>类型</label>
                  <select value={kind} onChange={(e) => setKind(e.target.value as "3d" | "2d")}>
                    <option value="3d">3D 模型（4 张转台 WebP 必要）</option>
                    <option value="2d">2D 图纸（PDF + 低分辨率首屏图必要）</option>
                  </select>
                </div>
                <div className="adm-field">
                  <label>标签<span className="adm-hint">逗号分隔，最多 20 个</span></label>
                  <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="法兰, DN65, PN10, stl" />
                </div>
                <div className="adm-field" style={{ gridColumn: "1 / -1" }}>
                  <label>摘要（可选）<span className="adm-hint">若 bundle 的 meta.json 含 summary，Worker 校验时以 meta.json 为准</span></label>
                  <input value={summary} onChange={(e) => setSummary(e.target.value)} maxLength={1000} placeholder="一句话说明规格、标准号、孔数与适用场景" />
                </div>
                <div className="adm-field">
                  <label>来源声明<span className="adm-hint">合规硬门槛</span></label>
                  <input value={sourceStmt} onChange={(e) => setSourceStmt(e.target.value)} required />
                </div>
                <div className="adm-field">
                  <label>授权声明<span className="adm-hint">合规硬门槛</span></label>
                  <input value={licenseStmt} onChange={(e) => setLicenseStmt(e.target.value)} required />
                </div>
              </div>
              )}
              {!reuploadTarget && (
                <p className="adm-muted" style={{ marginTop: 8, marginBottom: 4 }}>
                  说明：上方草稿字段仅用于预建记录，Worker 校验通过后标题/摘要/标签/声明与分类统一以 meta.json 为准；分类留空也会按 meta.json 自动挂载。
                </p>
              )}

              {!reuploadTarget && (
              <div className="adm-field" style={{ marginTop: 16, marginBottom: 20 }}>
                <label>分类（选填 0–3 个）<span className="adm-hint">已选 {catSlugs.length}/3 · 最终由 meta.json classification.categories 决定</span></label>
                {categories.length === 0 ? (
                  <p className="adm-muted">数据库中暂无分类，请先插入 categories 数据。</p>
                ) : (
                  <div className="adm-cats">
                    {categories.map((c) => {
                      const checked = catSlugs.includes(c.slug);
                      const disabled = !checked && catSlugs.length >= 3;
                      return (
                        <label key={c.id} className={`adm-cat${checked ? " checked" : ""}`} style={disabled ? { opacity: 0.45, cursor: "not-allowed" } : undefined}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => setCatSlugs((prev) =>
                              e.target.checked
                                ? (prev.length >= 3 ? prev : [...prev, c.slug])
                                : prev.filter((s) => s !== c.slug),
                            )}
                          />
                          <span>{c.name}</span> <code>{c.slug}</code>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
              )}

              <div style={{ display: "flex", alignItems: "center", gap: 14, marginTop: reuploadTarget ? 16 : 0 }}>
                <button className="adm-btn adm-btn-primary" type="submit" disabled={busy}>
                  {busy ? "处理中…" : reuploadTarget ? "重传 bundle 并重新校验" : "上传 bundle 并执行校验"}
                </button>
                {busy && (
                  <button type="button" className="adm-btn" onClick={() => setTab("assets")}>后台继续，返回列表查看</button>
                )}
              </div>
            </form>
          </div>
        ) : tab === "redirects" ? (
          <div className="adm-card">
            <div className="adm-card-head">
              <div>
                <h2>301 页面迁移映射（url_redirects）</h2>
                <p className="adm-card-sub">用于 slug 变更或验证期子域迁出时的旧 URL 301 跳转；未命中现有路由的旧路径由服务端兜底路由查询本表返回 301（区别于联盟跳转 /go/:id/ 走 Redis KV 302）。</p>
              </div>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                try {
                  const res = await fetch(`${API}/redirects/`, {
                    method: "POST",
                    credentials: "same-origin",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ from_path: rdFrom, to_path: rdTo, note: rdNote || undefined }),
                  });
                  const data = await readJson(res);
                  if (!res.ok) throw new Error(errorMessage(res, data));
                  setMsg({ type: "ok", text: `已登记 301：${String(data.from_path)} → ${String(data.to_path)}` });
                  setRdFrom(""); setRdTo(""); setRdNote("");
                  const list = await fetch(`${API}/redirects/`, { credentials: "same-origin" }).then((r) => r.json());
                  setRedirects(list.items ?? []);
                } catch (err) {
                  setMsg({ type: "err", text: err instanceof Error ? err.message : String(err) });
                } finally {
                  setBusy(false);
                }
              }}
            >
              <div className="adm-grid3">
                <div className="adm-field">
                  <label>旧路径 from_path<span className="adm-hint">如 /old-slug</span></label>
                  <input value={rdFrom} onChange={(e) => setRdFrom(e.target.value)} placeholder="/old-asset-slug" required />
                </div>
                <div className="adm-field">
                  <label>目标路径 to_path<span className="adm-hint">站内路径或 https://</span></label>
                  <input value={rdTo} onChange={(e) => setRdTo(e.target.value)} placeholder="/assets/dn65-pn10-flange/" required />
                </div>
                <div className="adm-field">
                  <label>备注 note（可选）</label>
                  <div style={{ display: "flex", gap: 8 }}>
                    <input value={rdNote} onChange={(e) => setRdNote(e.target.value)} placeholder="slug 调整" />
                    <button type="submit" className="adm-btn adm-btn-primary" disabled={busy}>登记</button>
                  </div>
                </div>
              </div>
            </form>

            <table className="adm-table" style={{ marginTop: 18 }}>
              <thead><tr><th>源路径</th><th>目标路径</th><th>状态码</th><th>备注</th><th>测试跳转</th></tr></thead>
              <tbody>
                {redirects.map((r) => (
                  <tr key={r.id}>
                    <td className="adm-mono">{r.from_path}</td>
                    <td className="adm-mono">{r.to_path}</td>
                    <td>{r.http_status}</td>
                    <td className="adm-muted">{r.note ?? "-"}</td>
                    <td><a href={r.from_path} target="_blank" rel="noreferrer" style={{ color: "#2563eb", fontSize: 12 }}>访问旧路径 ↗</a></td>
                  </tr>
                ))}
                {redirects.length === 0 && <tr><td colSpan={5} className="adm-muted" style={{ padding: 20, textAlign: "center" }}>暂无 301 映射记录</td></tr>}
              </tbody>
            </table>
          </div>
        ) : tab === "takedowns" ? (
          <TakedownsPanel onAssetsChanged={() => void loadList(filterStatus, filterQ, true)} />
        ) : (
          <StatsPanel />
        )}
      </div>

      {editState && (
        <div className="adm-modal-mask" onClick={() => !busy && setEditState(null)}>
          <div className="adm-modal" onClick={(e) => e.stopPropagation()}>
            <div className="adm-modal-head">
              <h3>编辑资源 #{editState.row.asset_id}</h3>
              <button type="button" className="adm-msg-close" onClick={() => setEditState(null)}>×</button>
            </div>
            <p className="adm-muted" style={{ marginTop: 0, marginBottom: 14 }}>
              {editState.row.status === "published"
                ? "当前为已上架资源：保存将在同一事务中 version+1 并写入 ASSET_UPDATED Outbox，异步刷新详情页、分类页与 sitemap。"
                : "当前未上架：仅更新基础信息（version 不变），不触发队列事件。"}
            </p>
            <form onSubmit={submitEdit}>
              <div className="adm-field" style={{ marginBottom: 12 }}>
                <label>标题（2–160 字）</label>
                <input value={editState.title} onChange={(e) => setEditState({ ...editState, title: e.target.value })} minLength={2} maxLength={160} required />
              </div>
              <div className="adm-field" style={{ marginBottom: 12 }}>
                <label>摘要</label>
                <textarea value={editState.summary} onChange={(e) => setEditState({ ...editState, summary: e.target.value })} maxLength={1000} placeholder="一句话说明规格与适用场景" />
              </div>
              <div className="adm-field">
                <label>标签<span className="adm-hint">逗号分隔，最多 20 个</span></label>
                <input value={editState.tags} onChange={(e) => setEditState({ ...editState, tags: e.target.value })} />
              </div>
              <div className="adm-modal-actions">
                <button type="button" className="adm-btn" onClick={() => setEditState(null)}>取消</button>
                <button type="submit" className="adm-btn adm-btn-primary" disabled={busy}>{busy ? "保存中…" : editState.row.status === "published" ? "保存并重发" : "保存"}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {reasonState && (
        <div className="adm-modal-mask" onClick={() => !busy && setReasonState(null)}>
          <div className="adm-modal" onClick={(e) => e.stopPropagation()}>
            <div className="adm-modal-head">
              <h3>{reasonState.action === "reject" ? `退回资源 #${reasonState.row.asset_id}` : `下架资源 #${reasonState.row.asset_id}`}</h3>
              <button type="button" className="adm-msg-close" onClick={() => setReasonState(null)}>×</button>
            </div>
            <form onSubmit={submitReasonModal}>
              <div className="adm-field">
                <label>{reasonState.action === "reject" ? "退回原因（记录到审核历史与失败原因）" : "下架原因（记录到审核历史）"}</label>
                <textarea
                  value={reasonState.reason}
                  onChange={(e) => setReasonState({ ...reasonState, reason: e.target.value })}
                  maxLength={500}
                  autoFocus
                  placeholder={reasonState.action === "reject" ? "例如：尺寸参数有误 / 预览图不清晰" : "例如：临时下架修订 / 版权申诉核查"}
                />
              </div>
              {reasonState.action === "unpublish" && (
                <p className="adm-muted" style={{ marginBottom: 0 }}>下架会同事务写入 ASSET_UNPUBLISHED Outbox，前台立即不可下载，sitemap 与缓存异步移除。</p>
              )}
              <div className="adm-modal-actions">
                <button type="button" className="adm-btn" onClick={() => setReasonState(null)}>取消</button>
                <button type="submit" className={`adm-btn ${reasonState.action === "unpublish" ? "adm-btn-danger" : "adm-btn-primary"}`} disabled={busy}>
                  确认{reasonState.action === "reject" ? "退回" : "下架"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
