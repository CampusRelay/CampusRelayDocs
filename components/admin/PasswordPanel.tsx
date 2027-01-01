'use client';
import { useState } from 'react';

type Props = { username: string; onClose: () => void; onChanged?: () => void };

/** 修改自己的登录密码：验原密码 → 校验强度 → 其他设备登录失效。 */
export default function PasswordPanel({ username, onClose, onChanged }: Props) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [reveal, setReveal] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  function check(): string | null {
    if (!current) return '请输入当前密码';
    if (next.length < 10) return '新密码至少 10 位';
    if (next.length > 128) return '新密码不能超过 128 位';
    if (/\s/.test(next)) return '新密码不能包含空格等空白字符';
    if (!/[A-Za-z]/.test(next) || !/[0-9]/.test(next)) return '新密码必须同时包含字母和数字';
    if (next === current) return '新密码不能和当前密码相同';
    if (next.toLowerCase().includes(username.toLowerCase())) return '新密码里不要包含登录账号';
    if (next !== confirm) return '两次输入的新密码不一致';
    return null;
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(''); setMessage('');
    const problem = check();
    if (problem) { setError(problem); return; }

    setBusy(true);
    try {
      const response = await fetch('/api/admin/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword: current, newPassword: next }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '修改失败');
      setCurrent(''); setNext(''); setConfirm('');
      setMessage(data.message || '密码已更新，其他设备上的登录已失效');
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : '修改失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="docs-admin-accounts">
      <div className="docs-admin-accounts-head">
        <div>
          <h2>修改密码</h2>
          <p>当前账号 <strong>{username}</strong> · 改完后其他设备上的登录会立刻失效，这台设备保持登录。</p>
        </div>
        <button className="docs-admin-btn" onClick={onClose}>← 返回文档编辑</button>
      </div>

      <div className="docs-admin-accounts-grid" style={{ gridTemplateColumns: 'minmax(0,1fr)' }}>
        <section className="docs-admin-accounts-list">
          <form onSubmit={submit} className="docs-admin-pwform">
            <label>
              <span>当前密码</span>
              <input type={reveal ? 'text' : 'password'} value={current} onChange={e => setCurrent(e.target.value)} autoComplete="current-password" maxLength={128} placeholder="登录时使用的密码" />
            </label>
            <label>
              <span>新密码</span>
              <input type={reveal ? 'text' : 'password'} value={next} onChange={e => setNext(e.target.value)} autoComplete="new-password" maxLength={128} placeholder="至少 10 位，字母 + 数字，不要用账号名" />
            </label>
            <label>
              <span>再输入一次新密码</span>
              <input type={reveal ? 'text' : 'password'} value={confirm} onChange={e => setConfirm(e.target.value)} autoComplete="new-password" maxLength={128} placeholder="确认新密码" />
            </label>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
              <input type="checkbox" checked={reveal} onChange={e => setReveal(e.target.checked)} style={{ width: 14, height: 14 }} />
              <span>显示密码</span>
            </label>

            {error && <div className="docs-admin-error">{error}</div>}
            {message && <div className="docs-admin-message">{message}</div>}

            <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
              <button type="submit" className="docs-admin-btn primary" disabled={busy}>{busy ? '正在保存…' : '保存新密码'}</button>
              <button type="button" className="docs-admin-btn" onClick={() => { setCurrent(''); setNext(''); setConfirm(''); setError(''); setMessage(''); }}>清空</button>
            </div>

            <p style={{ fontSize: 12, opacity: 0.62, lineHeight: 1.7, margin: '6px 0 0' }}>
              忘记密码时找超级管理员在「成员」里重置；你自己改密码不需要经过别人。
            </p>
          </form>
        </section>
      </div>
    </div>
  );
}
