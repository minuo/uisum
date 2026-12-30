import type { Metadata } from "next";
import { LegalShell } from "@/components/legal-shell";

export const metadata: Metadata = {
  title: "授权声明",
  description: "UISUM 图纸与 3D 模型的许可类型、来源标注、使用范围与工程安全免责声明。",
  alternates: { canonical: "/legal/license/" },
  robots: { index: true, follow: true },
};

export default function LicensePage() {
  return (
    <LegalShell current="/legal/license/" title="授权声明" updated="2026-12-30">
      <section>
        <h2>1. 单个资源的授权以详情页标注为准</h2>
        <p>
          本站每个资源详情页均展示独立的「来源声明」与「授权许可」字段。不同资源的许可条件可能不同，下载或使用前请先阅读该资源页面的具体标注；本页的通用说明不能替代单个资源的许可条款。
        </p>
      </section>
      <section>
        <h2>2. 常见许可类型说明</h2>
        <ul>
          <li><strong>CC0 1.0（公共领域贡献）</strong>：由本站按公开标准自行参数化建模并放弃著作权主张的模型，可免费用于个人、教学、研究与商业用途，无需署名；建议保留来源说明。</li>
          <li><strong>CC BY 4.0（署名）</strong>：允许分享、修改与商业使用，但须保留作者/来源标注与许可说明。</li>
          <li><strong>第三方投稿或外部来源</strong>：著作权归原权利人所有，仅在其声明的许可范围内授权使用；超出许可范围的使用责任由使用方自行承担。</li>
        </ul>
      </section>
      <section>
        <h2>3. 标准尺寸参考与工程安全免责</h2>
        <p>
          本站模型（如 HG/T、GB/T 标准管件与紧固件）依据公开标准尺寸参数化生成，主要用于 CAD 装配参考、方案示意、教学演示与 3D 打印验证。模型中未包含焊接坡口、密封面水线、材料热处理、表面处理、公差配合与无损检测等全部制造工艺细节，除非详情页另有明确说明。
        </p>
        <p>
          <strong>严禁未经专业工程师校核直接用于承压管道、压力容器、吊装承重或其他涉及人身安全的实际工程制造。</strong>因使用本站模型造成的工程事故、质量缺陷或经济损失，本站不承担赔偿责任。
        </p>
      </section>
      <section>
        <h2>4. 商标与标准文件</h2>
        <p>
          页面中出现的 HG/T、GB/T 等标准编号仅用于说明模型参照的尺寸规范，相关标准文本的著作权归标准发布机构所有。本站不提供受版权保护的标准原文 PDF 下载。涉及第三方品牌、商标的，相关权利归原商标权人所有，展示仅作描述性指代。
        </p>
      </section>
      <section>
        <h2>5. 侵权反馈</h2>
        <p>
          若您认为某个资源侵犯了您的著作权、商标权、专利权或其他合法权益，请通过<a href="/legal/takedown/">侵权投诉与快速下架通道</a>提交材料，本站核实后将及时下架处理。
        </p>
      </section>
    </LegalShell>
  );
}
