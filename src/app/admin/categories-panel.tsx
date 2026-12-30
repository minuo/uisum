"use client";

import { useEffect, useMemo, useState } from "react";

export type AdminCategory = {
  id: number;
  slug: string;
  name: string;
  depth: number;
  parent_id: number | null;
  sort_order: number;
  is_visible: boolean;
  asset_count: number;
  published_count: number;
  subtree_asset_count: number;
  subtree_published_count: number;
};

type Notice = { type: "ok" | "warn" | "err" | "info"; text: string };

type Props = {
  categories: AdminCategory[];
  onRefresh: () => Promise<void>;
  onViewAssets: (slug: string) => void;
  onNotify: (msg: Notice) => void;
};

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

async function mutateCategory(url: string, method: "POST" | "PATCH" | "DELETE", body?: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(url, {
    method,
    credentials: "same-origin",
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await readJson(res);
  if (!res.ok) throw new Error(errorMessage(res, data));
  return data;
}

function CreateCategoryForm({
  roots,
  onCreated,
  onNotify,
}: {
  roots: AdminCategory[];
  onCreated: (createdId: number | null) => Promise<void>;
  onNotify: (msg: Notice) => void;
}) {
  const [parentId, setParentId] = useState("");
  const [segment, setSegment] = useState("");
  const [name, setName] = useState("");
  const [isVisible, setIsVisible] = useState(true);
  const [busy, setBusy] = useState(false);

  const cleanSegment = segment.trim().replace(/^\/+|\/+$/g, "");
  const previewSlug = cleanSegment ? (parentId ? `${roots.find((r) => String(r.id) === parentId)?.slug ?? ""}/${cleanSegment}` : cleanSegment) : "";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const data = await mutateCategory("/api/admin/categories/", "POST", {
        name: name.trim(),
        slug: segment.trim(),
        parent_id: parentId ? Number(parentId) : null,
        is_visible: isVisible,
      });
      const fullSlug = String(data.created_slug ?? "");
      await onCreated(typeof data.created_id === "number" ? data.created_id : null);
      setSegment("");
      setName("");
      onNotify({ type: "ok", text: `已创建分类「${name.trim()}」（slug: ${fullSlug}）。meta.json 的 classification.categories 可直接使用该 slug。` });
    } catch (err) {
      onNotify({ type: "err", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="adm-card">
      <div className="adm-card-head">
        <div>
          <h2>新建分类</h2>
          <p className="adm-card-sub">最多两层；二级 slug 只填末段，自动拼接父级前缀，默认排在同级末尾。</p>
        </div>
      </div>
      <form aria-label="新建分类表单" onSubmit={submit}>
        <div className="adm-grid2">
          <div className="adm-field">
            <label>父级分类<span className="adm-hint">留空则创建一级分类</span></label>
            <select aria-label="新建分类父级" value={parentId} onChange={(e) => setParentId(e.target.value)}>
              <option value="">（作为一级分类）</option>
              {roots.map((r) => (
                <option key={r.id} value={String(r.id)}>{r.name}（{r.slug}）</option>
              ))}
            </select>
          </div>
          <div className="adm-field">
            <label>slug 段<span className="adm-hint">小写字母/数字/连字符</span></label>
            <input
              aria-label="新分类 slug 段"
              value={segment}
              onChange={(e) => setSegment(e.target.value)}
              placeholder="如 pumps 或 globe-valves"
              maxLength={48}
              required
            />
          </div>
        </div>
        <div className="adm-field" style={{ marginTop: 12 }}>
          <label>中文名称<span className="adm-hint">前台侧栏与分类页标题展示</span></label>
          <input
            aria-label="新分类名称"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="如 泵与泵组"
            maxLength={40}
            required
          />
        </div>
        <div className="adm-cat-slug-preview">
          完整 slug：<code>{previewSlug || "（输入后预览）"}</code>
          {previewSlug && <> · 前台地址 <code>/categories/{previewSlug}/</code></>}
        </div>
        <label className="adm-cat-check">
          <input type="checkbox" checked={isVisible} onChange={(e) => setIsVisible(e.target.checked)} aria-label="新建后在前台展示" />
          <span>立即在前台侧栏与分类胶囊中展示（未勾选则先隐藏，等有资源后再开启）</span>
        </label>
        <div style={{ marginTop: 14 }}>
          <button type="submit" className="adm-btn adm-btn-primary" disabled={busy}>{busy ? "提交中…" : "新建分类"}</button>
        </div>
      </form>
    </div>
  );
}

function EditCategoryForm({
  selected,
  childCount,
  onSaved,
  onNotify,
  onViewAssets,
  onSelectAfterChange,
}: {
  selected: AdminCategory;
  childCount: number;
  onSaved: () => Promise<void>;
  onNotify: (msg: Notice) => void;
  onViewAssets: (slug: string) => void;
  onSelectAfterChange: (id: number | null) => void;
}) {
  const [name, setName] = useState(selected.name);
  const [isVisible, setIsVisible] = useState(selected.is_visible);
  const [busy, setBusy] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const canDelete = childCount === 0 && selected.asset_count === 0;
  const deleteReason = childCount > 0
    ? `含 ${childCount} 个子分类，不可直接删除`
    : selected.asset_count > 0
      ? `已挂载 ${selected.asset_count} 个资源（已上架 ${selected.published_count} 个），受外键保护不可删除`
      : "";

  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      onNotify({ type: "err", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="adm-card" aria-label="编辑分类面板">
      <div className="adm-card-head">
        <div>
          <h2>编辑：{selected.name}</h2>
          <p className="adm-card-sub">slug 与父级归属创建后锁定；资源挂载以 meta.json 为准，此处不改动资源归属。</p>
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          {selected.is_visible
            ? <span className="adm-badge adm-b-published">前台展示中</span>
            : <span className="adm-badge adm-b-draft">导航已隐藏</span>}
          <span className="adm-badge adm-b-draft">{selected.depth === 1 ? "一级分类" : "二级分类"}</span>
        </div>
      </div>

      <div className="adm-cat-stats-line">
        直接挂载 <strong>{selected.asset_count}</strong>（已上架 {selected.published_count}） ·
        子树去重 <strong>{selected.subtree_asset_count}</strong>（已上架 {selected.subtree_published_count}） ·
        sort_order = {selected.sort_order}
      </div>

      <form aria-label="编辑分类表单" onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          await mutateCategory(`/api/admin/categories/${selected.id}/`, "PATCH", { name: name.trim(), is_visible: isVisible });
          await onSaved();
          onNotify({ type: "ok", text: `分类「${selected.slug}」已保存，前台刷新后即生效。` });
        });
      }}>
        <div className="adm-field">
          <label>slug（只读锁定）<span className="adm-hint">meta.json classification.categories 填此完整路径</span></label>
          <input readOnly value={selected.slug} aria-label="当前分类 slug" />
        </div>
        <div className="adm-field" style={{ marginTop: 12 }}>
          <label>中文名称</label>
          <input value={name} onChange={(e) => setName(e.target.value)} aria-label="当前分类名称" maxLength={40} required />
        </div>
        <label className="adm-cat-check">
          <input type="checkbox" checked={isVisible} onChange={(e) => setIsVisible(e.target.checked)} aria-label="前台导航展示" />
          <span>在前台侧栏与分类胶囊中展示{selected.depth === 1 ? "（关闭后其下级子树在前台导航一并隐藏）" : ""}</span>
        </label>
        <p className="adm-hint" style={{ margin: "6px 0 0" }}>
          隐藏后直达 URL 仍可访问（页面带 noindex、不进 sitemap），不会破坏已有外链。
        </p>
        <div style={{ marginTop: 14, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button type="submit" className="adm-btn adm-btn-primary" disabled={busy}>保存名称与展示设置</button>
          <button type="button" className="adm-btn" onClick={() => onViewAssets(selected.slug)}>查看挂载资源</button>
          <a className="adm-btn" href={`/categories/${selected.slug}/`} target="_blank" rel="noreferrer" style={{ textDecoration: "none" }}>前台预览 ↗</a>
        </div>
      </form>

      <div className="adm-cat-danger-zone">
        <div className="adm-cat-move-row">
          <span style={{ fontSize: 13, fontWeight: 600, color: "#334155" }}>同级排序</span>
          <button
            type="button"
            className="adm-btn adm-btn-sm"
            aria-label="上移所选分类"
            disabled={busy}
            onClick={() => void run(async () => {
              const r = await mutateCategory(`/api/admin/categories/${selected.id}/`, "PATCH", { move: "up" });
              await onSaved();
              onNotify({ type: "ok", text: r.moved ? `「${selected.name}」已上移一位。` : `「${selected.name}」已在同级最前，顺序未变。` });
            })}
          >↑ 上移一位</button>
          <button
            type="button"
            className="adm-btn adm-btn-sm"
            aria-label="下移所选分类"
            disabled={busy}
            onClick={() => void run(async () => {
              const r = await mutateCategory(`/api/admin/categories/${selected.id}/`, "PATCH", { move: "down" });
              await onSaved();
              onNotify({ type: "ok", text: r.moved ? `「${selected.name}」已下移一位。` : `「${selected.name}」已在同级最后，顺序未变。` });
            })}
          >↓ 下移一位</button>
        </div>

        <div className="adm-cat-delete-row">
          <button
            type="button"
            className="adm-btn adm-btn-sm adm-btn-danger"
            aria-label="删除所选分类"
            disabled={!canDelete || busy}
            onClick={() => setConfirmingDelete(true)}
          >删除此分类</button>
          {!canDelete
            ? <span className="adm-hint">{deleteReason}</span>
            : <span className="adm-hint">空分类（无子分类、未挂载资源）可安全删除</span>}
        </div>

        {confirmingDelete && canDelete && (
          <div className="adm-cat-confirm-bar" role="alertdialog" aria-label="确认删除分类">
            <span>确认永久删除分类「{selected.name}」（{selected.slug}）？此操作不可恢复。</span>
            <button
              type="button"
              className="adm-btn adm-btn-sm adm-btn-danger"
              aria-label="确认删除分类"
              disabled={busy}
              onClick={() => void run(async () => {
                await mutateCategory(`/api/admin/categories/${selected.id}/`, "DELETE");
                setConfirmingDelete(false);
                onSelectAfterChange(null);
                await onSaved();
                onNotify({ type: "ok", text: `已删除空分类「${selected.slug}」。` });
              })}
            >确认删除</button>
            <button type="button" className="adm-btn adm-btn-sm" disabled={busy} onClick={() => setConfirmingDelete(false)}>取消</button>
          </div>
        )}
      </div>
    </div>
  );
}

export function CategoriesPanel({ categories, onRefresh, onViewAssets, onNotify }: Props) {
  const roots = useMemo(() => categories.filter((c) => c.parent_id === null), [categories]);
  const [selectedId, setSelectedId] = useState<number | null>(null);

  useEffect(() => {
    if (selectedId !== null && categories.some((c) => c.id === selectedId)) return;
    setSelectedId(roots[0]?.id ?? null);
  }, [categories, roots, selectedId]);

  const selected = categories.find((c) => c.id === selectedId) ?? null;
  const childCount = selected ? categories.filter((c) => c.parent_id === selected.id).length : 0;

  return (
    <div className="adm-cat-panel">
      <div className="adm-card">
        <div className="adm-card-head">
          <div>
            <h2>分类管理（最多 2 层）</h2>
            <p className="adm-card-sub">
              计数由后端 SQL 实时去重统计（父级显示子树去重，子级显示直接挂载）。分类 slug 用于 <code>meta.json</code> 的 <code>classification.categories</code>；为避免旧链接 404 与换包校验失败，slug 与父级创建后锁定。
            </p>
          </div>
          <button type="button" className="adm-btn adm-btn-sm" onClick={() => void onRefresh()}>刷新分类</button>
        </div>
      </div>

      <div className="adm-cat-layout">
        <div className="adm-card" aria-label="分类树列表">
          <div className="adm-card-head">
            <h2>分类树</h2>
            <span className="adm-hint">共 {categories.length} 个节点</span>
          </div>
          {roots.length === 0 ? (
            <p className="adm-muted">暂无分类，可在右侧新建一级分类。</p>
          ) : (
            <div className="adm-cat-tree">
              {roots.map((root) => {
                const children = categories.filter((c) => c.parent_id === root.id);
                return (
                  <div key={root.id} className="adm-cat-group">
                    <div className={`adm-cat-row${selectedId === root.id ? " active" : ""}`}>
                      <button
                        type="button"
                        className="adm-cat-select-btn"
                        aria-pressed={selectedId === root.id}
                        onClick={() => setSelectedId(root.id)}
                      >
                        <span className="adm-cat-row-title">
                          <strong>▾ {root.name}</strong>
                          {!root.is_visible && <span className="adm-badge adm-b-draft">隐藏</span>}
                        </span>
                        <span className="adm-cat-row-meta">{root.slug}</span>
                        <span className="adm-cat-row-count">子树已上架 {root.subtree_published_count} · 共 {root.subtree_asset_count}</span>
                      </button>
                      <button type="button" className="adm-btn adm-btn-sm" onClick={() => onViewAssets(root.slug)}>资源</button>
                    </div>
                    {children.length > 0 && (
                      <div className="adm-cat-children">
                        {children.map((ch) => (
                          <div key={ch.id} className={`adm-cat-row child${selectedId === ch.id ? " active" : ""}`}>
                            <button
                              type="button"
                              className="adm-cat-select-btn"
                              aria-pressed={selectedId === ch.id}
                              onClick={() => setSelectedId(ch.id)}
                            >
                              <span className="adm-cat-row-title">
                                <span style={{ color: "#94a3b8" }}>└</span>
                                <span style={{ color: "#1e293b" }}>{ch.name}</span>
                                {!ch.is_visible && <span className="adm-badge adm-b-draft">隐藏</span>}
                              </span>
                              <span className="adm-cat-row-meta">{ch.slug}</span>
                              <span className="adm-cat-row-count">已上架 {ch.published_count} · 挂载 {ch.asset_count}</span>
                            </button>
                            <button type="button" className="adm-btn adm-btn-sm" onClick={() => onViewAssets(ch.slug)}>资源</button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div>
          <CreateCategoryForm
            roots={roots}
            onNotify={onNotify}
            onCreated={async (createdId) => {
              await onRefresh();
              if (createdId !== null) setSelectedId(createdId);
            }}
          />
          {selected ? (
            <EditCategoryForm
              key={selected.id}
              selected={selected}
              childCount={childCount}
              onSaved={onRefresh}
              onNotify={onNotify}
              onViewAssets={onViewAssets}
              onSelectAfterChange={setSelectedId}
            />
          ) : (
            <div className="adm-card"><p className="adm-muted">在左侧选择一个分类进行编辑。</p></div>
          )}
        </div>
      </div>
    </div>
  );
}
