// 后台前端 API 错误解析与可读文案：任何情况下都不向管理员展示「500: HTTP 500」这类无信息文本。
export type ExistingAssetRef = {
  asset_id: number;
  slug: string;
  title: string;
  status: string;
};

type ErrorBody = {
  code?: unknown;
  message?: unknown;
  details?: unknown;
  request_id?: unknown;
};

function extractErrorBody(data: Record<string, unknown> | null): ErrorBody | null {
  if (!data || typeof data !== "object") return null;
  const err = (data as { error?: unknown }).error;
  if (err && typeof err === "object") return err as ErrorBody;
  return null;
}

export function extractExistingAsset(data: Record<string, unknown> | null): ExistingAssetRef | null {
  const err = extractErrorBody(data);
  const details = err?.details;
  if (!details || typeof details !== "object") return null;
  const raw = (details as { existing_asset?: unknown }).existing_asset;
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const assetId = Number(item.asset_id);
  if (!Number.isFinite(assetId) || assetId <= 0 || typeof item.slug !== "string") return null;
  return {
    asset_id: assetId,
    slug: item.slug,
    title: typeof item.title === "string" ? item.title : item.slug,
    status: typeof item.status === "string" ? item.status : "unknown",
  };
}

export function formatAdminHttpError(
  status: number,
  data: Record<string, unknown> | null,
  rawText = "",
): string {
  const err = extractErrorBody(data);
  const code = typeof err?.code === "string" && err.code ? err.code : "";
  const rawMsg = typeof err?.message === "string" ? err.message.trim() : "";
  const requestId = typeof err?.request_id === "string" && err.request_id ? `（请求编号 ${err.request_id.slice(0, 8)}）` : "";
  const bareHttpMsg = /^HTTP \d+$/.test(rawMsg);

  // 服务端返回了具体中文原因：优先展示，附带错误码与短请求编号便于追溯
  if (rawMsg && !bareHttpMsg) {
    const codePart = code && code !== "INTERNAL_ERROR" ? ` [${code}]` : "";
    return `${rawMsg}${codePart}${requestId}`;
  }

  // 服务端未返回结构化 message 时按 HTTP 状态码给出管理员能理解的解释
  const statusExplain: Record<number, string> = {
    400: "请求参数不正确，请检查填写内容（如 slug 格式、标题长度、分类是否存在）",
    401: "登录状态已失效，请重新登录后台（或在会话过期后刷新页面重试）",
    403: "无操作权限：请确认本机 IP 在后台白名单内，且登录令牌 / CSRF 校验有效",
    404: "请求的资源或接口不存在（可能已被删除或地址有误）",
    405: "当前接口不支持该请求方法",
    409: "操作与当前数据或状态冲突（例如资源 slug 已存在，或当前状态不允许该操作）",
    413: "上传的压缩包超过大小限制（最大 50 MB）",
    500: "服务器内部处理异常，未返回具体原因。请稍后重试，并查看运行 pnpm start 的终端日志定位报错堆栈",
    502: "网关或上游服务异常，请确认本地 Web / 数据库 / Redis 服务在线",
    503: "后台依赖的服务暂不可用（如 Redis 队列或数据库连接繁忙），请稍后重试",
    504: "请求处理超时，请确认 Worker 与数据库运行正常后重试",
  };
  const base = statusExplain[status] ?? `请求未能完成（状态码 ${status}）`;
  const rawClean = rawText.trim();
  const extra = rawClean && !rawClean.startsWith("<") && rawClean.length <= 200 ? `：${rawClean}` : "";
  return `${base}（HTTP ${status}）${extra}`;
}

// 抛出时保留结构化信息，供页面渲染「去下架换包 / 直接重传」等操作按钮
export class AdminApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string;
  readonly existingAsset: ExistingAssetRef | null;

  constructor(status: number, data: Record<string, unknown>, rawText = "") {
    super(formatAdminHttpError(status, data, rawText));
    this.name = "AdminApiError";
    this.status = status;
    const err = extractErrorBody(data);
    this.code = typeof err?.code === "string" ? err.code : "";
    this.requestId = typeof err?.request_id === "string" ? err.request_id : "";
    this.existingAsset = extractExistingAsset(data);
  }
}

export async function readAdminJson(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === "object") return parsed as Record<string, unknown>;
    return { __rawText: text };
  } catch {
    return { __rawText: text };
  }
}

export function assertAdminResponseOk(res: Response, data: Record<string, unknown>): void {
  if (!res.ok) {
    const rawText = typeof data.__rawText === "string" ? data.__rawText : "";
    throw new AdminApiError(res.status, data, rawText);
  }
}

export function adminHttpErrorMessage(res: Response, data: Record<string, unknown>): string {
  const rawText = typeof data.__rawText === "string" ? data.__rawText : "";
  return formatAdminHttpError(res.status, data, rawText);
}
