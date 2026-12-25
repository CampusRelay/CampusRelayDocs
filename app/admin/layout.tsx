import type { Metadata } from 'next';
import '@mdxeditor/editor/style.css';
import './admin.css';

export const metadata: Metadata = { title: '文档管理', robots: { index: false, follow: false } };
export default function AdminLayout({ children }: { children: React.ReactNode }) { return <div className="docs-admin-shell">{children}</div>; }
