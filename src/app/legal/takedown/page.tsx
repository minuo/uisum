import type { Metadata } from "next";
import { LegalShell } from "@/components/legal-shell";
import { TakedownForm } from "@/components/takedown-form";

export const metadata: Metadata = {
  title: "侵权投诉与快速下架通道",
  description: "著作权、商标权、专利权侵权投诉在线提交通道：48 小时内初审，权利明确的投诉先行下架后核实。",
  alternates: { canonical: "/legal/takedown/" },
  robots: { index: true, follow: true },
};

export default async function TakedownPage({ searchParams }: { searchParams: Promise<{ target?: string }> }) {
  const sp = await searchParams;
  const initialTarget = typeof sp.target === "string" ? sp.target.slice(0, 300) : "";

  return (
    <LegalShell current="/legal/takedown/" title="侵权投诉与快速下架通道" updated="2026-12-30">
      <p>
        UISUM 尊重原创与知识产权。如果您认为本站某个模型或图纸侵犯了您的著作权、商标权、专利权或包含不应公开的敏感图纸，请通过本页下方在线表单提交投诉。工单将<strong>直接进入管理后台待办队列</strong>，无需等待邮件查收。
      </p>
      <section>
        <h2>处理时效与「先下架、后核实」原则</h2>
        <ul>
          <li><strong>初审时限</strong>：工作日内 48 小时响应（节假日顺延不超过 24 小时）。</li>
          <li><strong>快速下架</strong>：对权属证明清晰、指向明确的投诉，管理员在后台点击「下架并结案」即可立即将资源转为下架状态、从前台列表/sitemap 移除并拒绝后续下载，同时通知您核实结果。</li>
          <li><strong>反通知与恢复</strong>：若被投诉方对下架有异议并能提供有效授权证明，经复核确认后可在后台重新上架，并在审核记录中留存完整原因。</li>
        </ul>
      </section>
      <section>
        <h2>投诉说明撰写要点</h2>
        <ul>
          <li>提供涉嫌侵权资源的完整链接或 slug（详情页地址栏中的地址）。</li>
          <li>提供您享有权利的原始作品链接、首次公开发表时间或版权/专利登记号。</li>
          <li>说明原作品与被投诉素材的具体对应关系（如几何特征、图纸标注、文档段落一致）。</li>
        </ul>
      </section>

      <section id="form">
        <h2>在线提交投诉</h2>
        <TakedownForm initialTarget={initialTarget} />
      </section>
    </LegalShell>
  );
}
