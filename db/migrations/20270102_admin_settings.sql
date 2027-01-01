-- 管理后台系统设置（渲染路线、快速 HQ、工作室 PBR、2D 派生、本地工具路径）
-- 仅存可变参数；bundle 契约常量（50MB / 40 页等）由代码冻结，不进入本表。
CREATE TABLE IF NOT EXISTS admin_settings (
  key        TEXT PRIMARY KEY CHECK (key IN ('route', 'fast', 'studio', 'drawing', 'tools')),
  value      JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by TEXT NOT NULL DEFAULT 'console'
);

-- 每次保存前记录完整快照，支持查看历史与一键回滚
CREATE TABLE IF NOT EXISTS admin_settings_history (
  id         BIGSERIAL PRIMARY KEY,
  snapshot   JSONB NOT NULL,
  note       TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
