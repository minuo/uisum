import type { Metadata } from "next";
import { LegalShell } from "@/components/legal-shell";

export const metadata: Metadata = {
  title: "隐私政策与 Cookie 告知",
  description: "UISUM 匿名标识 Cookie、下载限流、日志与侵权投诉信息的收集范围、用途与保存方式说明。",
  alternates: { canonical: "/privacy/" },
  robots: { index: true, follow: true },
};

export default function PrivacyPage() {
  return (
    <LegalShell current="/privacy/" title="隐私政策与 Cookie 告知" updated="2026-12-30">
      <p>本站坚持「免费、免登录下载」与最小化数据收集原则：您无需注册账号即可浏览和下载图纸。本页说明我们在后台记录哪些数据以及用途。</p>
      <section>
        <h2>1. 匿名标识 Cookie（subject_id）</h2>
        <ul>
          <li><strong>用途</strong>：识别同一匿名访客，用于每日免费下载次数限流与下载记录关联，防止恶意批量抓取与滥用带宽。</li>
          <li><strong>形式</strong>：格式为 <code>anon:&lt;UUID&gt;</code> 的随机字符串，不包含您的姓名、手机号或任何账号信息。</li>
          <li><strong>属性</strong>：<code>httpOnly</code>（网页脚本无法读取）、<code>SameSite=Lax</code>、主机作用域（不共享给子域名或第三方），有效期 1 年。</li>
          <li><strong>清除方式</strong>：您可随时在浏览器设置中清除本站 Cookie。清除后下次访问会生成一个新的随机标识，不影响正常浏览和下载（每日额度重新计数）。</li>
        </ul>
      </section>
      <section>
        <h2>2. 日志与下载记录</h2>
        <ul>
          <li><strong>下载日志</strong>：每次签发下载链接时记录资源 ID、文件哈希、匿名标识、下载凭证编号与 <strong>加盐哈希后的 IP（SHA-256，不存明文 IP）</strong>，用于滥用审计与运营统计。</li>
          <li><strong>限流计数</strong>：在 Redis 中暂存按小时/按天划分的下载计数（含哈希 IP 与匿名标识），到期自动过期删除。</li>
          <li><strong>服务端访问日志</strong>：服务器/Web 容器可能记录常规访问日志（请求路径、状态码、User-Agent、来源 IP），仅用于故障排查与安全防御。</li>
        </ul>
      </section>
      <section>
        <h2>3. 侵权投诉时提交的信息</h2>
        <p>
          您主动通过侵权投诉表单提交的姓名/称呼、联系邮箱、投诉说明与证明链接，仅用于核实权属、与您沟通处理结果及留存合规处置记录，不对外公开。投诉结案后相关信息将作为合规记录妥善保存，不会用于商业营销。
        </p>
      </section>
      <section>
        <h2>4. 第三方服务与广告联盟</h2>
        <p>
          当前验证期本站不接入第三方追踪脚本。未来接入广告或电商联盟推荐位时，相关链接将以 <code>/go/</code> 跳转形式标注（带 <code>rel="sponsored nofollow"</code>），您点击跳转到第三方网站后，其数据收集行为受该第三方隐私政策约束。
        </p>
      </section>
      <section>
        <h2>5. 数据安全与权利</h2>
        <p>
          原文件存储于私有桶，通过短时签名 URL 下载；管理后台与公网隔离并启用令牌与来源校验。若您希望了解、更正或删除因侵权投诉主动提交的个人信息，可通过<a href="/legal/takedown/">侵权投诉通道</a>页面说明的联系方式与我们沟通。
        </p>
      </section>
    </LegalShell>
  );
}
