'use client';
import { useCallback, useEffect, useState } from 'react';

type Commit = { sha: string; shortSha: string; message: string; author: string; date: string; url: string };

/** 和历史版本做逐行对比：裁掉公共首尾，只展示改动块，和审核面板保持一致的口径。 */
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

function formatTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (input: number) => String(input).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function HistoryPanel({ path, currentContent, canRollback, onRestored, onClose }: {
  path: string;
  currentContent: string;
  canRollback: boolean;
  onRestored: (content: string, sha: string) => void;
  onClose: () => void;
}) {
  const [commits, setCommits] = useState<Commit[]>([]);
  const [missing, setMissing] = useState(false);
  const [selected, setSelected] = useState<Commit | null>(null);
  const [snapshot, setSnapshot] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true); setMessage('');
    try {
      const response = await fetch('/api/admin/history?path=' + encodeURIComponent(path));
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '读取历史失败');
      setCommits(data.commits || []);
      setMissing(!data.current);
    } catch (error) { setMessage(error instanceof Error ? error.message : '读取历史失败'); } finally { setBusy(false); }
  }, [path]);
  useEffect(() => { void load(); }, [load]);

  async function openCommit(commit: Commit) {
    setBusy(true); setMessage(''); setSnapshot('');
    try {
      const response = await fetch('/api/admin/history?path=' + encodeURIComponent(path) + '&ref=' + encodeURIComponent(commit.sha));
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '读取该版本失败');
      setSelected(commit);
      setSnapshot(data.content || '');
    } catch (error) { setMessage(error instanceof Error ? error.message : '读取该版本失败'); } finally { setBusy(false); }
  }

  async function restore() {
    if (!selected) return;
    if (!confirm(`把「${path.split('/').pop()}」恢复到 ${selected.shortSha}（${formatTime(selected.date)} 的版本）？\n\n会生成一条新的提交，历史不会丢失。`)) return;
    setBusy(true); setMessage('');
    try {
      const response = await fetch('/api/admin/history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path, ref: selected.sha }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '回滚失败');
      onRestored(data.content || '', data.sha);
      setMessage(`已恢复到 ${data.restoredFrom}，并生成新提交 ${String(data.sha).slice(0, 7)}，稍后自动构建上线。`);
      setSelected(null); setSnapshot('');
      await load();
    } catch (error) { setMessage(error instanceof Error ? error.message : '回滚失败'); } finally { setBusy(false); }
  }

  const differs = selected ? snapshot !== currentContent : false;
  const diff = selected && differs ? diffLines(currentContent, snapshot) : null;

  return (
    <div className="docs-admin-accounts">
      <div className="docs-admin-accounts-head">
        <div>
          <h2>版本历史</h2>
          <p>
            {path} · 每次保存都是一个 Git 提交，点击某条可以看和当前内容的差异，恢复会生成新提交而不是改写历史
          </p>
        </div>
        <div className="docs-admin-account-actions" style={{ marginTop: 0 }}>
          <button className="docs-admin-btn" onClick={onClose}>← 收起到编辑器</button>
          <button className="docs-admin-btn" disabled={busy} onClick={() => void load()}>{busy ? '读取中…' : '刷新'}</button>
        </div>
      </div>

      <div className="docs-admin-accounts-grid" style={selected ? { gridTemplateColumns: 'minmax(0,.9fr) minmax(0,1.1fr)' } : { gridTemplateColumns: 'minmax(0,1fr)' }}>
        <section className="docs-admin-accounts-list">
          {missing && <p className="docs-admin-hint">这篇文档当前不在仓库里（可能刚被删除），仍然可以恢复到下面任意一个历史版本。</p>}
          {commits.map((commit) => (
            <div key={commit.sha} className="docs-admin-account">
              <div className="docs-admin-account-top">
                <div>
                  <strong>{commit.message || '（无提交信息）'}</strong>
                  <span className="docs-admin-account-name">{commit.shortSha}</span>
                </div>
                <div className="docs-admin-account-actions">
                  <button className="docs-admin-btn" disabled={busy} onClick={() => void openCommit(commit)}>查看差异</button>
                </div>
              </div>
              <div className="docs-admin-account-perms">
                <span className="docs-admin-perm">{commit.author || '未知作者'}</span>
                <span className="docs-admin-perm">{formatTime(commit.date)}</span>
                {commit.url && <a className="docs-admin-perm" href={commit.url} target="_blank" rel="noreferrer">在 GitHub 查看 ↗</a>}
              </div>
            </div>
          ))}
          {!commits.length && !busy && !message && <p className="docs-admin-hint">还没有提交历史。</p>}
          {!canRollback && <p className="docs-admin-hint">你没有「回滚版本」权限，只能查看历史。</p>}
        </section>

        {selected && (
          <section className="docs-admin-accounts-create">
            <h3>{selected.shortSha} · {formatTime(selected.date)}</h3>
            <p className="docs-admin-hint">{selected.message || '（无提交信息）'} · {selected.author}</p>
            {!differs ? (
              <p className="docs-admin-hint">这一版的内容和当前内容完全一致，不需要恢复。</p>
            ) : (
              <>
                <p className="docs-admin-hint" style={{ margin: '0 0 8px' }}>
                  从当前内容恢复到这一版：将去掉 {diff?.removed.length ?? 0} 行、写回 {diff?.added.length ?? 0} 行（未变化的上下文已省略）
                </p>
                <div className="docs-admin-diff">
                  {diff?.before.map((line, index) => <div key={'b' + index} className="docs-admin-diff-line"><span className="zero"> </span>{line || ' '}</div>)}
                  {diff?.removed.map((line, index) => <div key={'r' + index} className="docs-admin-diff-line"><span className="minus">−</span>{line || ' '}</div>)}
                  {diff?.added.map((line, index) => <div key={'a' + index} className="docs-admin-diff-line"><span className="plus">＋</span>{line || ' '}</div>)}
                  {diff?.after.map((line, index) => <div key={'f' + index} className="docs-admin-diff-line"><span className="zero"> </span>{line || ' '}</div>)}
                </div>
                {canRollback && (
                  <div className="docs-admin-account-actions">
                    <button className="docs-admin-btn primary" disabled={busy} onClick={() => void restore()}>{busy ? '处理中…' : '恢复到这一版'}</button>
                  </div>
                )}
              </>
            )}
            <div className="docs-admin-account-actions" style={{ marginTop: 12 }}>
              <button className="docs-admin-btn" onClick={() => { setSelected(null); setSnapshot(''); }}>收起</button>
            </div>
          </section>
        )}
      </div>

      {message && <p className="docs-admin-message" style={{ width: 'min(1180px, calc(100% - 48px))', margin: '12px auto 0' }}>{message}</p>}
    </div>
  );
}
