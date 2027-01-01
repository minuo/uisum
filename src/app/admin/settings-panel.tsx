"use client";

import { useCallback, useEffect, useState } from "react";
import type { AdminSettings } from "@/lib/render-settings";
import { adminHttpErrorMessage, readAdminJson } from "@/lib/admin-client-error";

type Msg = { type: "ok" | "warn" | "err" | "info"; text: string } | null;

interface HistoryItem {
  version: number;
  snapshot: AdminSettings;
  note: string;
  created_at: string;
}

interface SettingsPayload {
  settings: AdminSettings;
  defaults: AdminSettings;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
  sha256: string;
  export_file: string;
  contract: {
    maxBundleBytes: number;
    maxSourceBytes: number;
    maxTotalUncompressedBytes: number;
    maxEntries: number;
    maxFormats: number;
    maxPages: number;
    allowedFormats: string[];
  };
  history: HistoryItem[];
}

type Material = AdminSettings["studio"]["materialMap"][number];
const MATERIAL_LABELS: Record<Material["material"], string> = {
  paint: "烤漆/清漆（低粗糙度）",
  rubber: "橡胶（哑光）",
  steel: "不锈钢（金属）",
  chrome: "镀铬（高反射）",
  cast_iron: "铸铁（粗糙金属）",
};

function fmtTime(iso?: string | null): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fmtBytes(n: number): string {
  return n >= 1024 * 1024 ? `${n / 1024 / 1024} MB` : `${n / 1024} KB`;
}

export default function SettingsPanel({ onNotify }: { onNotify: (m: Msg) => void }) {
  const [data, setData] = useState<SettingsPayload | null>(null);
  const [draft, setDraft] = useState<AdminSettings | null>(null);
  const [ladderText, setLadderText] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadErr, setLoadErr] = useState("");

  const applyPayload = useCallback((payload: SettingsPayload) => {
    setData(payload);
    setDraft(payload.settings);
    setLadderText(payload.settings.drawing.qualityLadder.join(", "));
  }, []);

  const load = useCallback(async () => {
    setLoadErr("");
    try {
      const res = await fetch("/api/admin/settings/", { credentials: "same-origin", cache: "no-store" });
      const json = await readAdminJson(res);
      if (!res.ok) throw new Error(adminHttpErrorMessage(res, json));
      applyPayload(json as unknown as SettingsPayload);
    } catch (e) {
      setLoadErr(e instanceof Error ? e.message : String(e));
    }
  }, [applyPayload]);

  useEffect(() => {
    void load();
  }, [load]);

  function setFast<K extends keyof AdminSettings["fast"]>(key: K, value: AdminSettings["fast"][K]) {
    setDraft((d) => (d ? { ...d, fast: { ...d.fast, [key]: value } } : d));
  }
  function setStudio<K extends keyof AdminSettings["studio"]>(key: K, value: AdminSettings["studio"][K]) {
    setDraft((d) => (d ? { ...d, studio: { ...d.studio, [key]: value } } : d));
  }
  function setDrawing<K extends keyof AdminSettings["drawing"]>(key: K, value: AdminSettings["drawing"][K]) {
    setDraft((d) => (d ? { ...d, drawing: { ...d.drawing, [key]: value } } : d));
  }
  function setTools<K extends keyof AdminSettings["tools"]>(key: K, value: AdminSettings["tools"][K]) {
    setDraft((d) => (d ? { ...d, tools: { ...d.tools, [key]: value } } : d));
  }
  function setMaterial(idx: number, patch: Partial<Material>) {
    setDraft((d) => {
      if (!d) return d;
      const next = d.studio.materialMap.map((m, i) => (i === idx ? { ...m, ...patch } : m));
      return { ...d, studio: { ...d.studio, materialMap: next } };
    });
  }

  async function submit(body: Record<string, unknown>, okText: string) {
    setBusy(true);
    try {
      if (body.action === "save" && draft) {
        const ladder = ladderText.split(",").map((s) => Number(s.trim())).filter((n) => Number.isFinite(n));
        body.settings = { ...draft, drawing: { ...draft.drawing, qualityLadder: ladder } };
      }
      const res = await fetch("/api/admin/settings/", {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await readAdminJson(res);
      if (!res.ok) {
        onNotify({ type: "err", text: adminHttpErrorMessage(res, json) });
        return;
      }
      applyPayload(json as unknown as SettingsPayload);
      onNotify({ type: "ok", text: okText });
    } catch (e) {
      onNotify({ type: "err", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  function exportJson() {
    if (!data) return;
    const payload = { version: data.version, sha256: data.sha256, settings: data.settings };
    const blob = new Blob([JSON.stringify(payload, null, 2) + "\n"], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "render.settings.json";
    a.click();
    URL.revokeObjectURL(url);
  }

  if (loadErr) {
    return (
      <div className="adm-card">
        <h2>系统设置</h2>
        <p className="adm-err-text" style={{ maxWidth: "none" }}>加载失败：{loadErr}</p>
        <button type="button" className="adm-btn" onClick={() => void load()}>重试</button>
      </div>
    );
  }
  if (!data || !draft) return <div className="adm-card"><p className="adm-muted">正在加载系统设置…</p></div>;

  const dirty = JSON.stringify(draft) !== JSON.stringify(data.settings) || ladderText !== data.settings.drawing.qualityLadder.join(", ");

  return (
    <div className="adm-settings">
      <div className="adm-card">
        <div className="adm-card-head">
          <div>
            <h2>系统设置 · 渲染与预览管线</h2>
            <p className="adm-card-sub">
              唯一配置源；网页保存后运行 <code className="adm-mono">pnpm settings:sync</code> 下发到本地供 preprocess 使用。服务端不执行渲染。
            </p>
          </div>
          <div className="adm-settings-actions">
            <button type="button" className="adm-btn adm-btn-sm" onClick={exportJson}>导出 JSON</button>
            <button
              type="button"
              className="adm-btn adm-btn-sm"
              disabled={busy}
              onClick={() => void submit({ action: "reset" }, "已恢复内置默认设置，记得运行 pnpm settings:sync")}
            >恢复默认</button>
            <button
              type="button"
              className="adm-btn adm-btn-primary"
              disabled={busy}
              onClick={() => void submit({ action: "save" }, "系统设置已保存，请运行 pnpm settings:sync 使其生效")}
            >{busy ? "保存中…" : dirty ? "保存设置 *" : "保存设置"}</button>
          </div>
        </div>
        <div className="adm-settings-status">
          <span>当前版本 <strong>v{data.version}</strong></span>
          <span>校验和 <code className="adm-mono">{data.sha256.slice(0, 12)}</code></span>
          <span>更新于 {fmtTime(data.updated_at)}</span>
          <span>操作者 {data.updated_by ?? "内置默认"}</span>
          <span className="adm-settings-cmd">
            本地同步：<code className="adm-mono">pnpm settings:sync</code>
            <button
              type="button"
              className="adm-link-btn"
              title="复制同步命令"
              onClick={() => void navigator.clipboard?.writeText("pnpm settings:sync").then(() => onNotify({ type: "ok", text: "已复制：pnpm settings:sync" }))}
            >复制</button>
          </span>
        </div>
      </div>

      <div className="adm-settings-grid">
        <div className="adm-card">
          <div className="adm-card-head"><h2>渲染路线</h2></div>
          <div className="adm-field">
            <label>默认路线<span className="adm-hint">auto = STEP AP214 含颜色优先工作室，否则快速 HQ</span></label>
            <select
              value={draft.route.default}
              onChange={(e) => setDraft({ ...draft, route: { default: e.target.value as AdminSettings["route"]["default"] } })}
            >
              <option value="auto">auto（自动选择）</option>
              <option value="fast">fast（快速 HQ，cad-kit.ts）</option>
              <option value="studio">studio（工作室 PBR，Blender Cycles）</option>
            </select>
          </div>
          <p className="adm-muted" style={{ marginBottom: 0, lineHeight: 1.7 }}>
            单件资源可在 <code className="adm-mono">meta.json</code> 的 <code className="adm-mono">render</code> 字段覆盖路线、主题与分辨率，优先级高于此处全局默认。
          </p>
        </div>

        <div className="adm-card">
          <div className="adm-card-head"><h2>快速路线 · HQ 转台</h2><span className="adm-card-sub">cad-kit.ts / 标准件批量与无颜色兜底</span></div>
          <div className="adm-settings-fields">
            <div className="adm-field"><label>输出尺寸 px（400–2400）</label><input type="number" min={400} max={2400} step={100} value={draft.fast.size} onChange={(e) => setFast("size", Number(e.target.value))} /></div>
            <div className="adm-field"><label>SSAA 超采样（1–4）</label><input type="number" min={1} max={4} value={draft.fast.ssaa} onChange={(e) => setFast("ssaa", Number(e.target.value))} /></div>
            <div className="adm-field"><label>主体占比 fill（0.3–0.95）</label><input type="number" min={0.3} max={0.95} step={0.01} value={draft.fast.fill} onChange={(e) => setFast("fill", Number(e.target.value))} /></div>
            <div className="adm-field"><label>配色主题</label>
              <select value={draft.fast.theme} onChange={(e) => setFast("theme", e.target.value as AdminSettings["fast"]["theme"])}>
                <option value="steel">steel（钢蓝渐变，推荐）</option>
                <option value="slate">slate（深灰）</option>
                <option value="warm">warm（暖灰）</option>
                <option value="white">white（纯白底图位）</option>
              </select>
            </div>
            <div className="adm-field"><label>白底图位开关</label>
              <select value={draft.fast.whiteBackground ? "1" : "0"} onChange={(e) => setFast("whiteBackground", e.target.value === "1")}>
                <option value="0">关闭（使用主题背景）</option>
                <option value="1">开启（强制纯白 RGB255，无水印）</option>
              </select>
            </div>
            <div className="adm-field"><label>白底占比 fill（0.3–0.95）</label><input type="number" min={0.3} max={0.95} step={0.01} value={draft.fast.whiteFill} onChange={(e) => setFast("whiteFill", Number(e.target.value))} /></div>
          </div>
        </div>
      </div>

      <div className="adm-card">
        <div className="adm-card-head"><h2>工作室路线 · PBR 渲染</h2><span className="adm-card-sub">STEP AP214 颜色 → glTF → Blender Cycles 柔光箱</span></div>
        <div className="adm-settings-fields">
          <div className="adm-field"><label>输出尺寸 px（600–2400）</label><input type="number" min={600} max={2400} step={100} value={draft.studio.size} onChange={(e) => setStudio("size", Number(e.target.value))} /></div>
          <div className="adm-field"><label>Cycles 采样数（8–128）</label><input type="number" min={8} max={128} value={draft.studio.samples} onChange={(e) => setStudio("samples", Number(e.target.value))} /></div>
          <div className="adm-field"><label>主体占比 fill（0.3–0.95）</label><input type="number" min={0.3} max={0.95} step={0.01} value={draft.studio.fill} onChange={(e) => setStudio("fill", Number(e.target.value))} /></div>
          <div className="adm-field"><label>工作室主视角数（1–4）<span className="adm-hint">其余视角用快速 HQ 补齐</span></label><input type="number" min={1} max={4} value={draft.studio.primaryViews} onChange={(e) => setStudio("primaryViews", Number(e.target.value))} /></div>
          <div className="adm-field"><label>背景</label>
            <select value={draft.studio.background} onChange={(e) => setStudio("background", e.target.value as AdminSettings["studio"]["background"])}>
              <option value="gradient">无缝渐变（淡蓝灰）</option>
              <option value="white">纯白（白底图位）</option>
            </select>
          </div>
          <div className="adm-field"><label>OIDN 降噪</label>
            <select value={draft.studio.denoise ? "1" : "0"} onChange={(e) => setStudio("denoise", e.target.value === "1")}>
              <option value="1">开启</option><option value="0">关闭</option>
            </select>
          </div>
        </div>

        <div className="adm-settings-subhead">
          <strong>无颜色兜底 · 材质映射表</strong>
          <button
            type="button"
            className="adm-btn adm-btn-sm"
            disabled={draft.studio.materialMap.length >= 40}
            onClick={() => setStudio("materialMap", [...draft.studio.materialMap, { name: "新规则", keywords: ["关键词"], material: "steel" }])}
          >+ 添加规则</button>
        </div>
        <table className="adm-mini-table">
          <thead><tr><th style={{ width: "22%" }}>规则名</th><th style={{ width: "34%" }}>零件名/RGB 关键词（逗号分隔）</th><th style={{ width: "28%" }}>材质类型</th><th style={{ width: "12%" }}>覆盖色</th><th style={{ width: "4%" }}></th></tr></thead>
          <tbody>
            {draft.studio.materialMap.map((m, i) => (
              <tr key={i}>
                <td><input className="adm-input" style={{ width: "100%" }} value={m.name} maxLength={40} onChange={(e) => setMaterial(i, { name: e.target.value })} /></td>
                <td><input className="adm-input" style={{ width: "100%" }} value={m.keywords.join(", ")} onChange={(e) => setMaterial(i, { keywords: e.target.value.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 8) })} /></td>
                <td>
                  <select className="adm-select" style={{ width: "100%" }} value={m.material} onChange={(e) => setMaterial(i, { material: e.target.value as Material["material"] })}>
                    {Object.entries(MATERIAL_LABELS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                  </select>
                </td>
                <td><input className="adm-input" style={{ width: "100%" }} placeholder="#c62828" value={m.rgb ?? ""} onChange={(e) => setMaterial(i, { rgb: e.target.value || undefined })} /></td>
                <td><button type="button" className="adm-link-btn" style={{ color: "#dc2626" }} onClick={() => setStudio("materialMap", draft.studio.materialMap.filter((_, j) => j !== i))}>删</button></td>
              </tr>
            ))}
            {draft.studio.materialMap.length === 0 && <tr><td colSpan={5} className="adm-muted">暂无规则，将按 STEP 原始颜色自动推断材质</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="adm-settings-grid">
        <div className="adm-card">
          <div className="adm-card-head"><h2>2D 预览派生</h2><span className="adm-card-sub">仅在契约上限内收紧</span></div>
          <div className="adm-settings-fields">
            <div className="adm-field"><label>预览宽 px（400–800）</label><input type="number" min={400} max={800} value={draft.drawing.width} onChange={(e) => setDrawing("width", Number(e.target.value))} /></div>
            <div className="adm-field"><label>单页上限 B（≤153600）</label><input type="number" min={32768} max={153600} value={draft.drawing.maxBytes} onChange={(e) => setDrawing("maxBytes", Number(e.target.value))} /></div>
            <div className="adm-field"><label>单资源页数上限（≤40）</label><input type="number" min={1} max={40} value={draft.drawing.maxPages} onChange={(e) => setDrawing("maxPages", Number(e.target.value))} /></div>
            <div className="adm-field"><label>WebP 质量阶梯（逗号分隔，严格递减）</label><input value={ladderText} onChange={(e) => setLadderText(e.target.value)} /></div>
          </div>
        </div>

        <div className="adm-card">
          <div className="adm-card-head"><h2>本地工具路径</h2><span className="adm-card-sub">仅本机使用，不存凭据</span></div>
          <div className="adm-field" style={{ marginBottom: 12 }}>
            <label>Blender 可执行路径（工作室路线）</label>
            <input value={draft.tools.blenderPath} placeholder="例如 /Applications/Blender.app/Contents/MacOS/Blender" onChange={(e) => setTools("blenderPath", e.target.value)} />
          </div>
          <div className="adm-field">
            <label>Python / OCCT 可执行路径（STEP → glTF）</label>
            <input value={draft.tools.pythonPath} placeholder="例如 /tmp/dwg-analysis/venv/bin/python" onChange={(e) => setTools("pythonPath", e.target.value)} />
          </div>
          <p className="adm-muted" style={{ marginBottom: 0, marginTop: 10 }}>
            路径由本地脚本读取，留空时使用运行时默认解析；设置页不执行任何外部程序。
          </p>
        </div>
      </div>

      <div className="adm-card">
        <div className="adm-card-head"><h2>只读契约常量</h2><span className="adm-card-sub">由 bundle.ts / meta.schema.json 冻结，防止前后端校验口径分裂</span></div>
        <div className="adm-settings-contract">
          <span>单文件上限 <strong>{fmtBytes(data.contract.maxBundleBytes)}</strong></span>
          <span>解压总量 <strong>{fmtBytes(data.contract.maxTotalUncompressedBytes)}</strong></span>
          <span>条目上限 <strong>{data.contract.maxEntries}</strong></span>
          <span>下载变体上限 <strong>{data.contract.maxFormats}</strong></span>
          <span>预览页上限 <strong>{data.contract.maxPages}</strong></span>
          <span>格式白名单 <strong>{data.contract.allowedFormats.join(" / ")}</strong></span>
        </div>
      </div>

      <div className="adm-card">
        <div className="adm-card-head"><h2>变更历史</h2><span className="adm-card-sub">每次保存前自动留快照，可一键回滚</span></div>
        {data.history.length === 0 ? (
          <p className="adm-muted" style={{ margin: 0 }}>尚无变更记录，当前使用内置默认配置。</p>
        ) : (
          <table className="adm-mini-table" style={{ marginBottom: 0 }}>
            <thead><tr><th style={{ width: "10%" }}>版本</th><th style={{ width: "20%" }}>时间</th><th style={{ width: "24%" }}>备注</th><th style={{ width: "36%" }}>摘要</th><th style={{ width: "10%" }}></th></tr></thead>
            <tbody>
              {data.history.map((h) => (
                <tr key={h.version}>
                  <td className="adm-mono">v{h.version}</td>
                  <td>{fmtTime(h.created_at)}</td>
                  <td>{h.note}</td>
                  <td className="adm-muted">路线 {h.snapshot.route.default} · HQ {h.snapshot.fast.size}px/{h.snapshot.fast.ssaa}× · 2D {h.snapshot.drawing.width}px/≤{h.snapshot.drawing.maxPages}页</td>
                  <td><button type="button" className="adm-btn adm-btn-sm" disabled={busy} onClick={() => void submit({ action: "rollback", version: h.version }, `已回滚到版本 #${h.version}，请运行 pnpm settings:sync`)}>回滚</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
