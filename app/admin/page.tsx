'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';

const MdxEditor = dynamic(() => import('@/components/admin/MdxEditor'), { ssr: false, loading: () => <div className="docs-admin-empty">正在加载可视化编辑器…</div> });
const AdminAccounts = dynamic(() => import('@/components/admin/AdminAccounts'), { ssr: false, loading: () => <div className="docs-admin-empty">正在加载管理员面板…</div> });
const ReviewPanel = dynamic(() => import('@/components/admin/ReviewPanel'), { ssr: false, loading: () => <div className="docs-admin-empty">正在加载审核队列…</div> });
const AuditPanel = dynamic(() => import('@/components/admin/AuditPanel'), { ssr: false, loading: () => <div className="docs-admin-empty">正在加载审计日志…</div> });
const HistoryPanel = dynamic(() => import('@/components/admin/HistoryPanel'), { ssr: false, loading: () => <div className="docs-admin-empty">正在加载版本历史…</div> });
type Me = { username: string; displayName: string; role: 'super' | 'admin' | 'member'; permissions: string[]; bootstrap: boolean };
type DocItem = { path: string; title: string; folder: string };
type DocFolder = { path: string; title: string };
type DocFile = { path: string; content: string; sha: string };
type Heading = { level: number; text: string; line: number };
const tick = String.fromCharCode(96);
const snippets = [
  { label: '提示框 Callout', text: '\n<Callout type="info" title="提示">\n在这里填写提示内容。\n</Callout>\n' },
  { label: '步骤 Steps', text: '\n<Steps>\n<Step>\n### 第一步\n填写内容\n</Step>\n<Step>\n### 第二步\n填写内容\n</Step>\n</Steps>\n' },
  { label: '标签页 Tabs', text: '\n<Tabs items={[\'Windows\', \'网页端\']}>\n<Tab value="Windows">Windows 内容</Tab>\n<Tab value="网页端">网页端内容</Tab>\n</Tabs>\n' },
  { label: '折叠面板 Accordion', text: '\n<Accordion title="点击展开">\n这里填写内容。\n</Accordion>\n' },
  { label: '文件树 Files', text: '\n<Files>\n<File name="CampusRelayClient.App.exe" />\n</Files>\n' },
  { label: '代码块 CodeBlock', text: '\n' + tick.repeat(3) + 'powershell\n# 在这里输入命令\n' + tick.repeat(3) + '\n' },
];
const folderRank = (path: string) => { const order = ['', 'guide', 'admin', 'client', 'help']; const i = order.indexOf(path); return i === -1 ? 99 : i; };
/** 主站登录失败时回调带回来的错误码，翻成一句人话。 */
const SSO_ERROR_TEXT: Record<string, string> = {
  disabled: '文档站还没有开启主站登录，请联系超级管理员',
  state: '登录状态已过期或被中断，请重新点一次「使用主站登录」',
  denied: '你在主站取消了这次授权',
  token_failed: '主站没有返回可用的令牌，请稍后再试',
  userinfo_failed: '读取主站账号信息失败，请稍后再试',
  userinfo_invalid: '主站账号信息不完整，无法登录',
  not_admin: '这个主站账号还没有绑定文档站账号，请用「账号 + 密码」完成绑定',
  already_bound: '该文档站账号已绑定另一个主站账号，需要超级管理员先解除绑定',
  disabled_account: '这个文档站账号已被停用',
  provision_failed: '创建文档站账号失败，请稍后重试',
  bad_profile: '主站账号名无效',
  unknown: '主站登录失败，请稍后再试或改用账号密码登录',
};

function parseHeadings(value: string): Heading[] {
  const lines = value.split(String.fromCharCode(10)); const result: Heading[] = [];
  for (let i = 0; i < lines.length; i++) { let level = 0; while (level < lines[i].length && lines[i][level] === '#') level++; if (level >= 1 && level <= 4 && lines[i][level] === ' ') result.push({ level, text: lines[i].slice(level + 1).trim(), line: i }); }
  return result;
}
function frontmatterTitle(value: string): string {
  const lines = value.split(String.fromCharCode(10)); if (lines[0] !== '---') return '';
  for (let i = 1; i < lines.length && lines[i] !== '---'; i++) { if (lines[i].startsWith('title:')) return lines[i].slice(6).trim().replace(/^['"]|['"]$/g, ''); }
  return '';
}

export default function AdminPage() {
  const [auth, setAuth] = useState<boolean | null>(null);
  const [loginName, setLoginName] = useState(''); const [password, setPassword] = useState(''); const [loginError, setLoginError] = useState('');
  const [me, setMe] = useState<Me | null>(null); const [needsSetup, setNeedsSetup] = useState(false); const [ssoEnabled, setSsoEnabled] = useState(false); const [ssoBind, setSsoBind] = useState(false); const [showAccounts, setShowAccounts] = useState(false); const [showReview, setShowReview] = useState(false); const [showAudit, setShowAudit] = useState(false); const [showHistory, setShowHistory] = useState(false); const [pendingReviews, setPendingReviews] = useState(0);
  const [pages, setPages] = useState<DocItem[]>([]); const [folders, setFolders] = useState<DocFolder[]>([]);
  const [current, setCurrent] = useState<DocFile | null>(null); const [content, setContent] = useState('');
  const [mode, setMode] = useState<'source' | 'visual'>('source'); const [newPath, setNewPath] = useState('');
  const [message, setMessage] = useState(''); const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState(''); const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [activeHeading, setActiveHeading] = useState<number | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null); const editorContentRef = useRef<HTMLDivElement>(null);
  const loadPages = useCallback(async () => { const response = await fetch('/api/admin/pages'); if (response.ok) { const data = await response.json(); setPages(data.pages || []); setFolders(data.folders || []); } }, []);
  const loadPending = useCallback(async () => { const response = await fetch('/api/admin/reviews'); if (response.ok) { const data = await response.json(); setPendingReviews(typeof data.pending === 'number' ? data.pending : 0); } }, []);
  useEffect(() => {
    // 主站登录跳回来时带 sso_error / sso_ok，放进登录提示里
    const params = new URLSearchParams(window.location.search);
    const ssoError = params.get('sso_error') || '';
    if (ssoError) setLoginError(SSO_ERROR_TEXT[ssoError] || SSO_ERROR_TEXT.unknown);
    if (params.get('sso_bind') === '1') setSsoBind(true);
    if (ssoError || params.get('sso_ok') || params.get('sso_bind')) window.history.replaceState(null, '', '/admin');
    fetch('/api/admin/session').then(r => r.json()).then(d => { setAuth(d.authenticated); setMe(d.user || null); setNeedsSetup(!!d.needsSetup); setSsoEnabled(!!d.ssoEnabled); if (d.authenticated) { loadPages(); if ((d.user?.permissions || []).includes('review.approve')) loadPending(); } }).catch(() => setAuth(false));
  }, [loadPages, loadPending]);
  async function login(event: React.FormEvent) {
    event.preventDefault(); setLoginError(''); const response = await fetch('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: loginName, password }) }); const data = await response.json();
    if (!response.ok) { setLoginError(data.error || '登录失败'); return; } setPassword(''); setMe(data.user || null); setAuth(true); await loadPages(); if ((data.user?.permissions || []).includes('review.approve')) await loadPending();
  }
  async function bindSso(event: React.FormEvent) {
    event.preventDefault(); setLoginError(''); setBusy(true);
    const response = await fetch('/api/admin/oauth/bind', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: loginName, password }) });
    const data = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) { setLoginError(data.error || '绑定失败'); return; }
    setPassword(''); setSsoBind(false); setAuth(true);
    const session = await fetch('/api/admin/session').then(r => r.json()).catch(() => null);
    setMe(session?.user || null); await loadPages();
    if ((session?.user?.permissions || []).includes('review.approve')) await loadPending();
  }
  async function logout() { await fetch('/api/admin/logout', { method: 'POST' }); setAuth(false); setMe(null); setShowAccounts(false); setShowAudit(false); setShowHistory(false); setCurrent(null); setPages([]); setFolders([]); }
  async function openDoc(path: string) {
    setMessage('正在读取…'); const response = await fetch('/api/admin/pages?path=' + encodeURIComponent(path)); if (!response.ok) { setMessage((await response.json()).error || '读取失败'); return; }
    const doc = await response.json(); setCurrent(doc); setContent(doc.content); setNewPath(''); setMode('source'); setMessage(''); setActiveHeading(null); setShowHistory(false);
  }
  function startNew() { setCurrent(null); setNewPath('content/docs/new-page.mdx'); setContent('---\ntitle: 新文档\ndescription: \n---\n\n'); setMode('source'); setMessage(canEdit ? '填写路径与内容后点击「保存并发布」，路径中的文件夹会自动归类。' : '填写路径与内容后点击「提交待审核」，管理员通过后才会发布。'); setActiveHeading(null); }
  async function save() {
    const path = (current?.path || newPath).trim(); if (!path) { setMessage('请填写文档路径，例如 content/docs/guide/faq.mdx'); return; }
    if (!canEdit) { await submitForReview(path, 'update'); return; }
    setBusy(true); setMessage('正在保存到 GitHub…');
    try { const response = await fetch('/api/admin/pages', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, content, sha: current?.path === path ? current.sha : undefined }) }); const data = await response.json(); if (!response.ok) throw new Error(data.error || '保存失败'); setCurrent({ path, content, sha: data.sha }); setNewPath(''); await loadPages(); setMessage('已保存到 GitHub，正在自动构建并部署到 docs.orlyn.top（约 1–2 分钟）。'); }
    catch (error) { setMessage(error instanceof Error ? error.message : '保存失败'); } finally { setBusy(false); }
  }
  async function submitForReview(path: string, action: 'update' | 'create' | 'delete') {
    if (!confirm(action === 'delete' ? '提交删除申请？通过审核后文档才会真正下线。' : '提交给管理员审核？通过后才会发布到 docs.orlyn.top。')) return;
    setBusy(true); setMessage('正在提交审核…');
    try {
      const response = await fetch('/api/admin/reviews', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, content: action === 'delete' ? '' : content, action, sha: current?.path === path ? current.sha : undefined }) });
      const data = await response.json(); if (!response.ok) throw new Error(data.error || '提交失败');
      setMessage('已提交待审核，管理员通过后自动发布。可以在右上角「审核」里查看进度。');
      await loadPending(); setShowReview(true);
    } catch (error) { setMessage(error instanceof Error ? error.message : '提交失败'); } finally { setBusy(false); }
  }
  async function remove() {
    if (!current) return;
    if (!canEdit) { await submitForReview(current.path, 'delete'); return; }
    if (!confirm('确定删除「' + (currentTitle || current.path) + '」？')) return; setBusy(true);
    try { const response = await fetch('/api/admin/pages', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: current.path, sha: current.sha }) }); if (!response.ok) throw new Error((await response.json()).error || '删除失败'); setCurrent(null); setContent(''); await loadPages(); setMessage('已删除并开始自动部署。'); }
    catch (error) { setMessage(error instanceof Error ? error.message : '删除失败'); } finally { setBusy(false); }
  }
  function insertSnippet(text: string) { const el = textareaRef.current; const start = el?.selectionStart ?? content.length; const end = el?.selectionEnd ?? content.length; setContent(content.slice(0, start) + text + content.slice(end)); requestAnimationFrame(() => { if (el) { el.selectionStart = el.selectionEnd = start + text.length; el.focus(); } }); }
  function jumpHeading(heading: Heading) {
    setActiveHeading(heading.line);
    if (mode === 'source') { requestAnimationFrame(() => { const el = textareaRef.current; if (!el) return; const lines = content.split(String.fromCharCode(10)); const before = lines.slice(0, heading.line).join(String.fromCharCode(10)); const lineStart = before.length; const lineText = lines[heading.line] || ''; const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 24; el.scrollTo({ top: Math.max(0, heading.line * lineHeight - el.clientHeight / 3), behavior: 'smooth' }); el.setSelectionRange(lineStart, lineStart + lineText.length); el.focus({ preventScroll: true }); }); return; }
    const nodes = editorContentRef.current?.querySelectorAll('h1,h2,h3,h4') || []; const match = Array.from(nodes).find(node => node.textContent?.trim() === heading.text); if (match) match.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  const currentTitle = current ? (pages.find(p => p.path === current.path)?.title || frontmatterTitle(content) || current.path.split('/').pop()!.replace(/\.mdx$/, '')) : (newPath ? (frontmatterTitle(content) || '新建文档') : '');
  const toc = parseHeadings(content);
  const searchKey = search.trim().toLowerCase();
  const grouped = (() => {
    const map = new Map<string, DocItem[]>();
    for (const page of pages) { if (searchKey && !(page.title + ' ' + page.path).toLowerCase().includes(searchKey)) continue; map.set(page.folder, [...(map.get(page.folder) || []), page]); }
    return Array.from(map.entries()).sort((a, b) => folderRank(a[0]) - folderRank(b[0]) || a[0].localeCompare(b[0])).map(([path, items]) => ({ path, items, title: path ? (folders.find(f => f.path === path)?.title || path.split('/').pop()?.replaceAll('-', ' ') || path) : '总览' }));
  })();
  const dirty = current ? content !== current.content : !!newPath;
  const canEdit = !!me?.permissions.includes('docs.edit');
  const canSubmit = !!me?.permissions.includes('docs.submit');
  const canReview = !!me?.permissions.includes('review.approve');
  const canAudit = !!me?.permissions.includes('audit.view');
  const canRollback = !!me?.permissions.includes('docs.rollback');
  const readOnly = !canEdit && !canSubmit;
  const meRoleLabel = me?.role === 'super' ? '超级管理员' : me?.role === 'member' ? '普通成员' : '普通管理员';
  const hasMdxComponents = content.includes('<');
  const previewUrl = current ? '/docs' + current.path.slice('content/docs'.length).replace(/\.mdx$/, '').replace(/\/index$/, '') : null;

  if (auth === null) return <div className="docs-admin-empty">正在检查登录状态…</div>;
  if (!auth && ssoBind) return (<div className="docs-admin-login-wrap"><form onSubmit={bindSso} className="docs-admin-login"><div className="docs-admin-mark" style={{ width: 42, height: 42, borderRadius: 13, fontSize: 22 }}>C</div><h1>绑定文档站账号</h1><p>主站已经确认了你的身份。请输入这个文档站上已有的「账号 + 密码」，把它和主站账号绑在一起，之后就能直接一键登录。</p>{loginError && <div className="docs-admin-error">{loginError}</div>}<input type="text" autoFocus value={loginName} onChange={e => setLoginName(e.target.value)} placeholder="文档站账号" autoComplete="username" maxLength={32} /><input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="这个账号的密码" autoComplete="current-password" maxLength={128} /><button type="submit" disabled={busy}>{busy ? '正在绑定…' : '绑定并登录 →'}</button><p style={{ fontSize: 12.5, opacity: 0.65, margin: '2px 0 0', lineHeight: 1.6 }}>还没有文档站账号？先让超级管理员在「成员」里创建，再来绑定。</p><button type="button" className="docs-admin-link" onClick={() => { setSsoBind(false); setLoginError(''); }}>返回账号密码登录</button></form></div>);
  if (!auth) return (<div className="docs-admin-login-wrap"><form onSubmit={login} className="docs-admin-login"><div className="docs-admin-mark" style={{ width: 42, height: 42, borderRadius: 13, fontSize: 22 }}>C</div><h1>文档管理员登录</h1><p>CampusRelay Docs · 用账号密码或 CampusRelay 主站账号登录，保存文档后自动发布到 docs.orlyn.top。</p>{loginError && <div className="docs-admin-error">{loginError}</div>}<input type="text" autoFocus value={loginName} onChange={e => setLoginName(e.target.value)} placeholder="管理员账号" autoComplete="username" maxLength={32} /><input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="密码" autoComplete="current-password" maxLength={128} /><button type="submit">登录管理后台 →</button>{ssoEnabled && <><div className="docs-admin-login-divider"><span>或</span></div><a className="docs-admin-sso" href="/api/admin/oauth/start">使用 CampusRelay 主站登录</a></>}</form></div>);
  return (<div>
    <header className="docs-admin-topbar"><div className="docs-admin-brand"><span className="docs-admin-mark">C</span><div><strong>CampusRelay 文档管理</strong><small>Docs Control Center</small></div></div><div className="docs-admin-topnav">{me && <span className="docs-admin-user"><span className="docs-admin-user-name">{me.displayName}</span><span className={'docs-admin-tag ' + (me.role === 'super' ? 'super' : '')}>{meRoleLabel}</span></span>}{me && (canReview || canSubmit) && <button onClick={() => { setShowReview(true); setShowAccounts(false); setShowAudit(false); setShowHistory(false); void loadPending(); }} className="docs-admin-link" style={{ cursor: 'pointer' }}>{canReview ? '审核' : '我的提交'}{pendingReviews ? ' (' + pendingReviews + ')' : ''}</button>}{me && me.permissions.includes('admin.manage') && <button onClick={() => { setShowAccounts(true); setShowReview(false); setShowAudit(false); setShowHistory(false); }} className="docs-admin-link" style={{ cursor: 'pointer' }}>成员</button>}{me && canAudit && <button onClick={() => { setShowAudit(true); setShowAccounts(false); setShowReview(false); setShowHistory(false); }} className="docs-admin-link" style={{ cursor: 'pointer' }}>审计</button>}<span className="docs-admin-chip">系统在线</span><a className="docs-admin-link" href="https://docs.orlyn.top/docs" target="_blank">查看文档站 ↗</a><button onClick={logout} className="docs-admin-link" style={{ cursor: 'pointer' }}>退出</button></div></header>
    {needsSetup && <div className="docs-admin-setup"><strong>还没有正式管理员账号</strong>你现在使用的是环境变量里的临时最高管理员密码。请到「管理员」里创建至少一个账号（建议用户名 root），创建后临时密码立即失效。</div>}
    {showAccounts && me && <AdminAccounts mine={me.permissions} canGrant={me.permissions.includes('admin.grant')} meUsername={me.username} onClose={() => setShowAccounts(false)} />}
    {showReview && me && <ReviewPanel username={me.username} canReview={canReview} canApprove={canReview && canEdit} onClose={() => { setShowReview(false); void loadPending(); }} />}
    {showAudit && me && <AuditPanel onClose={() => setShowAudit(false)} />}
    {showHistory && me && current && <HistoryPanel path={current.path} currentContent={content} canRollback={canRollback} onClose={() => setShowHistory(false)} onRestored={(nextContent, sha) => { setContent(nextContent); setCurrent({ path: current.path, content: nextContent, sha }); }} />}
    {!showAccounts && !showReview && !showAudit && !showHistory && <div className="docs-admin-layout">
      <aside className="docs-admin-sidebar"><div className="docs-admin-search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg><input value={search} onChange={e => setSearch(e.target.value)} placeholder="搜索教程标题或路径…" /></div><div className="docs-admin-sidehead"><span>文档目录</span><button className="docs-admin-new" onClick={startNew} disabled={readOnly} title={readOnly ? '当前账号没有编辑权限' : canEdit ? '' : '提交后会进入待审核队列'}>＋ 新建文档</button></div>
        {grouped.length === 0 && <p className="docs-admin-hint" style={{ padding: '10px 6px' }}>没有匹配的文档。</p>}
        {grouped.map(group => { const isCollapsed = !searchKey && !!collapsed[group.path]; return <div className="docs-admin-folder" key={group.path}><button className="docs-admin-folderhead" onClick={() => setCollapsed({ ...collapsed, [group.path]: !isCollapsed })}><span className={'chev ' + (isCollapsed ? 'collapsed' : '')}>▾</span><span className="fold">▱</span><span>{group.title}</span><span className="count">{group.items.length}</span></button>{!isCollapsed && <div>{group.items.map(page => <button key={page.path} title={page.path} onClick={() => openDoc(page.path)} className={'docs-admin-doc ' + (current?.path === page.path ? 'active' : '')}>{page.title}</button>)}</div>}</div>; })}
      </aside>
      <section className="docs-admin-main">
        <div key={current?.path || 'new:' + newPath} className="docs-admin-page-enter">
          <div className="docs-admin-dochead"><div><p className="docs-admin-kicker">{current ? '正在编辑' : newPath ? '新建文档' : '文档管理'}</p><h1>{currentTitle || '从左侧选择一篇文档'}</h1>{current && <p className="docs-admin-docpath">{current.path}</p>}{!current && newPath && <input value={newPath} onChange={e => setNewPath(e.target.value)} className="docs-admin-textarea" style={{ minHeight: 38, height: 38, padding: '8px 11px', marginTop: 9, fontSize: 12 }} placeholder="content/docs/guide/faq.mdx" />}</div>{current && <span className={'docs-admin-badge ' + (dirty ? 'dirty' : 'saved')}>{dirty ? '● 未保存' : '✓ 已保存'}</span>}</div>
          {!current && !newPath ? <div className="docs-admin-empty">在左侧文档目录中选择教程开始编辑。<br />想新增内容？点击「新建文档」，路径包含文件夹即可自动归类。</div> : (<>
            <div className="docs-admin-controls"><div className="docs-admin-segment"><button className={mode === 'source' ? 'active' : ''} onClick={() => setMode('source')}>MDX 源码</button><button className={mode === 'visual' ? 'active' : ''} onClick={() => { if (hasMdxComponents) { setMessage('这篇文档包含 Fumadocs 组件；请使用 MDX 源码模式编辑，避免可视化解析导致组件或 frontmatter 丢失。'); return; } setMode('visual'); }}>可视化编辑</button></div><span style={{ flex: 1 }} /><button disabled={busy || readOnly} onClick={save} className="docs-admin-btn primary" title={readOnly ? '当前账号没有编辑权限' : canEdit ? '' : '提交后需要管理员审核'}>{(busy ? '处理中…' : canEdit ? '保存并发布' : '提交待审核')}</button>{current && <a className="docs-admin-btn" href={previewUrl ?? '/docs'} target="_blank">打开文档 ↗</a>}{current && <button disabled={busy} onClick={() => setShowHistory(true)} className="docs-admin-btn" title="查看这篇文档的历史版本，可回滚到任意一版">历史</button>}{current && <button disabled={busy || readOnly} onClick={remove} className="docs-admin-btn danger">{canEdit ? '删除' : '申请删除'}</button>}</div>
            {!canEdit && canSubmit && <p className="docs-admin-hint" style={{ padding: '0 24px' }}>你是普通成员：改动不会直接发布，点「提交待审核」后由管理员审核，通过后自动构建上线。</p>}
            {readOnly && <p className="docs-admin-hint" style={{ padding: '0 24px' }}>当前账号没有编辑权限，只能查看文档。</p>}
            <div className="docs-admin-editor" ref={editorContentRef}>{mode === 'source' ? (<><p className="docs-admin-hint">源码模式支持全部 Fumadocs 组件。点击组件胶囊可在光标处插入；保存后自动构建部署。</p><div className="docs-admin-chips">{snippets.map(s => <button key={s.label} disabled={busy} onClick={() => insertSnippet(s.text)} className="docs-admin-chipbtn">{s.label}</button>)}</div><textarea ref={textareaRef} value={content} onChange={e => setContent(e.target.value)} spellCheck={false} className="docs-admin-textarea" /></>) : (<><p className="docs-admin-hint">可视化模式适合纯 Markdown 文档，并会保留 frontmatter；包含 Fumadocs 组件的文档会锁定在 MDX 源码模式，避免组件丢失。</p><div className="docs-admin-mdxeditor-wrap"><MdxEditor markdown={content} onChange={setContent} /></div></>)}</div>
            {message && <div className="docs-admin-message">{message}</div>}
          </>)}
        </div>
      </section>
      <aside className="docs-admin-toc"><h2>本页目录</h2>{toc.length ? toc.map(h => <button key={h.line} className={(h.level >= 2 ? 'lv' + h.level : '') + (activeHeading === h.line ? ' active' : '')} onClick={() => jumpHeading(h)}>{h.text}</button>) : <button onClick={() => setMode('source')}>暂无目录</button>}</aside>
    </div>}
  </div>);
}
