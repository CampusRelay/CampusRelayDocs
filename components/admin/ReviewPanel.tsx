'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';

type ReviewRow = {
  id: string; path: string; title: string; action: 'update' | 'create' | 'delete';
  status: 'pending' | 'approved' | 'rejected' | 'withdrawn';
  author: string; authorName: string; createdAt: string;
  reviewedBy?: string; reviewedName?: string; reviewedAt?: string; note?: string; size: number;
};
type ReviewDetail = ReviewRow & { content: string; baseSha: string | null };

const ACTION_LABEL: Record<ReviewRow['action'], string> = { update: '修改', create: '新建', delete: '删除' };
const STATUS_LABEL: Record<ReviewRow['status'], string> = { pending: '待审核', approved: '已通过', rejected: '已驳回', withdrawn: '已撤回' };

function formatTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (input: number) => String(input).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 简易逐行 diff：裁掉公共首尾，只展示中间的改动块，够审核看变化。 */
function diffLines(original: string, next: string) {
  const left = original.split(String.fromCharCode(10));
  const right = next.split(String.fromCharCode(10));
  let head = 0;
  while (head < left.length && head < right.length && left[head] === right[head]) head++;
  let tail = 0;
  while (tail < left.length - head && tail < right.length - head && left[left.length - 1 - tail] === right[right.length - 1 - tail]) tail++;
  return {
    before: left.slice(Math.max(0, head - 3), head),
    removed: left.slice(head, left.length - tail),
    added: right.slice(head, right.length - tail),
    after: right.slice(right.length - tail, right.length - tail + 3),
  };
}

export default function ReviewPanel({ username, canReview, canApprove, onClose }: { username: string; canReview: boolean; canApprove: boolean; onClose: () => void }) {
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [tab, setTab] = useState<'pending' | 'mine' | 'done'>(canReview ? 'pending' : 'mine');
  const [detail, setDetail] = useState<{ item: ReviewDetail; original: string } | null>(null);
  const [note, setNote] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const response = await fetch('/api/admin/reviews');
    if (response.ok) {
      const data = await response.json();
      setRows(data.reviews || []);
    } else {
      setMessage((await response.json()).error || '读取审核队列失败');
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const pendingRows = useMemo(() => rows.filter((row) => row.status === 'pending'), [rows]);
  const myRows = useMemo(() => rows.filter((row) => row.author === username), [rows, username]);
  const doneRows = useMemo(() => rows.filter((row) => row.status !== 'pending'), [rows]);

  const visible = tab === 'pending' ? pendingRows : tab === 'mine' ? myRows : doneRows;
  const pendingCount = pendingRows.length;

  async function openDetail(id: string) {
    setBusy(true); setMessage('');
    try {
      const response = await fetch('/api/admin/reviews?id=' + encodeURIComponent(id));
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '读取失败');
      setDetail({ item: data.review, original: data.original || '' });
      setNote(data.review.note || '');
    } catch (error) { setMessage(error instanceof Error ? error.message : '读取失败'); } finally { setBusy(false); }
  }

  async function decide(decision: 'approved' | 'rejected') {
    if (!detail) return;
    setBusy(true); setMessage('');
    try {
      const response = await fetch('/api/admin/reviews', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: detail.item.id, decision, note }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '处理失败');
      setMessage(decision === 'approved' ? '已通过并发布到 GitHub，稍后自动构建上线。' : '已驳回，作者可以在「我的提交」看到审核意见。');
      setDetail(null); setNote(''); await load();
    } catch (error) { setMessage(error instanceof Error ? error.message : '处理失败'); } finally { setBusy(false); }
  }

  async function withdraw(row: ReviewRow) {
    if (!confirm('撤回这次提交？')) return;
    setBusy(true); setMessage('');
    try {
      const response = await fetch('/api/admin/reviews?id=' + encodeURIComponent(row.id), { method: 'DELETE' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '撤回失败');
      if (detail?.item.id === row.id) setDetail(null);
      await load();
    } catch (error) { setMessage(error instanceof Error ? error.message : '撤回失败'); } finally { setBusy(false); }
  }

  const diff = detail && detail.item.action !== 'delete' ? diffLines(detail.original, detail.item.content) : null;

  return (
    <div className="docs-admin-accounts">
      <div className="docs-admin-accounts-head">
        <div>
          <h2>改动审核</h2>
          <p>普通成员提交的改动先进队列，管理员通过后才写入 GitHub{pendingCount ? ` · 当前 ${pendingCount} 条待审核` : ''}</p>
        </div>
        <button className="docs-admin-btn" onClick={onClose}>← 返回文档编辑</button>
      </div>

      <div className="docs-admin-accounts-grid" style={detail ? { gridTemplateColumns: 'minmax(0,1.1fr) minmax(0,1fr)' } : { gridTemplateColumns: 'minmax(0,1fr)' }}>
        <section className="docs-admin-accounts-list">
          <div className="docs-admin-review-tabs">
            {canReview && <button className={tab === 'pending' ? 'on' : ''} onClick={() => setTab('pending')}>待审核{canReview ? ` (${pendingCount})` : ''}</button>}
            <button className={tab === 'mine' ? 'on' : ''} onClick={() => setTab('mine')}>我的提交{myRows.length ? ` (${myRows.length})` : ''}</button>
            {canReview && <button className={tab === 'done' ? 'on' : ''} onClick={() => setTab('done')}>已处理</button>}
          </div>

          {visible.map((row) => (
            <div key={row.id} className="docs-admin-account">
              <div className="docs-admin-account-top">
                <div>
                  <strong>{row.title}</strong>
                  <span className="docs-admin-account-name">{row.path}</span>
                  <span className="docs-admin-tag">{ACTION_LABEL[row.action]}</span>
                  <span className={'docs-admin-tag ' + (row.status === 'pending' ? 'self' : row.status === 'approved' ? 'super' : 'off')}>{STATUS_LABEL[row.status]}</span>
                </div>
                <div className="docs-admin-account-actions">
                  <button className="docs-admin-btn" disabled={busy} onClick={() => openDetail(row.id)}>查看</button>
                  {row.status === 'pending' && row.author === username && (
                    <button className="docs-admin-btn danger" disabled={busy} onClick={() => withdraw(row)}>撤回</button>
                  )}
                </div>
              </div>
              <div className="docs-admin-account-perms">
                <span className="docs-admin-perm">{row.authorName}@{row.author}</span>
                <span className="docs-admin-perm">{formatTime(row.createdAt)}</span>
                <span className="docs-admin-perm">{row.size} 字符</span>
                {row.reviewedName && <span className="docs-admin-perm">审核人 {row.reviewedName}</span>}
                {row.note && <span className="docs-admin-perm">意见：{row.note}</span>}
              </div>
            </div>
          ))}

          {visible.length === 0 && (
            <p className="docs-admin-hint">
              {tab === 'pending' ? '没有待审核的改动。' : tab === 'mine' ? '你还没有提交过改动。' : '还没有处理记录。'}
            </p>
          )}
        </section>

        {detail && (
          <section className="docs-admin-accounts-create">
            <h3>{detail.item.title} · {ACTION_LABEL[detail.item.action]}</h3>
            <p className="docs-admin-hint">{detail.item.path} · 提交人 {detail.item.authorName} · {formatTime(detail.item.createdAt)}</p>
            {detail.item.action === 'delete' ? (
              <p className="docs-admin-hint">这是一次删除申请，通过后该文档会从仓库移除。</p>
            ) : (
              <div className="docs-admin-diff">
                <p className="docs-admin-hint" style={{ margin: '0 0 8px' }}>改掉 {diff?.removed.length ?? 0} 行、新增 {diff?.added.length ?? 0} 行（未变化的上下文已省略）</p>
                {diff?.before.map((line, index) => <div key={'b' + index} className="docs-admin-diff-line"><span className="zero"> </span>{line || ' '}</div>)}
                {diff?.removed.map((line, index) => <div key={'r' + index} className="docs-admin-diff-line"><span className="minus">−</span>{line || ' '}</div>)}
                {diff?.added.map((line, index) => <div key={'a' + index} className="docs-admin-diff-line"><span className="plus">＋</span>{line || ' '}</div>)}
                {diff?.after.map((line, index) => <div key={'f' + index} className="docs-admin-diff-line"><span className="zero"> </span>{line || ' '}</div>)}
              </div>
            )}

            {detail.item.status === 'pending' && canApprove && detail.item.author !== username && (
              <>
                <input className="docs-admin-inline-input" type="text" placeholder="审核意见（驳回时建议写清原因，选填）" value={note} onChange={(event) => setNote(event.target.value)} />
                <div className="docs-admin-account-actions">
                  <button className="docs-admin-btn primary" disabled={busy} onClick={() => decide('approved')}>{busy ? '处理中…' : '通过并发布'}</button>
                  <button className="docs-admin-btn danger" disabled={busy} onClick={() => decide('rejected')}>驳回</button>
                </div>
              </>
            )}
            {detail.item.status !== 'pending' && (
              <p className="docs-admin-hint">
                {STATUS_LABEL[detail.item.status]} {detail.item.reviewedName ? '· ' + detail.item.reviewedName : ''} {detail.item.reviewedAt ? ' · ' + formatTime(detail.item.reviewedAt) : ''} {detail.item.note ? ' · 意见：' + detail.item.note : ''}
              </p>
            )}
            {detail.item.status === 'pending' && canApprove && detail.item.author === username && (
              <p className="docs-admin-hint">这是你自己提交的改动，需要其他管理员审核。</p>
            )}
            <div className="docs-admin-account-actions" style={{ marginTop: 12 }}>
              <button className="docs-admin-btn" onClick={() => { setDetail(null); setNote(''); }}>收起</button>
            </div>
          </section>
        )}
      </div>

      {message && <p className="docs-admin-message" style={{ width: 'min(1180px, calc(100% - 48px))', margin: '12px auto 0' }}>{message}</p>}
    </div>
  );
}
