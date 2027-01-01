'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';

type AuditEntry = {
  id: string;
  at: string;
  actor: string;
  actorName: string;
  actorRole: string;
  action: string;
  target: string;
  detail: string;
  status: 'ok' | 'fail';
  ip: string;
};

const ACTION_LABEL: Record<string, string> = {
  login: '登录',
  'login.fail': '登录失败',
  'login.blocked': '登录被锁定',
  logout: '退出登录',
  'doc.create': '新建文档',
  'doc.publish': '发布文档',
  'doc.delete': '删除文档',
  'doc.restore': '回滚版本',
  'admin.create': '创建账号',
  'admin.update': '修改账号',
  'admin.remove': '删除账号',
  'admin.password': '修改自己密码',
  'admin.unbind_sso': '解除主站绑定',
  'login.sso': '主站登录',
};

const GROUPS: { key: string; label: string; actions: string[] }[] = [
  { key: '', label: '全部', actions: [] },
  { key: 'docs', label: '文档', actions: ['doc.create', 'doc.publish', 'doc.delete', 'doc.restore'] },
  { key: 'account', label: '账号', actions: ['admin.create', 'admin.update', 'admin.remove', 'admin.password', 'admin.unbind_sso'] },
  { key: 'login', label: '登录', actions: ['login', 'login.sso', 'login.fail', 'login.blocked', 'logout'] },
];

const ROLE_LABEL: Record<string, string> = { super: '超级管理员', admin: '普通管理员' };

function formatTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (input: number) => String(input).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export default function AuditPanel({ onClose }: { onClose: () => void }) {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [group, setGroup] = useState('');
  const [keyword, setKeyword] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true); setMessage('');
    try {
      const response = await fetch('/api/admin/audit?limit=300');
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '读取审计日志失败');
      setEntries(data.entries || []);
    } catch (error) { setMessage(error instanceof Error ? error.message : '读取审计日志失败'); } finally { setBusy(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const visible = useMemo(() => {
    const actions = GROUPS.find((item) => item.key === group)?.actions ?? [];
    const key = keyword.trim().toLowerCase();
    return entries
      .filter((entry) => (actions.length ? actions.includes(entry.action) : true))
      .filter((entry) => (key ? (entry.actor + entry.target + entry.detail + ACTION_LABEL[entry.action]).toLowerCase().includes(key) : true));
  }, [entries, group, keyword]);

  return (
    <div className="docs-admin-accounts">
      <div className="docs-admin-accounts-head">
        <div>
          <h2>操作审计</h2>
          <p>登录、发布、回滚、审核、账号变更都会留痕；记录写入仓库的 data/audit.json，保留最近 500 条</p>
        </div>
        <div className="docs-admin-account-actions" style={{ marginTop: 0 }}>
          <button className="docs-admin-btn" onClick={onClose}>← 返回文档编辑</button>
          <button className="docs-admin-btn" disabled={busy} onClick={() => void load()}>{busy ? '刷新中…' : '刷新'}</button>
        </div>
      </div>

      <div className="docs-admin-accounts-grid" style={{ gridTemplateColumns: 'minmax(0,1fr)' }}>
        <section className="docs-admin-accounts-list">
          <div className="docs-admin-review-tabs">
            {GROUPS.map((item) => (
              <button key={item.key || 'all'} className={group === item.key ? 'on' : ''} onClick={() => setGroup(item.key)}>{item.label}</button>
            ))}
          </div>
          <input
            className="docs-admin-inline-input"
            type="text"
            placeholder="搜索账号、文档路径或动作，例如 root、content/docs、回滚"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
          />

          {visible.map((entry) => (
            <div key={entry.id} className="docs-admin-account">
              <div className="docs-admin-account-top">
                <div>
                  <strong>{ACTION_LABEL[entry.action] || entry.action}</strong>
                  <span className="docs-admin-account-name">{entry.target || '—'}</span>
                  <span className={'docs-admin-tag ' + (entry.status === 'fail' ? 'off' : 'self')}>{entry.status === 'fail' ? '失败' : '成功'}</span>
                </div>
                <span className="docs-admin-account-name">{formatTime(entry.at)}</span>
              </div>
              <div className="docs-admin-account-perms">
                <span className="docs-admin-perm">{entry.actorName}@{entry.actor}</span>
                {entry.actorRole && <span className="docs-admin-perm">{ROLE_LABEL[entry.actorRole] || entry.actorRole}</span>}
                {entry.detail && <span className="docs-admin-perm">{entry.detail}</span>}
              </div>
            </div>
          ))}

          {visible.length === 0 && <p className="docs-admin-hint">{busy ? '正在读取…' : '还没有匹配的审计记录。'}</p>}
        </section>
      </div>

      {message && <p className="docs-admin-message" style={{ width: 'min(1180px, calc(100% - 48px))', margin: '12px auto 0' }}>{message}</p>}
    </div>
  );
}
