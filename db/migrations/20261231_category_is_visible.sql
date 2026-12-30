-- 分类前台展示开关：关闭后仅从侧栏/分类胶囊导航隐藏，直达链接仍可访问（不收录 sitemap）
ALTER TABLE categories ADD COLUMN IF NOT EXISTS is_visible BOOLEAN NOT NULL DEFAULT TRUE;
