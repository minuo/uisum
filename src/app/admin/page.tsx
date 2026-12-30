"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";

type Category = { id: number; slug: string; name: string; depth: number };
type AssetRow = {
  asset_id: number;
  slug: string;
  title: string;
  kind: string;
  status: string;
  preview_status: string;
  preview_fail_reason: string | null;
  version: number;
  categories: string[];
  file_formats: string[];
  updated_at: string;
};
type Detail = Record<string, unknown> & { files?: unknown[]; outbox?: unknown[] };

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

function slugify(name: string): string {
  return name
    .replace(/\.(bundle\.)?zip$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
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
  const [msg, setMsg] = useState<{ type: "ok" | "err" | "info"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const [assets, setAssets] = useState<AssetRow[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [filterStatus, setFilterStatus] = useState("");
  const [filterQ, setFilterQ] = useState("");
  const [detailMap, setDetailMap] = useState<Record<number, Detail | null>>({});

  const [file, setFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [kind, setKind] = useState<"3d" | "2d">("3d");
  const [catSlugs, setCatSlugs] = useState<string[]>([]);
  const [tags, setTags] = useState("");
  const [sourceStmt, setSourceStmt] = useState("自产建模，由本地预处理工具打包");
  const [licenseStmt, setLicenseStmt] = useState("CC0-1.0 公有领域奉献");
  const inputRef = useRef<HTMLInputElement>(null);

  const loadList = useCallback(async (status = filterStatus, q = filterQ) => {
    const params = new URLSearchParams();
    if (status) params.set("status", status);
    if (q) params.set("q", q);
    const res = await fetch(`${API}/assets/?${params.toString()}`, { credentials: "same-origin", cache: "no-store" });
    const data = await readJson(res);
    if (!res.ok) throw new Error(errorMessage(res, data));
    setAssets((data.items as AssetRow[]) ?? []);
  }, [filterStatus, filterQ]);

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
        const catRes = await fetch(`${API}/categories/`, { credentials: "same-origin", cache: "no-store" });
        if (catRes.ok) {
          const catData = await readJson(catRes);
          setCategories((catData.items as Category[]) ?? []);
        }
      } catch (e) {
        setMsg({ type: "err", text: e instanceof Error ? e.message : String(e) });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
      setMsg({ type: "ok", text: "登录成功。令牌已保存为 httpOnly Cookie，有效期 12 小时。" });
      await loadList("", "");
      const catRes = await fetch(`${API}/categories/`, { credentials: "same-origin", cache: "no-store" });
      if (catRes.ok) {
        const catData = await readJson(catRes);
        setCategories((catData.items as Category[]) ?? []);
      }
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
    setMsg({ type: "info", text: "步骤 1/4：创建资源草稿…" });
    try {
      const createRes = await fetch(`${API}/assets/`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug,
          title,
          kind,
          category_slugs: catSlugs,
          tags: tags.split(/[,，\s]+/).filter(Boolean),
          source_statement: sourceStmt,
          license_statement: licenseStmt,
        }),
      });
      const created = await readJson(createRes);
      if (!createRes.ok) throw new Error(errorMessage(createRes, created));
      const assetId = Number(created.asset_id);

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

      setMsg({ type: "info", text: `步骤 3/4：投递 Worker 校验任务（#${assetId}）…` });
      const compRes = await fetch(`${API}/assets/${assetId}/bundle/complete/`, {
        method: "POST",
        credentials: "same-origin",
      });
      const compData = await readJson(compRes);
      if (!compRes.ok) throw new Error(errorMessage(compRes, compData));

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
      await loadList();
      if (detail.status === "reviewed") {
        setMsg({ type: "ok", text: `资源 #${assetId} 校验通过，已进入待审核（reviewed）。确认无误后点击列表中的「发布」。` });
        setFile(null);
        setSlug("");
        setTitle("");
        setSlugTouched(false);
      } else {
        setMsg({ type: "err", text: `资源 #${assetId} 校验未通过：${String(detail.preview_fail_reason ?? "超时或未知状态，请点击详情查看")}` });
      }
    } catch (e) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : String(e) });
      await loadList().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  async function doAction(row: AssetRow, action: "publish" | "reject" | "unpublish") {
    let reason: string | undefined;
    if (action !== "publish") {
      reason = window.prompt(action === "reject" ? "请输入退回原因（会展示在失败原因中）：" : "请输入下架原因：") ?? undefined;
      if (reason === undefined) return;
    }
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
      setMsg({
        type: "ok",
        text: action === "publish"
          ? `资源 #${row.asset_id} 已发布（Outbox 将异步同步 sitemap / 缓存）。`
          : action === "reject"
            ? `资源 #${row.asset_id} 已退回。`
            : `资源 #${row.asset_id} 已下架。`,
      });
      await loadList();
    } catch (e) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  async function toggleDetail(id: number) {
    if (detailMap[id] !== undefined) {
      setDetailMap((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      return;
    }
    const res = await fetch(`${API}/assets/${id}/`, { credentials: "same-origin", cache: "no-store" });
    const data = await readJson(res);
    if (res.ok) setDetailMap((prev) => ({ ...prev, [id]: data as Detail }));
  }

  if (authed === null) {
    return <div className="adm-wrap"><p className="adm-muted">正在检查会话…</p></div>;
  }

  if (!authed) {
    return (
      <div className="adm-wrap">
        <div className="adm-card" style={{ maxWidth: 440, margin: "80px auto" }}>
          <h2>UISUM 管理后台登录</h2>
          <p className="adm-muted" style={{ marginBottom: 14 }}>
            需本机 IP 在白名单内，令牌与 .env.local 的 ADMIN_API_TOKEN / ADMIN_CSRF_TOKEN 一致。
          </p>
          {msg && <div className={`adm-msg adm-msg-${msg.type}`}>{msg.text}</div>}
          <form onSubmit={handleLogin}>
            <div className="adm-field" style={{ marginBottom: 12 }}>
              <label>Admin Token</label>
              <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="ADMIN_API_TOKEN" required />
            </div>
            <div className="adm-field" style={{ marginBottom: 16 }}>
              <label>CSRF Token</label>
              <input type="password" value={csrf} onChange={(e) => setCsrf(e.target.value)} placeholder="ADMIN_CSRF_TOKEN" required />
            </div>
            <button className="adm-btn adm-btn-primary" type="submit" disabled={busy}>{busy ? "校验中…" : "登录"}</button>
            <a href="/" className="adm-muted" style={{ marginLeft: 14, fontSize: 13 }}>返回前台</a>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="adm-wrap">
      <div className="adm-top">
        <div>
          <h1>UISUM 管理后台</h1>
          <p>本地预处理 → bundle.zip 上传 → Worker 校验 → 人工审核发布</p>
        </div>
        <div className="adm-links">
          <a href="/" target="_blank" rel="noreferrer">打开前台 ↗</a>
          <a href="/sitemap-assets.xml" target="_blank" rel="noreferrer">sitemap ↗</a>
          <button className="adm-btn" onClick={handleLogout}>退出登录</button>
        </div>
      </div>

      {msg && <div className={`adm-msg adm-msg-${msg.type}`}>{msg.text}</div>}

      <div className="adm-card">
        <h2>上传新资源（bundle.zip）</h2>
        <form onSubmit={uploadAndValidate}>
          <div
            className={`adm-drop${dragOver ? " over" : ""}`}
            onClick={() => inputRef.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => { e.preventDefault(); setDragOver(false); pickFile(e.dataTransfer.files?.[0] ?? null); }}
          >
            {file ? (
              <span><strong>{file.name}</strong>（{(file.size / 1024).toFixed(1)} KB）— 点击可重新选择</span>
            ) : (
              <span>拖拽 <code>*.bundle.zip</code> 到这里，或点击选择文件（上限 50 MB）</span>
            )}
            <input ref={inputRef} type="file" accept=".zip,application/zip" hidden onChange={(e) => pickFile(e.target.files?.[0] ?? null)} />
          </div>

          <div className="adm-grid2">
            <div className="adm-field">
              <label>标题（2–160 字）</label>
              <input value={title} onChange={(e) => setTitle(e.target.value)} required minLength={2} placeholder="例如：六角法兰轴承座 STL 模型" />
            </div>
            <div className="adm-field">
              <label>URL slug（小写字母/数字/连字符）</label>
              <input value={slug} onChange={(e) => { setSlug(e.target.value); setSlugTouched(true); }} pattern="[a-z0-9]+(-[a-z0-9]+)*" required placeholder="hex-flange-bearing" />
            </div>
            <div className="adm-field">
              <label>类型</label>
              <select value={kind} onChange={(e) => setKind(e.target.value as "3d" | "2d")}>
                <option value="3d">3D 模型（4 张转台 WebP 必要）</option>
                <option value="2d">2D 图纸（PDF + 低分辨率首屏图必要）</option>
              </select>
            </div>
            <div className="adm-field">
              <label>标签（逗号分隔，最多 20 个）</label>
              <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="bearing, 法兰, stl" />
            </div>
            <div className="adm-field">
              <label>来源声明（必填，合规硬门槛）</label>
              <input value={sourceStmt} onChange={(e) => setSourceStmt(e.target.value)} required />
            </div>
            <div className="adm-field">
              <label>授权声明（必填，合规硬门槛）</label>
              <input value={licenseStmt} onChange={(e) => setLicenseStmt(e.target.value)} required />
            </div>
          </div>

          <div className="adm-field" style={{ marginTop: 12, marginBottom: 16 }}>
            <label>分类（选 1–3 个，须已存在于数据库）</label>
            {categories.length === 0 ? (
              <p className="adm-muted">数据库中暂无分类，请先插入 categories 数据。</p>
            ) : (
              <div className="adm-cats">
                {categories.map((c) => (
                  <label key={c.id} className="adm-cat">
                    <input
                      type="checkbox"
                      checked={catSlugs.includes(c.slug)}
                      onChange={(e) => setCatSlugs((prev) =>
                        e.target.checked
                          ? (prev.length >= 3 ? prev : [...prev, c.slug])
                          : prev.filter((s) => s !== c.slug),
                      )}
                    />
                    {c.name} <span className="adm-muted">({c.slug})</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          <button className="adm-btn adm-btn-primary" type="submit" disabled={busy || catSlugs.length === 0}>
            {busy ? "处理中…" : "上传 bundle 并执行校验"}
          </button>
          {catSlugs.length === 0 && <span className="adm-muted" style={{ marginLeft: 10 }}>请先选择至少 1 个分类</span>}
        </form>
      </div>

      <div className="adm-card">
        <div className="adm-bar">
          <h2 style={{ margin: 0 }}>资源列表（{assets.length}）</h2>
          <select value={filterStatus} onChange={(e) => { setFilterStatus(e.target.value); loadList(e.target.value, filterQ).catch(() => undefined); }} style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}>
            <option value="">全部状态</option>
            {Object.entries(STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}（{k}）</option>)}
          </select>
          <input
            className="adm-input"
            style={{ width: 220 }}
            value={filterQ}
            onChange={(e) => setFilterQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") loadList(filterStatus, filterQ).catch(() => undefined); }}
            placeholder="搜索标题 / slug 后回车"
          />
          <button className="adm-btn" disabled={busy} onClick={() => loadList().then(() => setMsg({ type: "info", text: "列表已刷新" })).catch((e) => setMsg({ type: "err", text: String(e) }))}>刷新</button>
        </div>

        <div style={{ overflowX: "auto" }}>
          <table className="adm-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>资源</th>
                <th>分类</th>
                <th>状态</th>
                <th>预览校验</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {assets.length === 0 && (
                <tr><td colSpan={6} className="adm-muted" style={{ padding: 24, textAlign: "center" }}>暂无符合条件的资源</td></tr>
              )}
              {assets.map((row) => (
                <Fragment key={row.asset_id}>
                  <tr>
                    <td className="adm-muted">#{row.asset_id}</td>
                    <td>
                      <strong>{row.title}</strong>
                      <div className="adm-muted">
                        {row.slug} · {row.kind} · {row.file_formats.join("/") || "无文件"} · v{row.version}
                        {row.status === "published" && <> · <a href={`/assets/${row.slug}/`} target="_blank" rel="noreferrer">查看页面 ↗</a></>}
                      </div>
                    </td>
                    <td className="adm-muted">{row.categories.join(", ") || "-"}</td>
                    <td><span className={`adm-badge adm-b-${row.status}`}>{STATUS_LABELS[row.status] ?? row.status}</span></td>
                    <td>
                      <span className="adm-muted">{row.preview_status}</span>
                      {row.preview_fail_reason && <div className="adm-err-text">{row.preview_fail_reason}</div>}
                    </td>
                    <td>
                      <div className="adm-actions">
                        {row.status === "reviewed" && (
                          <button className="adm-btn adm-btn-primary adm-btn-sm" disabled={busy} onClick={() => doAction(row, "publish")}>发布</button>
                        )}
                        {row.status !== "rejected" && row.status !== "unpublished" && (
                          <button className="adm-btn adm-btn-sm" disabled={busy} onClick={() => doAction(row, "reject")}>退回</button>
                        )}
                        {row.status === "published" && (
                          <button className="adm-btn adm-btn-danger adm-btn-sm" disabled={busy} onClick={() => doAction(row, "unpublish")}>下架</button>
                        )}
                        <button className="adm-btn adm-btn-sm" onClick={() => toggleDetail(row.asset_id)}>详情</button>
                      </div>
                    </td>
                  </tr>
                  {detailMap[row.asset_id] !== undefined && (
                    <tr key={`${row.asset_id}-detail`}>
                      <td colSpan={6}>
                        <pre className="adm-detail">{JSON.stringify(detailMap[row.asset_id], null, 2)}</pre>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
