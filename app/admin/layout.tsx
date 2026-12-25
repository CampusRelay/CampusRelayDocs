import type { Metadata } from 'next';
import '@mdxeditor/editor/style.css';

export const metadata: Metadata = { title: '文档管理', robots: { index: false, follow: false } };
export default function AdminLayout({ children }: { children: React.ReactNode }) { return <div className="min-h-screen bg-fd-background text-fd-foreground">{children}</div>; }
