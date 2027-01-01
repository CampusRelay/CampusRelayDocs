'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';

type Permission = { key: string; label: string; description: string };
type Role = 'admin' | 'member';
type AdminRow = {
  username: string; displayName: string; role: 'super' | 'admin' | 'member'; permissions: string[];
  status: 'active' | 'disabled'; createdAt: string; createdBy: string; self: boolean; manageable: boolean; sso?: boolean;
};

const emptyForm = { username: '', displayName: '', password: '', role: 'admin' as Role, permissions: ['docs.edit', 'docs.rollback'] as string[] };

export default function AdminAccounts({ mine, canGrant, meUsername, onClose }: { mine: string[]; canGrant: boolean; meUsername: string; onClose: () => void }) {
  const [catalog, setCatalog] = useState<Permission[]>([]);
  const [admins, setAdmins] = useState<AdminRow[]>([]);
  const [form, setForm] = useState(emptyForm);
  const [editing, setEditing] = useState<string | null>(null);
  const [editPerms, setEditPerms] = useState<string[]>([]);
  const [editRole, setEditRole] = useState<Role>('admin');
  const [editPassword, setEditPassword] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const grantable = useMemo(() => (canGrant ? catalog : catalog.filter((item) => ['docs.edit', 'docs.submit', 'review.approve'].includes(item.key))), [catalog, canGrant]);
  const roleCatalog = useMemo(() => grantable.filter((item) => item.key !== 'docs.submit'), [grantable]);

  const load = useCallback(async () => {
    const [permRes, adminRes] = await Promise.all([fetch('/api/admin/permissions'), fetch('/api/admin/admins')]);
    if (permRes.ok) setCatalog((await permRes.json()).permissions || []);
    if (adminRes.ok) setAdmins((await adminRes.json()).admins || []);
    else setMessage((await adminRes.json()).error || '读取成员失败');
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function create() {
    setBusy(true); setMessage('');
    try {
      const payload = form.role === 'member' ? { ...form, permissions: ['docs.submit'] } : form;
      const response = await fetch('/api/admin/admins', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '创建失败');
      setMessage((form.role === 'member' ? '普通成员「' : '管理员「') + data.admin.displayName + '」已创建');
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
    if (!confirm('确定删除账号「' + username + '」？删除后对方立即无法登录。')) return;
    setBusy(true); setMessage('');
    try {
      const response = await fetch('/api/admin/admins?username=' + encodeURIComponent(username), { method: 'DELETE' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '删除失败');
      setMessage('已删除「' + username + '」'); await load();
    } catch (error) { setMessage(error instanceof Error ? error.message : '删除失败'); } finally { setBusy(false); }
  }

  function toggle(list: string[], key: string) { return list.includes(key) ? list.filter((item) => item !== key) : [...list, key]; }
  function roleLabel(role: AdminRow['role']) { return role === 'super' ? '超级管理员' : role === 'admin' ? '普通管理员' : '普通成员'; }

  return (
    <div className="docs-admin-accounts" role="region" aria-label="成员管理">
      <div className="docs-admin-accounts-head">
        <div>
          <h2>成员与管理员</h2>
          <p>超级管理员拥有全部权限；普通管理员按勾选权限直接发布；普通成员只能提交改动，需管理员审核。账号数据写入仓库 data/admins.json。</p>
        </div>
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
                  <span className={'docs-admin-tag ' + (admin.role === 'super' ? 'super' : '')}>{roleLabel(admin.role)}</span>
                  {admin.status === 'disabled' && <span className="docs-admin-tag off">已停用</span>}
                  {admin.sso && <span className="docs-admin-tag sso">已绑主站</span>}
                  {admin.self && <span className="docs-admin-tag self">当前登录</span>}
                </div>
                <div className="docs-admin-account-actions">
                  {canGrant && admin.role !== 'super' && admin.manageable && (
                    <button className="docs-admin-btn" disabled={busy} onClick={() => { setEditing(editing === admin.username ? null : admin.username); setEditPerms(admin.permissions); setEditRole(admin.role === 'member' ? 'member' : 'admin'); setEditPassword(''); }}>
                      {admin.role === 'member' ? '账号设置' : '配置权限'}
                    </button>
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
                  <p className="docs-admin-hint">重置密码会立刻让这个账号已登录的会话失效。改角色会按新角色重算权限。</p>
                  <div className="docs-admin-role-picker">
                    <button className={editRole === 'admin' ? 'on' : ''} disabled={busy} onClick={() => setEditRole('admin')}>普通管理员</button>
                    <button className={editRole === 'member' ? 'on' : ''} disabled={busy} onClick={() => setEditRole('member')}>普通成员</button>
                  </div>
                  {editRole === 'member' ? (
                    <p className="docs-admin-hint">普通成员固定只有「提交修改」：改动进入待审核队列，管理员通过后才发布。</p>
                  ) : (
                    <div className="docs-admin-perm-picker">
                      {roleCatalog.map((item) => (
                        <label key={item.key} className={'docs-admin-perm-option' + (editPerms.includes(item.key) ? ' on' : '')}>
                          <input type="checkbox" checked={editPerms.includes(item.key)} onChange={() => setEditPerms(toggle(editPerms, item.key))} />
                          <span><strong>{item.label}</strong><small>{item.description}</small></span>
                        </label>
                      ))}
                    </div>
                  )}
                  <input className="docs-admin-inline-input" type="text" placeholder="新密码（留空则不修改，至少 10 位字母加数字）" value={editPassword} onChange={(event) => setEditPassword(event.target.value)} />
                  <div className="docs-admin-account-actions">
                    <button
                      className="docs-admin-btn primary"
                      disabled={busy}
                      onClick={() => update(admin.username, {
                        role: editRole,
                        ...(editRole === 'admin' ? { permissions: editPerms } : {}),
                        ...(editPassword ? { password: editPassword } : {}),
                      })}
                    >
                      保存修改
                    </button>
                    <button className="docs-admin-btn" disabled={busy} onClick={() => update(admin.username, { status: admin.status === 'active' ? 'disabled' : 'active' })}>{admin.status === 'active' ? '停用账号' : '启用账号'}</button>
                    {admin.sso && <button className="docs-admin-btn" disabled={busy} onClick={() => { if (confirm('解除「' + admin.username + '」与主站账号的绑定？解除后对方需要用账号密码重新绑定。')) void update(admin.username, { sso: false }); }}>解除主站绑定</button>}
                  </div>
                </div>
              )}
            </div>
          ))}
          {!admins.length && <p className="docs-admin-hint">还没有账号。用右侧表单创建第一个（会接管为超级管理员）。</p>}
        </section>

        <section className="docs-admin-accounts-create">
          <h3>新建账号</h3>
          <div className="docs-admin-role-picker">
            <button className={form.role === 'admin' ? 'on' : ''} onClick={() => setForm({ ...form, role: 'admin' })}>普通管理员</button>
            <button className={form.role === 'member' ? 'on' : ''} onClick={() => setForm({ ...form, role: 'member' })}>普通成员</button>
          </div>
          <label className="docs-admin-field"><span>登录账号</span>
            <input value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value })} placeholder="3–32 位小写字母、数字或 . _ -" autoComplete="off" />
          </label>
          <label className="docs-admin-field"><span>显示名称</span>
            <input value={form.displayName} onChange={(event) => setForm({ ...form, displayName: event.target.value })} placeholder="例如：运维 张三" autoComplete="off" />
          </label>
          <label className="docs-admin-field"><span>初始密码</span>
            <input type="password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} placeholder="至少 10 位，字母＋数字" autoComplete="new-password" />
          </label>

          {form.role === 'member' ? (
            <p className="docs-admin-hint">普通成员固定权限：提交修改（新建 / 修改 / 删除都要审核）。创建后不能直接发布文档。</p>
          ) : (
            <div className="docs-admin-perm-picker">
              {roleCatalog.map((item) => (
                <label key={item.key} className={'docs-admin-perm-option' + (form.permissions.includes(item.key) ? ' on' : '')}>
                  <input type="checkbox" checked={form.permissions.includes(item.key)} onChange={() => setForm({ ...form, permissions: toggle(form.permissions, item.key) })} />
                  <span><strong>{item.label}</strong><small>{item.description}</small></span>
                </label>
              ))}
            </div>
          )}
          <p className="docs-admin-hint">
            只能授予你自己拥有的权限（当前：{mine.map((key) => catalog.find((item) => item.key === key)?.label || key).join('、') || '无'}）。{meUsername ? '当前登录：@' + meUsername : ''}
          </p>
          <button className="docs-admin-btn primary" disabled={busy} onClick={create}>{busy ? '处理中…' : form.role === 'member' ? '创建普通成员' : '创建管理员'}</button>
          {message && <div className="docs-admin-message" style={{ margin: '12px 0 0' }}>{message}</div>}
        </section>
      </div>
    </div>
  );
}
