const REPO = process.env.DOCS_GITHUB_REPO || 'CampusRelay/CampusRelayDocs';
const BRANCH = process.env.DOCS_GITHUB_BRANCH || 'main';
const API = 'https://api.github.com';

export interface DocFile { path: string; content: string; sha: string; }
export interface DocListItem { path: string; title: string; folder: string; }
export interface DocFolder { path: string; title: string; }

function token(): string {
  const value = process.env.DOCS_GITHUB_TOKEN || '';
  if (!value) throw new Error('未配置 DOCS_GITHUB_TOKEN');
  return value;
}
async function github(url: string, init: RequestInit = {}) {
  const response = await fetch(API + url, { ...init, headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token(), 'X-GitHub-Api-Version': '2022-11-28', ...(init.headers || {}) }, cache: 'no-store' });
  if (!response.ok) throw new Error('GitHub API ' + response.status + ': ' + (await response.text()).slice(0, 300));
  return response.json();
}
function encodePath(path: string) { return path.split('/').map(encodeURIComponent).join('/'); }
export function normalizeDocPath(value: string): string {
  const path = value.trim().replace(/^\/+/, '');
  if (!path.startsWith('content/docs/') || !path.endsWith('.mdx') || path.includes('..') || path.includes('\\')) throw new Error('文档路径必须是 content/docs/ 下以 .mdx 结尾的路径');
  return path;
}
export async function listDocs(): Promise<{ pages: DocListItem[]; folders: DocFolder[] }> {
  const data = await github('/repos/' + REPO + '/git/trees/' + BRANCH + '?recursive=1');
  const docs = (data.tree || []).filter((item: any) => item.type === 'blob' && item.path.startsWith('content/docs/') && item.path.endsWith('.mdx')).map((item: any) => item.path).sort();
  const metas = (data.tree || []).filter((item: any) => item.type === 'blob' && item.path.startsWith('content/docs/') && item.path.endsWith('/meta.json')).map((item: any) => item.path);
  async function readText(file: string) {
    const data = await github('/repos/' + REPO + '/contents/' + encodePath(file) + '?ref=' + BRANCH);
    return Buffer.from(String(data.content || ''), 'base64').toString('utf8');
  }
  const pages = await Promise.all(docs.map(async (file: string) => {
    let title = ''; try { const text = await readText(file); const fm = text.match(/^---\s*\n([\s\S]*?)\n---/); const match = fm?.[1].match(/^title:\s*(.+)$/m); title = match?.[1].trim().replace(/^['"]|['"]$/g, '') || ''; } catch {}
    const rel = file.slice('content/docs/'.length); const parts = rel.split('/');
    return { path: file, title: title || parts[parts.length - 1].replace(/\.mdx$/, '').replaceAll('-', ' '), folder: parts.slice(0, -1).join('/') };
  }));
  const folders = (await Promise.all(metas.map(async (file: string) => {
    const folder = file.slice('content/docs/'.length, -'/meta.json'.length); try { const data = JSON.parse(await readText(file)); return { path: folder, title: typeof data.title === 'string' ? data.title : folder }; } catch { return { path: folder, title: folder }; }
  }))).filter((f, i, arr) => f.path && arr.findIndex(x => x.path === f.path) === i);
  return { pages, folders };
}

export async function getDoc(path: string): Promise<DocFile> {
  const safe = normalizeDocPath(path);
  const data = await github('/repos/' + REPO + '/contents/' + encodePath(safe) + '?ref=' + BRANCH);
  return { path: safe, content: Buffer.from(data.content || '', 'base64').toString('utf8'), sha: data.sha };
}
export async function saveDoc(path: string, content: string, sha?: string, message?: string) {
  const safe = normalizeDocPath(path);
  const response = await github('/repos/' + REPO + '/contents/' + encodePath(safe), { method: 'PUT', body: JSON.stringify({ message: message || 'docs: update ' + safe, content: Buffer.from(content, 'utf8').toString('base64'), branch: BRANCH, ...(sha ? { sha } : {}) }) });
  return response.content.sha as string;
}
export async function deleteDoc(path: string, sha: string) {
  const safe = normalizeDocPath(path);
  await github('/repos/' + REPO + '/contents/' + encodePath(safe), { method: 'DELETE', body: JSON.stringify({ message: 'docs: delete ' + safe, sha, branch: BRANCH }) });
}

/* ---------------------- 原子提交：一次提交写多个文件 ---------------------- */

export interface CommitChange { path: string; /** null 表示删除该文件 */ content: string | null; }

export class DocCommitConflictError extends Error {
  constructor() {
    super('文档分支刚被其他人更新，请刷新后重试');
  }
}

/** 当前文档分支（默认 main）的 HEAD sha，用作并发校验的前置条件。 */
export async function getBranchHeadSha(): Promise<string> {
  const ref = await github('/repos/' + REPO + '/git/ref/heads/' + BRANCH);
  return String(ref.object.sha);
}

/**
 * 用 Git Data API 把多个文件放进同一个提交：要么全部生效，要么全部不生效。
 * 审核通过时「写入文档」和「更新审核状态」就靠它保证一致。
 *
 * 父提交必须由调用方传入 `expectedHeadSha`——也就是「读取文档与审核队列时的那个 HEAD」。
 * 这里不再自己重新读 HEAD，否则校验用的是旧 sha、建树用的是新 HEAD，
 * 中间别人的提交会被静默覆盖。以 expectedHeadSha 为父提交 + force=false：
 * 只要期间有人推了新提交，GitHub 就会拒绝这次更新并抛 DocCommitConflictError。
 */
export async function commitFiles(
  changes: CommitChange[],
  message: string,
  options: { expectedHeadSha: string },
): Promise<{ commitSha: string; blobs: Record<string, string | null> }> {
  if (!changes.length) throw new Error('没有需要提交的改动');
  const expectedHeadSha = options?.expectedHeadSha;
  if (!expectedHeadSha) throw new Error('commitFiles 需要 expectedHeadSha：请用读取基线时的分支 HEAD');

  const headSha = await getBranchHeadSha();
  if (headSha !== expectedHeadSha) throw new DocCommitConflictError();
  const headCommit = await github('/repos/' + REPO + '/git/commits/' + headSha);
  const baseTree: string = headCommit.tree.sha;

  const blobs: Record<string, string | null> = {};
  const entries: Array<Record<string, unknown>> = [];
  for (const change of changes) {
    const path = change.path.replace(/^\/+/, '');
    if (change.content === null) {
      blobs[path] = null;
      entries.push({ path, mode: '100644', type: 'blob', sha: null });
      continue;
    }
    const blob = await github('/repos/' + REPO + '/git/blobs', {
      method: 'POST',
      body: JSON.stringify({ content: Buffer.from(change.content, 'utf8').toString('base64'), encoding: 'base64' }),
    });
    blobs[path] = blob.sha;
    entries.push({ path, mode: '100644', type: 'blob', sha: blob.sha });
  }

  const tree = await github('/repos/' + REPO + '/git/trees', {
    method: 'POST',
    body: JSON.stringify({ base_tree: baseTree, tree: entries }),
  });
  const commit = await github('/repos/' + REPO + '/git/commits', {
    method: 'POST',
    body: JSON.stringify({ message, tree: tree.sha, parents: [headSha] }),
  });

  const response = await fetch(API + '/repos/' + REPO + '/git/refs/heads/' + BRANCH, {
    method: 'PATCH',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + token(),
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ sha: commit.sha, force: false }),
    cache: 'no-store',
  });
  if (response.status === 409 || response.status === 422) throw new DocCommitConflictError();
  if (!response.ok) throw new Error('GitHub API ' + response.status + ': ' + (await response.text()).slice(0, 300));

  return { commitSha: commit.sha, blobs };
}
