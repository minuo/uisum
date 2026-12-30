// 纯展示元数据（无服务端依赖，客户端/服务端组件均可引用）
export const CATEGORY_SHORT_NAMES: Record<string, string> = {
  "mechanical": "机械零件",
  "mechanical/bearings": "轴承",
  "mechanical/flanges": "法兰",
  "mechanical/fasteners": "紧固件",
  "mechanical/fittings": "管件弯头",
  "mechanical/seals": "密封垫片",
  "mechanical/valves": "阀门",
  "mechanical/gears": "齿轮传动",
  "mechanical/springs": "弹簧",
};

export const CATEGORY_TAGLINES: Record<string, string> = {
  "mechanical/bearings": "滚动轴承、带座轴承与轴承座尺寸模型",
  "mechanical/flanges": "HG/T、GB 标准平焊与带颈对焊法兰",
  "mechanical/fasteners": "六角螺母、螺栓与标准紧固件",
  "mechanical/fittings": "90° 弯头、三通与管路连接件",
  "mechanical/seals": "O 形圈、平垫片与密封组件",
  "mechanical/valves": "球阀、闸阀与工业阀门模型",
  "mechanical/gears": "直齿轮、同步轮与传动零件",
  "mechanical/springs": "压缩弹簧与机械弹簧参数模型",
};

export function shortCategoryName(slug: string, fallback: string): string {
  return CATEGORY_SHORT_NAMES[slug] ?? fallback;
}
