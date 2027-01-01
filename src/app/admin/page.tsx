"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { TakedownsPanel } from "./takedowns-panel";
import { StatsPanel } from "./stats-panel";
import { CategoriesPanel, type AdminCategory } from "./categories-panel";
import SettingsPanel from "./settings-panel";
import {
  DEFAULT_ADMIN_ASSET_QUERY,
  adminPaginationWindow,
  buildAdminAssetListParams,
  type AdminAssetListQuery,
} from "@/lib/admin-asset-query";
import { shortCategoryName } from "@/lib/category-meta";
import {
  AdminApiError,
  adminHttpErrorMessage,
  assertAdminResponseOk,
  readAdminJson,
  type ExistingAssetRef,
} from "@/lib/admin-client-error";

type Category = AdminCategory;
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
  thumb_url?: string | null;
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
type Msg = { type: "ok" | "warn" | "err" | "info"; text: string; conflictAsset?: ExistingAssetRef | null } | null;
type EditState = { row: AssetRow; title: string; summary: string; tags: string } | null;
type ReasonState = { row: AssetRow; action: "reject" | "unpublish"; reason: string; replaceAfter?: boolean; keepFile?: boolean } | null;
type AdminTab = "stats" | "assets" | "upload" | "takedowns" | "redirects" | "categories" | "settings";

const ADMIN_NAV_ITEMS: Array<{ id: AdminTab; label: string; icon: "chart" | "list" | "upload" | "shield" | "link" | "tree" | "settings" }> = [
  { id: "stats", label: "数据看板", icon: "chart" },
  { id: "assets", label: "资源列表", icon: "list" },
  { id: "upload", label: "上传换包", icon: "upload" },
  { id: "takedowns", label: "侵权投诉", icon: "shield" },
  { id: "redirects", label: "301 映射", icon: "link" },
  { id: "categories", label: "分类管理", icon: "tree" },
  { id: "settings", label: "系统设置", icon: "settings" },
];

function AdminNavIcon({ name }: { name: string }) {
  const common = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
  switch (name) {
    case "chart":
      return <svg {...common}><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg>;
    case "list":
      return <svg {...common}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 10h18M9 10v10" /></svg>;
    case "upload":
      return <svg {...common}><path d="M12 16V4m0 0L7 9m5-5 5 5" /><path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" /></svg>;
    case "shield":
      return <svg {...common}><path d="M12 3 4 6v6c0 5 3.4 8 8 9 4.6-1 8-4 8-9V6l-8-3Z" /><path d="m9 12 2 2 4-4" /></svg>;
    case "link":
      return <svg {...common}><path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1" /><path d="M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1" /></svg>;
    case "tree":
      return <svg {...common}><rect x="9" y="3" width="6" height="5" rx="1" /><rect x="3" y="16" width="6" height="5" rx="1" /><rect x="15" y="16" width="6" height="5" rx="1" /><path d="M12 8v4m-6 4v-4h12v4" /></svg>;
    case "settings":
      return <svg {...common}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" /></svg>;
    case "collapse":
      return <svg {...common}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16M17 9l-3 3 3 3" /></svg>;
    case "expand":
      return <svg {...common}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16M13 9l3 3-3 3" /></svg>;
    case "close":
      return <svg {...common}><path d="m6 6 12 12M18 6 6 18" /></svg>;
    default:
      return null;
  }
}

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
  return readAdminJson(res);
}

function errorMessage(res: Response, data: Record<string, unknown>): string {
  return adminHttpErrorMessage(res, data);
}

export default function AdminPage() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [token, setToken] = useState("");
  const [csrf, setCsrf] = useState("");
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<AdminTab>("stats");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [pendingTakedowns, setPendingTakedowns] = useState(0);
  const [reuploadTarget, setReuploadTarget] = useState<{ asset_id: number; slug: string } | null>(null);
  const [remoteDup, setRemoteDup] = useState<{ slug: string; asset: AssetRow | null } | null>(null);
  const [redirects, setRedirects] = useState<Array<{ id: number; from_path: string; to_path: string; http_status: number; note: string | null }>>([]);
  const [rdFrom, setRdFrom] = useState("");
  const [rdTo, setRdTo] = useState("");
  const [rdNote, setRdNote] = useState("");

  const [assets, setAssets] = useState<AssetRow[]>([]);
  const [assetsTotal, setAssetsTotal] = useState(0);
  const [assetsPage, setAssetsPage] = useState(1);
  const [assetsLimit, setAssetsLimit] = useState(20);
  const [statusCounts, setStatusCounts] = useState<Record<string, number>>({});
  const [issueCount, setIssueCount] = useState(0);
  const [categories, setCategories] = useState<Category[]>([]);
  const [filterStatus, setFilterStatus] = useState("");
  const [filterIssue, setFilterIssue] = useState(false);
  const [filterCategory, setFilterCategory] = useState("");
  const [filterQ, setFilterQ] = useState("");
  const [openMoreId, setOpenMoreId] = useState<number | null>(null);
  const [loadingList, setLoadingList] = useState(false);
  const [detailMap, setDetailMap] = useState<Record<number, Detail | null>>({});
  const listQueryRef = useRef<AdminAssetListQuery>({ ...DEFAULT_ADMIN_ASSET_QUERY });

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

  const loadList = useCallback(async (query: AdminAssetListQuery, silent = false) => {
    if (!silent) setLoadingList(true);
    try {
      const qs = buildAdminAssetListParams(query).toString();
      const res = await fetch(`${API}/assets/?${qs}`, { credentials: "same-origin", cache: "no-store" });
      const data = await readJson(res);
      if (!res.ok) throw new Error(errorMessage(res, data));
      const pageFromServer = typeof data.page === "number" ? data.page : query.page;
      listQueryRef.current = { ...query, page: pageFromServer };
      setAssets((data.items as AssetRow[]) ?? []);
      setAssetsTotal(typeof data.total === "number" ? data.total : 0);
      setAssetsPage(pageFromServer);
      setAssetsLimit(query.limit);
      if (data.status_counts && typeof data.status_counts === "object") setStatusCounts(data.status_counts as Record<string, number>);
      if (typeof data.issue_count === "number") setIssueCount(data.issue_count);
    } finally {
      if (!silent) setLoadingList(false);
    }
  }, []);

  // 统一入口更新筛选条件：默认筛选/搜索/改每页条数时回到第 1 页；同步 ref 避免闭包读到旧条件。
  const applyListQuery = useCallback((patch: Partial<AdminAssetListQuery>, opts?: { resetPage?: boolean; silent?: boolean }) => {
    const cur = listQueryRef.current;
    const next: AdminAssetListQuery = { ...cur, ...patch };
    const filterChanged =
      (patch.status !== undefined && patch.status !== cur.status) ||
      (patch.category !== undefined && patch.category !== cur.category) ||
      (patch.q !== undefined && patch.q !== cur.q) ||
      (patch.issue !== undefined && patch.issue !== cur.issue) ||
      (patch.limit !== undefined && patch.limit !== cur.limit);
    if (opts?.resetPage !== false && filterChanged && patch.page === undefined) next.page = 1;
    listQueryRef.current = next;
    setFilterStatus(next.status);
    setFilterCategory(next.category);
    setFilterQ(next.q);
    setFilterIssue(next.issue);
    return loadList(next, opts?.silent ?? false);
  }, [loadList]);

  // 搜索输入防抖 300ms 自动查询（与程序化 applyListQuery 去重，不重复请求）。
  useEffect(() => {
    if (authed !== true) return;
    if (filterQ.trim() === listQueryRef.current.q) return;
    const timer = setTimeout(() => {
      void applyListQuery({ q: filterQ.trim() }).catch(() => undefined);
    }, 300);
    return () => clearTimeout(timer);
  }, [authed, filterQ, applyListQuery]);

  // 「更多」下拉菜单打开时点击页面其他区域自动关闭。
  useEffect(() => {
    if (openMoreId === null) return;
    const close = () => setOpenMoreId(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [openMoreId]);

  const fetchCategories = useCallback(async () => {
    const catRes = await fetch(`${API}/categories/`, { credentials: "same-origin", cache: "no-store" });
    if (catRes.ok) {
      const catData = await readJson(catRes);
      setCategories((catData.items as Category[]) ?? []);
    }
  }, []);

  const loadPendingTakedowns = useCallback(async () => {
    try {
      const res = await fetch(`${API}/stats/`, { credentials: "same-origin", cache: "no-store" });
      if (res.ok) {
        const data = await readJson(res);
        setPendingTakedowns(Number(data.takedowns_pending ?? 0));
      }
    } catch {
      // 角标获取失败不影响主流程
    }
  }, []);

  const loadRedirects = useCallback(async () => {
    try {
      const list = await fetch(`${API}/redirects/`, { credentials: "same-origin" }).then((r) => r.json());
      setRedirects(list.items ?? []);
    } catch {
      // 静默失败，界面保留旧列表
    }
  }, []);

  // 侧栏折叠状态持久化（仅客户端读取，避免 SSR 水合不一致）
  useEffect(() => {
    try {
      setSidebarCollapsed(window.localStorage.getItem("uisum_admin_nav_collapsed") === "1");
    } catch {
      // ignore storage errors
    }
  }, []);

  function setSidebarCollapsedPersist(next: boolean) {
    setSidebarCollapsed(next);
    try {
      window.localStorage.setItem("uisum_admin_nav_collapsed", next ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  }

  function toggleSidebarCollapsed() {
    setSidebarCollapsedPersist(!sidebarCollapsed);
  }

  function switchTab(next: AdminTab) {
    setTab(next);
    setMobileNavOpen(false);
    if (next === "redirects") void loadRedirects();
    void loadPendingTakedowns();
  }

  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileNavOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileNavOpen]);

  useEffect(() => {
    (async () => {
      const res = await fetch(`${API}/session/`, { credentials: "same-origin", cache: "no-store" });
      if (!res.ok) {
        setAuthed(false);
        return;
      }
      setAuthed(true);
      try {
        await loadList({ ...DEFAULT_ADMIN_ASSET_QUERY });
        await fetchCategories();
        void loadPendingTakedowns();
      } catch (e) {
        setMsg({ type: "err", text: e instanceof Error ? e.message : String(e) });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 新建上传页输入/自动填入 slug 时，防抖精确查询是否已被占用（避免仅依赖内存列表漏掉新开草稿）
  useEffect(() => {
    if (authed !== true || tab !== "upload" || reuploadTarget || !slug) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      fetch(`${API}/assets/?slug=${encodeURIComponent(slug)}&limit=5`, { credentials: "same-origin", cache: "no-store" })
        .then(async (res) => (res.ok ? ((await readJson(res)).items as AssetRow[] | undefined) ?? [] : []))
        .then((items) => {
          if (!cancelled) setRemoteDup({ slug, asset: items.find((a) => a.slug === slug) ?? null });
        })
        .catch(() => undefined);
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [authed, tab, reuploadTarget, slug]);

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
      void loadList(listQueryRef.current, true).catch(() => undefined);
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
      await applyListQuery({ ...DEFAULT_ADMIN_ASSET_QUERY });
      await fetchCategories();
      void loadPendingTakedowns();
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
    if (!/\.zip$/i.test(file.name) || file.size > 50 * 1024 * 1024) {
      setMsg({ type: "err", text: "本地预检未通过：仅支持不超过 50 MB 的 .zip 压缩包" });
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
        // 预检 1：精确查重 slug，提前用中文说明占用方并给出换包按钮，不打到数据库唯一键异常
        const dupCheck = await fetch(`${API}/assets/?slug=${encodeURIComponent(slug)}&limit=5`, {
          credentials: "same-origin", cache: "no-store",
        });
        const dupData = await readJson(dupCheck);
        if (dupCheck.ok && Array.isArray(dupData.items)) {
          const dup = (dupData.items as AssetRow[]).find((a) => a.slug === slug);
          if (dup) {
            const statusLabel = STATUS_LABELS[dup.status] ?? dup.status;
            throw new AdminApiError(409, {
              error: {
                code: "SLUG_CONFLICT",
                message: `URL slug「${slug}」已被资源 #${dup.asset_id}《${dup.title}》（当前状态：${statusLabel}）占用，不能重复新建。若这是同一模型的更新包，请点下方按钮改用「下架换包 / 重传」；若是一款新模型，请修改 slug。`,
                details: { existing_asset: { asset_id: dup.asset_id, slug: dup.slug, title: dup.title, status: dup.status } },
              },
            });
          }
        }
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
        if (!createRes.ok) assertAdminResponseOk(createRes, created);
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
        // 清空所有筛选并回到第 1 页，确保刚校验完的资源（updated_at 最新）在列表首行可见并展开详情。
        await applyListQuery({ ...DEFAULT_ADMIN_ASSET_QUERY });
        setTab("assets");
        void openDetail(assetId);
      } else {
        await loadList(listQueryRef.current, true).catch(() => undefined);
        setStepFailed(true);
        setMsg({ type: "err", text: `资源 #${assetId} 校验未通过：${String(detail.preview_fail_reason ?? "超时或未知状态，请切到资源列表查看详情")}` });
      }
    } catch (e) {
      setStepFailed(true);
      const conflictAsset = e instanceof AdminApiError ? e.existingAsset : null;
      setMsg({
        type: "err",
        text: e instanceof Error ? e.message : String(e),
        conflictAsset,
      });
      await loadList(listQueryRef.current, true).catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  async function runPublishLike(row: AssetRow, action: "publish" | "reject" | "unpublish", reason?: string, replaceAfter = false, keepFile = false) {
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
        } else if (replaceAfter) {
          setMsg({
            type: "ok",
            text: keepFile
              ? `资源 #${row.asset_id} 已下架。已进入换包重传模式，并已保留你刚选的 zip，直接点击「重传 bundle 并重新校验」即可。`
              : `资源 #${row.asset_id} 已下架。已进入换包重传模式，请上传新的 bundle.zip，校验通过并发布后重新上架。`,
          });
        } else {
          setMsg({ type: "ok", text: `资源 #${row.asset_id} 已下架，Outbox 正在异步清理 sitemap 与缓存。` });
        }
      }
      if (action === "unpublish" && replaceAfter) {
        setReuploadTarget({ asset_id: row.asset_id, slug: row.slug });
        if (!keepFile) {
          setFile(null);
          if (inputRef.current) inputRef.current.value = "";
        }
        setStepIndex(-1);
        setStepFailed(false);
        setSlugTouched(true);
        setTab("upload");
        setMobileNavOpen(false);
      }
      await loadList(listQueryRef.current, true);
      if (detailMap[row.asset_id]) await refreshDetail(row.asset_id);
    } catch (e) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  function openReasonModal(row: AssetRow, action: "reject" | "unpublish", replaceAfter = false, keepFile = false) {
    setReasonState({ row, action, reason: "", replaceAfter, keepFile });
  }

  async function submitReasonModal(e: React.FormEvent) {
    e.preventDefault();
    if (!reasonState) return;
    const { row, action, reason, replaceAfter, keepFile } = reasonState;
    setReasonState(null);
    await runPublishLike(row, action, reason.trim() || undefined, Boolean(replaceAfter), Boolean(keepFile));
  }

  // slug 冲突时的一键处理：已上架→下架换包（保留当前 zip）；草稿/退回/已下架→直接重传；校验中/待审核→去列表定位
  async function runConflictPrimaryAction(ref: ExistingAssetRef) {
    if (ref.status === "published") {
      const localRow = assets.find((a) => a.asset_id === ref.asset_id);
      let fullRow = localRow ?? null;
      if (!fullRow) {
        // 分页后目标资源不一定在当前页，按精确 slug 从服务端取回该资源行。
        const res = await fetch(`${API}/assets/?slug=${encodeURIComponent(ref.slug)}&limit=1`, { credentials: "same-origin", cache: "no-store" });
        const data = await readJson(res).catch(() => ({} as Record<string, unknown>));
        if (res.ok) fullRow = ((data.items as AssetRow[] | undefined) ?? []).find((a) => a.slug === ref.slug) ?? null;
      }
      if (fullRow) {
        openReasonModal(fullRow, "unpublish", true, true);
        return;
      }
      setTab("assets");
      void applyListQuery({ status: "", category: "", issue: false, q: ref.slug, page: 1 });
      return;
    }
    if (["draft", "rejected", "unpublished"].includes(ref.status)) {
      setReuploadTarget({ asset_id: ref.asset_id, slug: ref.slug });
      setStepIndex(-1);
      setStepFailed(false);
      setTab("upload");
      setMobileNavOpen(false);
      setMsg({
        type: "info",
        text: `已切换为重传资源 #${ref.asset_id}（复用原记录，不新建草稿），当前选中的 zip 已保留。点击「重传 bundle 并重新校验」即可继续。`,
      });
      return;
    }
    setTab("assets");
    setMobileNavOpen(false);
    void applyListQuery({ status: "", category: "", issue: false, q: ref.slug, page: 1 }).catch(() => undefined);
    setMsg({
      type: "info",
      text: `已定位到资源 #${ref.asset_id}《${ref.title}》（当前状态：${STATUS_LABELS[ref.status] ?? ref.status}）。若正在校验请稍候；若待审核，可先「退回」或在列表操作换包。`,
    });
  }

  function openConflictInList(ref: ExistingAssetRef) {
    setTab("assets");
    void applyListQuery({ status: "", category: "", issue: false, q: ref.slug, page: 1 }).catch(() => undefined);
  }

  function conflictPrimaryLabel(ref: ExistingAssetRef): string {
    if (ref.status === "published") return "下架该资源并换包（用当前 zip）";
    if (["draft", "rejected", "unpublished"].includes(ref.status)) return `直接重传到资源 #${ref.asset_id}（用当前 zip）`;
    return `去资源列表处理 #${ref.asset_id}`;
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
      await loadList(listQueryRef.current, true);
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

  const allStatusTotal = Object.values(statusCounts).reduce((sum, n) => sum + n, 0);
  const totalPages = Math.max(1, Math.ceil(assetsTotal / assetsLimit));
  const catNameOf = (slug: string) => categories.find((c) => c.slug === slug)?.name ?? shortCategoryName(slug, slug);
  const activeNavItem = ADMIN_NAV_ITEMS.find((n) => n.id === tab) ?? ADMIN_NAV_ITEMS[0];
  const dupAsset = !reuploadTarget && slug
    ? (remoteDup && remoteDup.slug === slug ? remoteDup.asset : (assets.find((a) => a.slug === slug) ?? null))
    : null;
  const filePrecheck = file
    ? !/\.zip$/i.test(file.name)
      ? { ok: false as const, text: "预检未通过：文件扩展名必须为 .zip" }
      : file.size > 50 * 1024 * 1024
        ? { ok: false as const, text: `预检未通过：${formatBytes(file.size)} 超出 50 MB 单包上限` }
        : { ok: true as const, text: `本地预检通过：${file.name}（${formatBytes(file.size)}）· 单文件 ≤ 50 MB` }
    : null;

  // 移动端抽屉打开时始终按展开态渲染（避免桌面折叠记忆导致移动抽屉只剩图标）
  const compactNav = sidebarCollapsed && !mobileNavOpen;

  return (
    <div className="adm-page">
      <div
        className={`adm-sidebar-mask${mobileNavOpen ? " open" : ""}`}
        onClick={() => setMobileNavOpen(false)}
        aria-hidden="true"
      />
      <aside
        className={`adm-sidebar${sidebarCollapsed ? " collapsed" : ""}${mobileNavOpen ? " mobile-open" : ""}`}
        data-collapsed={sidebarCollapsed ? "true" : "false"}
        aria-label="后台主导航"
      >
        <div className="adm-sidebar-top">
          <div className={`adm-sidebar-brand${compactNav ? " compact" : ""}`}>
            <a
              href="/"
              target="_blank"
              rel="noreferrer"
              className={`adm-sidebar-brand-link${compactNav ? " compact" : ""}`}
              title="打开前台首页（新窗口）"
              aria-label="打开前台首页"
            >
              <span className="adm-sidebar-logo">U</span>
              {!compactNav && (
                <span>
                  <span className="adm-sidebar-title">UISUM 控制台</span>
                  <span className="adm-sidebar-sub">Admin Console</span>
                </span>
              )}
            </a>
            {!compactNav && (
              <button
                type="button"
                className="adm-mobile-close-btn"
                aria-label="关闭导航菜单"
                title="关闭导航菜单"
                onClick={() => setMobileNavOpen(false)}
              >
                <AdminNavIcon name="close" />
              </button>
            )}
          </div>
          {!compactNav && <div className="adm-nav-group-label">工作台</div>}
          <nav className="adm-nav">
            {ADMIN_NAV_ITEMS.map((item) => {
              const badge =
                item.id === "takedowns" && pendingTakedowns > 0
                  ? { text: pendingTakedowns > 99 ? "99+" : String(pendingTakedowns), warn: true }
                  : item.id === "assets" && issueCount > 0
                    ? { text: issueCount > 99 ? "99+" : String(issueCount), warn: false }
                    : null;
              return (
                <button
                  key={item.id}
                  type="button"
                  title={compactNav ? item.label : undefined}
                  aria-current={tab === item.id ? "page" : undefined}
                  className={`adm-nav-item${tab === item.id ? " active" : ""}${compactNav ? " justify-center" : ""}`}
                  onClick={() => {
                    if (item.id === "upload") {
                      setReuploadTarget(null);
                      setSlug("");
                      setTitle("");
                      setSummary("");
                      setSlugTouched(false);
                    }
                    switchTab(item.id);
                  }}
                >
                  <AdminNavIcon name={item.icon} />
                  {!compactNav && <span className="adm-nav-label">{item.label}</span>}
                  {!compactNav && badge && <span className={`adm-nav-badge${badge.warn ? " warn" : ""}`}>{badge.text}</span>}
                </button>
              );
            })}
          </nav>
        </div>
        {!compactNav && (
          <div className="adm-sidebar-bottom">
            <div className="adm-security-note">
              <div><span className="ok-dot" />IP 白名单校验已启用</div>
              <div style={{ paddingLeft: 12, color: "#64748b" }}>双令牌会话 · 有效期 12h</div>
            </div>
          </div>
        )}
      </aside>

      <div className={`adm-main${sidebarCollapsed ? " sidebar-collapsed" : ""}`}>
        <header className="adm-topbar">
          <div className="adm-topbar-left">
            <button type="button" className="adm-mobile-menu-btn" onClick={() => setMobileNavOpen(true)} aria-label="打开后台导航">☰</button>
            <button
              type="button"
              className="adm-topbar-collapse-btn"
              aria-label="切换侧栏折叠"
              aria-expanded={!sidebarCollapsed}
              title={sidebarCollapsed ? "展开侧栏" : "收起侧栏"}
              onClick={toggleSidebarCollapsed}
            >
              <AdminNavIcon name={sidebarCollapsed ? "expand" : "collapse"} />
            </button>
            <span className="adm-topbar-title">{tab === "upload" && reuploadTarget ? "上传换包（重传模式）" : activeNavItem?.label ?? "管理后台"}</span>
            <span className="adm-env">本地环境</span>
          </div>
          <div className="adm-header-links">
            <a href="/" target="_blank" rel="noreferrer">前台首页 ↗</a>
            <a href="/sitemap-assets.xml" target="_blank" rel="noreferrer">sitemap ↗</a>
            <button className="adm-btn adm-btn-sm" onClick={handleLogout}>退出登录</button>
          </div>
        </header>

      <div className="adm-shell">
        {msg && (
          <div className="adm-msg-wrap">
            <div className={`adm-msg adm-msg-${msg.type}`}>
              <div className="adm-msg-body">
                <div>{msg.text}</div>
                {msg.conflictAsset && (
                  <div className="adm-msg-actions" data-testid="conflict-msg-actions">
                    <button type="button" className="adm-btn adm-btn-sm adm-btn-primary" disabled={busy} onClick={() => runConflictPrimaryAction(msg.conflictAsset!)}>
                      {conflictPrimaryLabel(msg.conflictAsset)}
                    </button>
                    <button type="button" className="adm-btn adm-btn-sm" onClick={() => openConflictInList(msg.conflictAsset!)}>
                      在列表查看该资源
                    </button>
                  </div>
                )}
              </div>
              <button type="button" className="adm-msg-close" onClick={() => setMsg(null)} aria-label="关闭提示">×</button>
            </div>
          </div>
        )}

        {tab === "assets" ? (
          <>
            <div className="adm-status-tabs" role="group" aria-label="按状态筛选资源">
              <button
                type="button"
                className={`adm-status-tab${filterStatus === "" && !filterIssue ? " active" : ""}`}
                aria-pressed={filterStatus === "" && !filterIssue}
                onClick={() => { void applyListQuery({ status: "", issue: false }); }}
              >
                全部<span className="adm-status-tab-count">{allStatusTotal}</span>
              </button>
              {Object.entries(STATUS_LABELS).map(([k, v]) => {
                const active = filterStatus === k && !filterIssue;
                return (
                  <button
                    key={k}
                    type="button"
                    className={`adm-status-tab${active ? " active" : ""}`}
                    aria-pressed={active}
                    onClick={() => { void applyListQuery({ status: k, issue: false }); }}
                  >
                    {v}<span className="adm-status-tab-count">{statusCounts[k] ?? 0}</span>
                  </button>
                );
              })}
              <div className="adm-status-tabs-spacer" />
              <button
                type="button"
                className={`adm-status-issue-btn${filterIssue ? " active" : ""}`}
                aria-pressed={filterIssue}
                onClick={() => { void applyListQuery(filterIssue ? { issue: false } : { issue: true, status: "" }); }}
                title="仅显示最近一条 Outbox 事件未处理完成（pending / processing / failed）的资源"
              >
                异常同步 {issueCount}
              </button>
            </div>

            <div className="adm-card">
              <div className="adm-bar" style={{ marginBottom: 14 }}>
                <select
                  className="adm-select"
                  aria-label="按分类筛选"
                  value={filterCategory}
                  onChange={(e) => { void applyListQuery({ category: e.target.value }).catch((err) => setMsg({ type: "err", text: String(err) })); }}
                  style={{ maxWidth: 200 }}
                >
                  <option value="">全部分类</option>
                  {categories.filter((c) => !c.slug.includes("/")).map((p) => (
                    <Fragment key={p.slug}>
                      <option value={p.slug}>{p.name}（全部子类）</option>
                      {categories.filter((ch) => ch.slug.startsWith(`${p.slug}/`)).map((ch) => (
                        <option key={ch.slug} value={ch.slug}>　└ {ch.name}</option>
                      ))}
                    </Fragment>
                  ))}
                </select>
                <input
                  className="adm-input"
                  style={{ width: 240 }}
                  aria-label="搜索资源"
                  value={filterQ}
                  onChange={(e) => setFilterQ(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") void applyListQuery({ q: filterQ.trim() }).catch(() => undefined); }}
                  placeholder="搜索标题 / slug / #ID（自动查询）"
                />
                <button
                  className="adm-btn"
                  disabled={loadingList}
                  onClick={() => { void applyListQuery({ ...DEFAULT_ADMIN_ASSET_QUERY }, { resetPage: false }).then(() => setMsg({ type: "info", text: "列表已重置并刷新" })).catch(() => undefined); }}
                >
                  {loadingList ? "加载中…" : "重置 / 刷新"}
                </button>
                <div className="adm-bar-spacer" />
                <button className="adm-btn adm-btn-primary" onClick={() => { setReuploadTarget(null); setFile(null); setSlug(""); setSlugTouched(false); setTab("upload"); }}>+ 上传 bundle.zip</button>
              </div>

              <div className="adm-table-wrap">
                <table className="adm-table">
                  <thead>
                    <tr>
                      <th style={{ minWidth: 290 }}>资源（点行展开详情）</th>
                      <th style={{ minWidth: 100 }}>分类</th>
                      <th style={{ minWidth: 110 }}>状态 / 预览</th>
                      <th style={{ minWidth: 150 }}>缓存同步 (Outbox)</th>
                      <th style={{ width: 96 }}>更新时间</th>
                      <th style={{ minWidth: 200 }}>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {assets.length === 0 && (
                      <tr><td colSpan={6} className="adm-muted" style={{ padding: 32, textAlign: "center" }}>{loadingList ? "加载中…" : "暂无符合条件的资源"}</td></tr>
                    )}
                    {assets.map((row) => {
                      const expanded = Object.prototype.hasOwnProperty.call(detailMap, row.asset_id);
                      const hasMoreActions = row.status === "published" || ["reviewed", "draft", "uploaded"].includes(row.status);
                      return (
                        <Fragment key={row.asset_id}>
                          <tr className={`adm-row${expanded ? " adm-row-open" : ""}`} onClick={() => void toggleDetail(row.asset_id)}>
                            <td>
                              <div className="adm-asset-cell">
                                {row.thumb_url ? (
                                  <img src={row.thumb_url} alt="" className="adm-thumb" loading="lazy" />
                                ) : (
                                  <span className="adm-thumb-placeholder">无预览</span>
                                )}
                                <div className="adm-asset-info">
                                  <div className="adm-title">{row.title}</div>
                                  <div className="adm-meta">
                                    <span className="adm-mono">#{row.asset_id} · {row.slug}</span>
                                    <span>·</span>
                                    <span>{row.kind.toUpperCase()}</span>
                                    <span className="adm-mono">{row.file_formats.join("/").toUpperCase() || "-"}</span>
                                    <span className="adm-mono">v{row.version}</span>
                                    {row.status === "published" && (
                                      <>
                                        <span>·</span>
                                        <a href={`/assets/${row.slug}/`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>查看前台 ↗</a>
                                      </>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td>
                              <div className="adm-chips">
                                {row.categories.map((c) => <span key={c} className="adm-chip" title={c}>{catNameOf(c)}</span>)}
                                {row.categories.length === 0 && <span className="adm-muted">-</span>}
                              </div>
                            </td>
                            <td>
                              <span className={`adm-badge adm-b-${row.status}`}>{STATUS_LABELS[row.status] ?? row.status}</span>
                              <div className="adm-muted" style={{ marginTop: 3 }}>预览 {row.preview_status}</div>
                              {row.preview_fail_reason && <div className="adm-err-oneline" title={row.preview_fail_reason}>{row.preview_fail_reason}</div>}
                            </td>
                            <td>{renderOutboxCell(row)}</td>
                            <td className="adm-muted" title={row.updated_at}>{formatTime(row.updated_at)}</td>
                            <td onClick={(e) => e.stopPropagation()}>
                              <div className="adm-actions" style={{ maxWidth: 240 }}>
                                {row.status === "reviewed" && (
                                  <button className="adm-btn adm-btn-primary adm-btn-sm" disabled={busy} onClick={() => void runPublishLike(row, "publish")}>发布</button>
                                )}
                                {row.status === "published" && (
                                  <button
                                    className="adm-btn adm-btn-sm"
                                    disabled={busy}
                                    onClick={() => openReasonModal(row, "unpublish", true)}
                                    title="下架当前版本并跳转上传页绑定重传（原「下架并换包」）"
                                  >
                                    换包
                                  </button>
                                )}
                                {row.status === "unpublished" && (
                                  <button className="adm-btn adm-btn-primary adm-btn-sm" disabled={busy} onClick={() => void runPublishLike(row, "publish")}>重新上架</button>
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
                                <button className="adm-btn adm-btn-sm" onClick={() => void toggleDetail(row.asset_id)}>{expanded ? "收起" : "详情"}</button>
                                {hasMoreActions && (
                                  <div className="adm-more-wrap">
                                    <button
                                      type="button"
                                      className="adm-btn adm-btn-sm"
                                      aria-label={`更多操作 #${row.asset_id}`}
                                      aria-expanded={openMoreId === row.asset_id}
                                      onClick={(e) => { e.stopPropagation(); setOpenMoreId(openMoreId === row.asset_id ? null : row.asset_id); }}
                                    >更多 ▾</button>
                                    {openMoreId === row.asset_id && (
                                      <div className="adm-more-menu" role="menu">
                                        {row.status === "published" && (
                                          <>
                                            <button type="button" role="menuitem" className="adm-more-item" disabled={busy} onClick={() => { setOpenMoreId(null); void runPublishLike(row, "publish"); }}>重同步缓存</button>
                                            <button type="button" role="menuitem" className="adm-more-item danger" disabled={busy} onClick={() => { setOpenMoreId(null); openReasonModal(row, "unpublish"); }}>下架资源</button>
                                          </>
                                        )}
                                        {["reviewed", "draft", "uploaded"].includes(row.status) && (
                                          <button type="button" role="menuitem" className="adm-more-item danger" disabled={busy} onClick={() => { setOpenMoreId(null); openReasonModal(row, "reject"); }}>退回资源</button>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            </td>
                          </tr>
                          {expanded && (
                            <tr className="adm-detail-row">
                              <td colSpan={6}>{renderDetail(detailMap[row.asset_id] ?? null)}</td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="adm-pagination" aria-label="资源列表分页">
                <div>共 <strong>{assetsTotal}</strong> 条 · 第 {assetsPage} / {totalPages} 页</div>
                <div className="adm-page-controls">
                  <label>
                    每页
                    <select
                      aria-label="每页条数"
                      value={assetsLimit}
                      onChange={(e) => { void applyListQuery({ limit: Number(e.target.value), page: 1 }); }}
                    >
                      <option value={20}>20</option>
                      <option value={50}>50</option>
                      <option value={100}>100</option>
                    </select>
                  </label>
                  <button
                    type="button"
                    className="adm-btn adm-btn-sm"
                    aria-label="上一页"
                    disabled={assetsPage <= 1 || loadingList}
                    onClick={() => { void applyListQuery({ page: assetsPage - 1 }, { resetPage: false }); }}
                  >上一页</button>
                  {adminPaginationWindow(assetsPage, totalPages).map((p, idx) =>
                    p === "ellipsis" ? (
                      <span key={`ellipsis-${idx}`} className="adm-page-ellipsis">…</span>
                    ) : (
                      <button
                        key={p}
                        type="button"
                        className={`adm-page-num${p === assetsPage ? " active" : ""}`}
                        aria-current={p === assetsPage ? "page" : undefined}
                        aria-label={`第 ${p} 页`}
                        disabled={loadingList}
                        onClick={() => { if (p !== assetsPage) void applyListQuery({ page: p }, { resetPage: false }); }}
                      >{p}</button>
                    ),
                  )}
                  <button
                    type="button"
                    className="adm-btn adm-btn-sm"
                    aria-label="下一页"
                    disabled={assetsPage >= totalPages || loadingList}
                    onClick={() => { void applyListQuery({ page: assetsPage + 1 }, { resetPage: false }); }}
                  >下一页</button>
                </div>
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

              {reuploadTarget && (
                <div className="adm-reupload-box">
                  <div>
                    <div className="adm-muted">目标资源（已绑定重传，不新建草稿）</div>
                    <div className="adm-mono" style={{ fontSize: 13, fontWeight: 700, color: "#0f172a", marginTop: 3 }}>{reuploadTarget.slug}</div>
                  </div>
                  <span className="adm-badge adm-b-pending">资源 ID #{reuploadTarget.asset_id}</span>
                </div>
              )}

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
              {filePrecheck && (
                <div className={`adm-precheck ${filePrecheck.ok ? "ok" : "err"}`} style={{ marginTop: -8 }} role="status">
                  <span>{filePrecheck.ok ? "✓" : "✕"} {filePrecheck.text}</span>
                  <span className="adm-mono" style={{ opacity: 0.75 }}>{filePrecheck.ok ? "READY → Worker 9 步校验" : "BLOCKED"}</span>
                </div>
              )}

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
                    <option value="2d">2D 图纸（DWG/ZIP 下载 + 预览页必要，PDF 可选）</option>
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
              {dupAsset && (() => {
                const dup = dupAsset;
                return (
                  <div className="adm-dup-box" role="alert" data-testid="duplicate-slug-hint">
                    <div className="adm-dup-title">⚠ 该 slug 已存在，不能重复新建同名资源</div>
                    <div className="adm-dup-desc">
                      已被现有资源 <strong>#{dup.asset_id}《{dup.title}》</strong>（当前状态：<strong>{STATUS_LABELS[dup.status] ?? dup.status}</strong>）占用。
                      {dup.status === "published"
                        ? "若这是同一模型的更新包，请改用「下架并换包」：先临时下架线上旧包，用当前 zip 重传并校验通过后重新发布上架。"
                        : ["draft", "rejected", "unpublished"].includes(dup.status)
                          ? "若要继续完善这条记录，请直接复用它的重传模式，不要另建草稿。"
                          : "该资源正在流转中（校验中或待审核），可先去资源列表查看其状态。"}
                    </div>
                    <div className="adm-dup-actions">
                      <button type="button" className="adm-btn adm-btn-sm adm-btn-primary" disabled={busy} onClick={() => runConflictPrimaryAction({ asset_id: dup.asset_id, slug: dup.slug, title: dup.title, status: dup.status })}>
                        {conflictPrimaryLabel(dup)}
                      </button>
                      <button type="button" className="adm-btn adm-btn-sm" onClick={() => openConflictInList({ asset_id: dup.asset_id, slug: dup.slug, title: dup.title, status: dup.status })}>
                        去列表查看 #{dup.asset_id}
                      </button>
                    </div>
                  </div>
                );
              })()}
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
                    <td><a href={r.from_path} target="_blank" rel="noreferrer" style={{ color: "#009438", fontSize: 12 }}>访问旧路径 ↗</a></td>
                  </tr>
                ))}
                {redirects.length === 0 && <tr><td colSpan={5} className="adm-muted" style={{ padding: 20, textAlign: "center" }}>暂无 301 映射记录</td></tr>}
              </tbody>
            </table>
          </div>
        ) : tab === "takedowns" ? (
          <TakedownsPanel
            onAssetsChanged={() => {
              void loadList(listQueryRef.current, true);
              void loadPendingTakedowns();
            }}
          />
        ) : tab === "categories" ? (
          <CategoriesPanel
            categories={categories}
            onRefresh={fetchCategories}
            onViewAssets={(slug) => {
              // 从分类管理跳转时显式清空状态/关键词/异常条件并回到第 1 页，避免叠加旧筛选导致空列表。
              void applyListQuery({ status: "", category: slug, q: "", issue: false, page: 1 }).catch(() => undefined);
              switchTab("assets");
            }}
            onNotify={(m) => setMsg(m)}
          />
        ) : tab === "settings" ? (
          <SettingsPanel onNotify={(m) => setMsg(m)} />
        ) : (
          <StatsPanel />
        )}
      </div>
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
              <h3>
                {reasonState.action === "reject"
                  ? `退回资源 #${reasonState.row.asset_id}`
                  : reasonState.replaceAfter
                    ? `下架并换包 #${reasonState.row.asset_id}`
                    : `下架资源 #${reasonState.row.asset_id}`}
              </h3>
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
              {reasonState.action === "unpublish" && !reasonState.replaceAfter && (
                <p className="adm-muted" style={{ marginBottom: 0 }}>下架会同事务写入 ASSET_UNPUBLISHED Outbox，前台立即不可下载，sitemap 与缓存异步移除。</p>
              )}
              {reasonState.action === "unpublish" && reasonState.replaceAfter && (
                <p className="adm-muted" style={{ marginBottom: 0, lineHeight: 1.7 }}>
                  确认后将先下架该线上资源（前台立即不可下载，同步清理缓存与 sitemap），随后自动跳转到上传页并绑定该资源的 slug 与 ID；新包校验通过并点击「发布」后才会重新上架。
                </p>
              )}
              <div className="adm-modal-actions">
                <button type="button" className="adm-btn" onClick={() => setReasonState(null)}>取消</button>
                <button type="submit" className={`adm-btn ${reasonState.action === "unpublish" && !reasonState.replaceAfter ? "adm-btn-danger" : reasonState.replaceAfter ? "adm-btn-warn" : "adm-btn-primary"}`} disabled={busy}>
                  {reasonState.action === "reject" ? "确认退回" : reasonState.replaceAfter ? "确认下架并去上传" : "确认下架"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
