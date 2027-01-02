import Link from 'next/link';
import { appName, gitConfig } from '@/lib/shared';

export default function HomePage() {
  return (
    <main className="docs-home">
      <div className="docs-home-inner">
        <div className="docs-home-hero">
          <div>
            <span className="docs-home-eyebrow">CampusRelay · 使用教程</span>
            <h1>校讯桥<em>文档中心</em></h1>
            <p className="docs-home-lead">
              教室端、网页端与管理员使用指南，从第一次设备安装到日常消息通知和远程策略，一页页讲清楚。
            </p>
            <div className="docs-home-actions">
              <Link href="/docs" className="docs-home-btn docs-home-btn-primary">打开使用教程 →</Link>
              <Link href="/admin" className="docs-home-btn">管理员编辑</Link>
              <a href={'https://github.com/' + gitConfig.user + '/' + gitConfig.repo} target="_blank" rel="noreferrer" className="docs-home-btn">GitHub</a>
            </div>
            <div className="docs-home-points">
              <span><i></i>安装与绑定</span>
              <span><i></i>设备协议 v1</span>
              <span><i></i>远程策略与升级</span>
              <span><i></i>常见问题</span>
            </div>
          </div>
          <div className="docs-home-visual" aria-hidden="true">
            <div className="docs-home-window-top"><i></i><i></i><i></i><span>docs.orlyn.top</span></div>
            <div className="docs-home-window-body">
              <div className="docs-home-nav">
                <strong>开始使用</strong>
                <span>简介与快速开始</span>
                <span>安装教室客户端</span>
                <span>绑定学校与班级</span>
                <strong style={{ marginTop: 8 }}>设备协议</strong>
                <span className="active">设备协议 v1</span>
                <span>自动接入与认领</span>
                <span>远程策略</span>
              </div>
              <div className="docs-home-doc">
                <small>设备协议 / v1</small>
                <h3>设备协议 v1</h3>
                <p>从设备注册、自动接入到远程策略与遥测上报的完整通信约定。</p>
                                <pre>{`POST /devices/auto-provision\n{\n  "enrollment_token": "K7M2QX"\n}`}</pre>
              </div>
            </div>
          </div>
        </div>

        <section className="docs-home-features" aria-label="文档入口">
          <Link href="/docs" className="docs-home-card">
            <span className="num">01</span>
            <h2>使用教程</h2>
            <p>按场景整理的操作说明，覆盖教师、学校管理员和服务器管理员。</p>
            <span className="more">打开使用教程 →</span>
          </Link>
          <Link href="/admin" className="docs-home-card">
            <span className="num">02</span>
            <h2>管理员编辑</h2>
            <p>文档管理员可以在这里维护内容、审核修订并查看历史记录。</p>
            <span className="more">进入文档管理 →</span>
          </Link>
          <a href={'https://github.com/' + gitConfig.user + '/' + gitConfig.repo} target="_blank" rel="noreferrer" className="docs-home-card">
            <span className="num">03</span>
            <h2>开源仓库</h2>
            <p>查看 CampusRelayDocs 的源码、部署说明与更新记录。</p>
            <span className="more">打开 GitHub →</span>
          </a>
        </section>
        <p className="docs-home-foot">{appName} · docs.orlyn.top</p>
      </div>
    </main>
  );
}
