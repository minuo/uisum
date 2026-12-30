-- 工业分类种子（幂等，可重复执行）
-- slug 约定：父级为一级路径（如 mechanical），子级存完整路径（如 mechanical/flanges），depth 与 parent_id 满足 ck_categories_depth。
INSERT INTO categories (slug, parent_id, name, depth, sort_order)
VALUES ('mechanical', NULL, '机械零件', 1, 1)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO categories (slug, parent_id, name, depth, sort_order)
SELECT v.slug, p.id, v.name, 2, v.sort_order
FROM (VALUES
  ('mechanical/bearings',  '轴承与座',         1),
  ('mechanical/flanges',   '法兰管件',         2),
  ('mechanical/fasteners', '紧固件与螺栓螺母', 3),
  ('mechanical/fittings',  '弯头与三通管件',   4),
  ('mechanical/seals',     '密封件与垫片',     5),
  ('mechanical/valves',    '阀门与阀件',       6),
  ('mechanical/gears',     '齿轮与传动件',     7),
  ('mechanical/springs',   '弹簧',             8)
) AS v(slug, name, sort_order)
CROSS JOIN (SELECT id FROM categories WHERE slug = 'mechanical') p
ON CONFLICT (slug) DO NOTHING;
