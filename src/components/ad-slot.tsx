// 广告位占位组件（验证期默认开启本地占位，不加载任何第三方广告脚本）。
// 通过 NEXT_PUBLIC_AD_SLOTS=off 可全局关闭；接入真实广告代码后必须保留「广告」可识别标识。
export function AdSlot({ slot, className = "" }: { slot: string; className?: string }) {
  if (process.env.NEXT_PUBLIC_AD_SLOTS === "off") return null;
  return (
    <aside
      aria-label="广告"
      data-ad-slot={slot}
      className={`rounded border border-dashed border-slate-300 bg-slate-50 p-3 text-center text-xs text-slate-400 ${className}`}
    >
      <div className="mb-1 text-[10px] font-medium uppercase tracking-widest text-slate-400">广告</div>
      <div>预留广告展示位（{slot}）</div>
    </aside>
  );
}
