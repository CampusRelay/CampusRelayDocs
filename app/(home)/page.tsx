import Link from 'next/link';
import { appName } from '@/lib/shared';

export default function HomePage() {
  return (
    <main className="flex flex-1 items-center justify-center px-6 py-20">
      <div className="max-w-2xl text-center">
        <div className="inline-flex items-center gap-2 rounded-full bg-fd-primary/10 px-4 py-1 text-sm font-medium text-fd-primary">CampusRelay · 使用教程</div>
        <h1 className="mt-6 text-4xl font-bold tracking-tight md:text-5xl">校讯桥文档中心</h1>
        <p className="mt-4 text-fd-muted-foreground">教室端、网页端与管理员使用指南，持续更新。</p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link href="/docs" className="rounded-xl bg-fd-primary px-5 py-3 font-medium text-fd-primary-foreground">打开使用教程 →</Link>
          <Link href="/admin" className="rounded-xl border px-5 py-3 font-medium">管理员编辑</Link>
        </div>
        <p className="mt-8 text-sm text-fd-muted-foreground">{appName} · docs.orlyn.top</p>
      </div>
    </main>
  );
}
