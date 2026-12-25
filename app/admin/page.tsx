'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';

const MdxEditor = dynamic(() => import('@/components/admin/MdxEditor'), { ssr: false, loading: () => <div className="p-6 text-fd-muted-foreground">正在加载可视化编辑器…</div> });
type DocItem = { path: string; title: string };
type DocFile = { path: string; content: string; sha: string };
const snippets = [
  { label: '提示框 Callout', text: '\n<Callout type="info" title="提示">\n在这里填写提示内容。\n</Callout>\n' },
  { label: '步骤 Steps', text: '\n<Steps>\n<Step>\n### 第一步\n填写内容\n</Step>\n<Step>\n### 第二步\n填写内容\n</Step>\n</Steps>\n' },
  { label: '标签页 Tabs', text: '\n<Tabs items={[\'Windows\', \'网页端\']}>\n<Tab value="Windows">Windows 内容</Tab>\n<Tab value="网页端">网页端内容</Tab>\n</Tabs>\n' },
  { label: '折叠面板 Accordion', text: '\n<Accordion title="点击展开">\n这里填写内容。\n</Accordion>\n' },
  { label: '文件树 Files', text: '\n<Files>\n<File name="CampusRelayClient.App.exe" />\n</Files>\n' },
  { label: '代码块 CodeBlock', text: '\n\u0060\u0060\u0060powershell\n# 在这里输入命令\n\u0060\u0060\u0060\n' },
];

export default function AdminPage() {
  const [auth, setAuth] = useState<boolean | null>(null);
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [pages, setPages] = useState<DocItem[]>([]);
  const [current, setCurrent] = useState<DocFile | null>(null);
  const [content, setContent] = useState('');
  const [mode, setMode] = useState<'source' | 'visual'>('source');
  const [newPath, setNewPath] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const loadPages = useCallback(async () => {
    const response = await fetch('/api/admin/pages');
    if (response.ok) setPages((await response.json()).pages || []);
  }, []);
  useEffect(() => { fetch('/api/admin/session').then(r => r.json()).then(d => { setAuth(d.authenticated); if (d.authenticated) loadPages(); }); }, [loadPages]);
  async function login(event: React.FormEvent) {
    event.preventDefault(); setLoginError('');
    const response = await fetch('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
    const data = await response.json();
    if (!response.ok) { setLoginError(data.error || '登录失败'); return; }
    setPassword(''); setAuth(true); await loadPages();
  }
  async function logout() { await fetch('/api/admin/logout', { method: 'POST' }); setAuth(false); setCurrent(null); setPages([]); }
  async function openDoc(path: string) {
    setMessage('正在读取…');
    const response = await fetch('/api/admin/pages?path=' + encodeURIComponent(path));
    if (!response.ok) { setMessage((await response.json()).error || '读取失败'); return; }
    const doc = await response.json(); setCurrent(doc); setContent(doc.content); setNewPath(''); setMode('source'); setMessage('');
  }
  function startNew() { setCurrent(null); setNewPath('content/docs/new-page.mdx'); setContent('---\ntitle: 新文档\ndescription: \n---\n\n'); setMode('source'); setMessage('填写路径与内容后点击「保存并发布」。'); }
  async function save() {
    const path = (current?.path || newPath).trim();
    if (!path) { setMessage('请填写文档路径，例如 content/docs/guide/faq.mdx'); return; }
    setBusy(true); setMessage('正在保存到 GitHub…');
    try {
      const response = await fetch('/api/admin/pages', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, content, sha: current?.path === path ? current.sha : undefined }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '保存失败');
      setCurrent({ path, content, sha: data.sha }); setNewPath(''); await loadPages(); setMessage('已保存到 GitHub，正在自动构建并部署到 docs.orlyn.top（约 1–2 分钟）。');
    } catch (error) { setMessage(error instanceof Error ? error.message : '保存失败'); }
    finally { setBusy(false); }
  }
  async function remove() {
    if (!current || !confirm('确定删除 ' + current.path + '？')) return;
    setBusy(true);
    try { const response = await fetch('/api/admin/pages', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: current.path, sha: current.sha }) }); if (!response.ok) throw new Error((await response.json()).error || '删除失败'); setCurrent(null); setContent(''); await loadPages(); setMessage('已删除并开始自动部署。'); }
    catch (error) { setMessage(error instanceof Error ? error.message : '删除失败'); }
    finally { setBusy(false); }
  }
  function insertSnippet(text: string) {
    const el = textareaRef.current; const start = el?.selectionStart ?? content.length; const end = el?.selectionEnd ?? content.length;
    setContent(content.slice(0, start) + text + content.slice(end));
    requestAnimationFrame(() => { if (el) { el.selectionStart = el.selectionEnd = start + text.length; el.focus(); } });
  }
  const previewUrl = current ? '/docs' + current.path.slice('content/docs'.length).replace(/\.mdx$/, '').replace(/\/index$/, '') : null;
  if (auth === null) return <div className="p-10 text-fd-muted-foreground">正在检查登录状态…</div>;
  if (!auth) return (<main className="flex min-h-screen items-center justify-center p-6"><form onSubmit={login} className="w-full max-w-md rounded-2xl border bg-fd-card p-8 shadow-sm"><div className="text-sm font-semibold text-fd-primary">CampusRelay Docs</div><h1 className="mt-2 text-2xl font-bold">文档管理员登录</h1><p className="mt-2 text-sm text-fd-muted-foreground">登录后可在线编写教程并发布到 docs.orlyn.top。</p>{loginError && <p className="mt-4 rounded-lg bg-red-500/10 p-3 text-sm text-red-500">{loginError}</p>}<input type="password" autoFocus value={password} onChange={e => setPassword(e.target.value)} placeholder="管理员密码" className="mt-6 w-full rounded-xl border bg-transparent px-4 py-3 outline-none focus:border-fd-primary" /><button className="mt-4 w-full rounded-xl bg-fd-primary px-4 py-3 font-medium text-fd-primary-foreground" type="submit">登录管理后台</button></form></main>);
  return (<main className="mx-auto max-w-7xl px-5 py-6"><header className="mb-5 flex items-center justify-between gap-4"><div><h1 className="text-2xl font-bold">CampusRelay 文档管理</h1><p className="text-sm text-fd-muted-foreground">保存后自动提交 GitHub main，并触发部署到 docs.orlyn.top。</p></div><div className="flex gap-2"><a href="/docs" className="rounded-lg border px-3 py-2 text-sm">查看文档站</a><button onClick={logout} className="rounded-lg border px-3 py-2 text-sm">退出</button></div></header>
    <div className="grid gap-5 md:grid-cols-[280px_1fr]">
      <aside className="rounded-2xl border bg-fd-card p-4"><div className="flex items-center justify-between"><h2 className="font-semibold">文档列表</h2><button onClick={startNew} className="rounded-lg bg-fd-primary px-2 py-1 text-xs text-fd-primary-foreground">新建</button></div><div className="mt-3 space-y-1">{pages.map(page => <button key={page.path} onClick={() => openDoc(page.path)} className={'block w-full rounded-lg px-2 py-2 text-left text-sm ' + (current?.path === page.path ? 'bg-fd-primary/10 text-fd-primary' : 'hover:bg-fd-muted')}>{page.path.slice('content/docs/'.length)}</button>)}</div></aside>
      <section className="min-w-0 rounded-2xl border bg-fd-card p-4">
        {!current && !newPath ? <p className="p-6 text-fd-muted-foreground">从左侧选择文档，或点击「新建」。</p> : (<>
          <div className="flex flex-wrap items-center gap-2">
            {current ? <code className="rounded bg-fd-muted px-2 py-1 text-sm">{current.path}</code> : <input value={newPath} onChange={e => setNewPath(e.target.value)} className="min-w-[330px] flex-1 rounded-lg border bg-transparent px-3 py-2 text-sm" placeholder="content/docs/guide/faq.mdx" />}
            <button onClick={() => setMode(mode === 'source' ? 'visual' : 'source')} className="rounded-lg border px-3 py-2 text-sm">切换至{mode === 'source' ? '可视化' : 'MDX 源码'}模式</button>
            <button disabled={busy} onClick={save} className="rounded-lg bg-fd-primary px-4 py-2 text-sm font-medium text-fd-primary-foreground disabled:opacity-50">{busy ? '处理中…' : '保存并发布'}</button>
            {current && <button disabled={busy} onClick={remove} className="rounded-lg border border-red-400 px-3 py-2 text-sm text-red-500">删除</button>}
            {current && previewUrl && <a href={previewUrl} target="_blank" className="rounded-lg border px-3 py-2 text-sm">打开文档</a>}
          </div>
          {mode === 'source' ? (<><p className="mt-3 text-xs text-fd-muted-foreground">源码模式支持所有 Fumadocs 组件；点击下方按钮可在光标处插入组件。</p><div className="mt-2 flex flex-wrap gap-2">{snippets.map(s => <button key={s.label} disabled={busy} onClick={() => insertSnippet(s.text)} className="rounded-full border px-3 py-1 text-xs hover:border-fd-primary">{s.label}</button>)}</div><textarea ref={textareaRef} value={content} onChange={e => setContent(e.target.value)} spellCheck={false} className="mt-3 min-h-[540px] w-full rounded-xl border bg-fd-background p-4 font-mono text-sm leading-6 outline-none focus:border-fd-primary" /></>) : (<><p className="mt-3 text-xs text-amber-500">可视化模式适合普通 Markdown；包含 Fumadocs 组件的文档请切回 MDX 源码模式编辑。</p><div className="mt-3"><MdxEditor markdown={content} onChange={setContent} /></div></>)}
          {message && <p className="mt-3 rounded-lg bg-fd-muted p-3 text-sm">{message}</p>}
        </>)}
      </section>
    </div>
  </main>);
}
