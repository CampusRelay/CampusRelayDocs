'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';

type Permission = { key: string; label: string; description: string };
type AdminRow = {
  username: string; displayName: string; role: 'super' | 'admin'; permissions: string[];
  status: 'active' | 'disabled'; createdAt: string; createdBy: string; self: boolean; manageable: boolean;
};

const emptyForm = { username: '', displayName: '', password: '', permissions: ['docs.edit'] as string[] };

export default function AdminAccounts({ mine, canGrant, onClose }: { mine: string[]; canGrant: boolean; onClose: () => void }) {
  const [catalog, setCatalog] = useState<Permission[]>([]);
  const [admins, setAdmins] = useState<AdminRow[]>([]);
  const [form, setForm] = useState(emptyForm);
  const [editing, setEditing] = useState<string | null>(null);
  const [editPerms, setEditPerms] = useState<string[]>([]);
  const [editPassword, setEditPassword] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const grantable = useMemo(() => (canGrant ? catalog : catalog.filter((item) => item.key === 'docs.edit')), [catalog, canGrant]);

  const load = useCallback(async () => {
    const [permRes, adminRes] = await Promise.all([fetch('/api/admin/permissions'), fetch('/api/admin/admins')]);
    if (permRes.ok) setCatalog((await permRes.json()).permissions || []);
    if (adminRes.ok) setAdmins((await adminRes.json()).admins || []);
    else setMessage((await adminRes.json()).error || '读取管理员失败');
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function create() {
    setBusy(true); setMessage('');
    try {
      const response = await fetch('/api/admin/admins', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '创建失败');
      setMessage('管理员「' + data.admin.displayName + '」已创建');
      setForm(emptyForm); await load();
    } catch (error) { setMessage(error instanceof Error ? error.message : '创建失败'); } finally { setBusy(false); }
  }

  async function update(username: string, payload: Record<string, unknown>) {
    setBusy(true); setMessage('');
    try {
      const response = await fetch('/api/admin/admins', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, ...payload }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '更新失败');
      setMessage('已更新「' + data.admin.displayName + '」');
      setEditing(null); setEditPassword(''); await load();
    } catch (error) { setMessage(error instanceof Error ? error.message : '更新失败'); } finally { setBusy(false); }
  }

  async function remove(username: string) {
    if (!confirm('确定删除管理员「' + username + '」？')) return;
    setBusy(true); setMessage('');
    try {
      const response = await fetch('/api/admin/admins?username=' + encodeURIComponent(username), { method: 'DELETE' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '删除失败');
      setMessage('已删除「' + username + '」'); await load();
    } catch (error) { setMessage(error instanceof Error ? error.message : '删除失败'); } finally { setBusy(false); }
  }

  function toggle(list: string[], key: string) { return list.includes(key) ? list.filter((item) => item !== key) : [...list, key]; }

  return (
    <div className="docs-admin-accounts" role="region" aria-label="管理员管理">
      <div className="docs-admin-accounts-head">
        <div><h2>管理员管理</h2><p>最高管理员拥有全部权限；普通管理员只能授予自己已有的权限。创建、改权限都会写入仓库 data/admins.json。</p></div>
        <button className="docs-admin-btn" onClick={onClose}>← 返回文档编辑</button>
      </div>

      <div className="docs-admin-accounts-grid">
        <section className="docs-admin-accounts-list">
          {admins.map((admin) => (
            <div key={admin.username} className="docs-admin-account">
              <div className="docs-admin-account-top">
                <div>
                  <strong>{admin.displayName}</strong>
                  <span className="docs-admin-account-name">@{admin.username}</span>
                  {admin.role === 'super' ? <span className="docs-admin-tag super">超级管理员</span> : <span className="docs-admin-tag">普通管理员</span>}
                  {admin.status === 'disabled' && <span className="docs-admin-tag off">已停用</span>}
                  {admin.self && <span className="docs-admin-tag self">当前登录</span>}
                </div>
                <div className="docs-admin-account-actions">
                  {canGrant && admin.role !== 'super' && admin.manageable && (
                    <button className="docs-admin-btn" disabled={busy} onClick={() => { setEditing(editing === admin.username ? null : admin.username); setEditPerms(admin.permissions); setEditPassword(''); }}>配置权限</button>
                  )}
                  {admin.role !== 'super' && !admin.self && admin.manageable && (
                    <button className="docs-admin-btn danger" disabled={busy} onClick={() => remove(admin.username)}>删除</button>
                  )}
                </div>
              </div>
              <div className="docs-admin-account-perms">
                {admin.role === 'super' ? <span className="docs-admin-perm all">全部权限</span> : admin.permissions.map((key) => (
                  <span key={key} className="docs-admin-perm">{catalog.find((item) => item.key === key)?.label || key}</span>
                ))}
              </div>
              {editing === admin.username && (
                <div className="docs-admin-account-edit">
                  <p className="docs-admin-hint">勾选要保留的权限，留空不允许提交；重置密码会立刻让该账号已登录的会话失效。</p>
                  <div className="docs-admin-perm-picker">
                    {grantable.map((item) => (
                      <label key={item.key} className={'docs-admin-perm-option' + (editPerms.includes(item.key) ? ' on' : '')}>
                        <input type="checkbox" checked={editPerms.includes(item.key)} onChange={() => setEditPerms(toggle(editPerms, item.key))} />
                        <span><strong>{item.label}</strong><small>{item.description}</small></span>
                      </label>
                    ))}
                  </div>
                  <input className="docs-admin-inline-input" type="text" placeholder="新密码（留空则不修改，至少 10 位字母加数字）" value={editPassword} onChange={(event) => setEditPassword(event.target.value)} />
                  <div className="docs-admin-account-actions">
                    <button className="docs-admin-btn primary" disabled={busy} onClick={() => update(admin.username, { permissions: editPerms, ...(editPassword ? { password: editPassword } : {}) })}>保存修改</button>
                    <button className="docs-admin-btn" disabled={busy} onClick={() => update(admin.username, { status: admin.status === 'active' ? 'disabled' : 'active' })}>{admin.status === 'active' ? '停用账号' : '启用账号'}</button>
                  </div>
                </div>
              )}
            </div>
          ))}
          {!admins.length && <p className="docs-admin-hint">还没有管理员账号。用下方表单创建第一个。</p>}
        </section>

        <section className="docs-admin-accounts-create">
          <h3>新建普通管理员</h3>
          <label className="docs-admin-field"><span>登录账号</span>
            <input value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value })} placeholder="3–32 位小写字母、数字或 . _ -" autoComplete="off" />
          </label>
          <label className="docs-admin-field"><span>显示名称</span>
            <input value={form.displayName} onChange={(event) => setForm({ ...form, displayName: event.target.value })} placeholder="例如：运维 张三" autoComplete="off" />
          </label>
          <label className="docs-admin-field"><span>初始密码</span>
            <input type="password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} placeholder="至少 10 位，字母＋数字" autoComplete="new-password" />
          </label>
          <div className="docs-admin-perm-picker">
            {grantable.map((item) => (
              <label key={item.key} className={'docs-admin-perm-option' + (form.permissions.includes(item.key) ? ' on' : '')}>
                <input type="checkbox" checked={form.permissions.includes(item.key)} onChange={() => setForm({ ...form, permissions: toggle(form.permissions, item.key) })} />
                <span><strong>{item.label}</strong><small>{item.description}</small></span>
              </label>
            ))}
          </div>
          <p className="docs-admin-hint">只能授予你自己拥有的权限（当前：{mine.map((key) => catalog.find((item) => item.key === key)?.label || key).join('、') || '无'}）。</p>
          <button className="docs-admin-btn primary" disabled={busy} onClick={create}>{busy ? '处理中…' : '创建管理员'}</button>
          {message && <div className="docs-admin-message" style={{ margin: '12px 0 0' }}>{message}</div>}
        </section>
      </div>
    </div>
  );
}
