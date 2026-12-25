const REPO = process.env.DOCS_GITHUB_REPO || 'CampusRelay/CampusRelayDocs';
const BRANCH = process.env.DOCS_GITHUB_BRANCH || 'main';
const API = 'https://api.github.com';

export interface DocFile { path: string; content: string; sha: string; }
export interface DocListItem { path: string; title: string; }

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
export async function listDocs(): Promise<DocListItem[]> {
  const data = await github('/repos/' + REPO + '/git/trees/' + BRANCH + '?recursive=1');
  const paths = (data.tree || []).filter((item: any) => item.type === 'blob' && item.path.startsWith('content/docs/') && item.path.endsWith('.mdx')).map((item: any) => item.path).sort();
  return paths.map((path: string) => { const name = path.slice('content/docs/'.length).replace(/\.mdx$/, ''); return { path, title: name === 'index' ? '首页' : name.replaceAll('/', ' / ') }; });
}
export async function getDoc(path: string): Promise<DocFile> {
  const safe = normalizeDocPath(path);
  const data = await github('/repos/' + REPO + '/contents/' + encodePath(safe) + '?ref=' + BRANCH);
  return { path: safe, content: Buffer.from(data.content || '', 'base64').toString('utf8'), sha: data.sha };
}
export async function saveDoc(path: string, content: string, sha?: string) {
  const safe = normalizeDocPath(path);
  const response = await github('/repos/' + REPO + '/contents/' + encodePath(safe), { method: 'PUT', body: JSON.stringify({ message: 'docs: update ' + safe, content: Buffer.from(content, 'utf8').toString('base64'), branch: BRANCH, ...(sha ? { sha } : {}) }) });
  return response.content.sha as string;
}
export async function deleteDoc(path: string, sha: string) {
  const safe = normalizeDocPath(path);
  await github('/repos/' + REPO + '/contents/' + encodePath(safe), { method: 'DELETE', body: JSON.stringify({ message: 'docs: delete ' + safe, sha, branch: BRANCH }) });
}
