import { normalizeDocPath, saveDoc, getDoc } from '@/lib/github-docs';

export interface DocCommit {
  sha: string;
  shortSha: string;
  message: string;
  author: string;
  date: string;
  url: string;
}

const REPO = process.env.DOCS_GITHUB_REPO || 'CampusRelay/CampusRelayDocs';
const BRANCH = process.env.DOCS_GITHUB_BRANCH || 'main';
const API = 'https://api.github.com';

function token(): string {
  const value = process.env.DOCS_GITHUB_TOKEN || '';
  if (!value) throw new Error('未配置 DOCS_GITHUB_TOKEN');
  return value;
}

async function github(url: string, init: RequestInit = {}) {
  return fetch(API + url, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + token(),
      'X-GitHub-Api-Version': '2022-11-28',
      ...(init.headers || {}),
    },
    cache: 'no-store',
  });
}

function encodePath(path: string) {
  return path.split('/').map(encodeURIComponent).join('/');
}

/**
 * 列出一篇文档的提交历史——和 GitHub 上的「File history」是一回事，
 * 因为后台每次保存本来就落成 main 上的一个 commit。
 */
export async function listDocHistory(path: string, limit = 30): Promise<DocCommit[]> {
  const safe = normalizeDocPath(path);
  const response = await github(
    '/repos/' + REPO + '/commits?path=' + encodePath(safe) + '&sha=' + encodeURIComponent(BRANCH) + '&per_page=' + Math.min(Math.max(limit, 1), 100),
  );
  if (response.status === 404 || response.status === 409) return [];
  if (!response.ok) throw new Error('GitHub API ' + response.status + ': ' + (await response.text()).slice(0, 200));
  const data = (await response.json()) as any[];
  return (Array.isArray(data) ? data : []).map((item) => ({
    sha: String(item.sha || ''),
    shortSha: String(item.sha || '').slice(0, 7),
    message: String(item.commit?.message || '').split('\n')[0],
    author: String(item.commit?.author?.name || item.author?.login || ''),
    date: String(item.commit?.committer?.date || item.commit?.author?.date || ''),
    url: String(item.html_url || ''),
  }));
}

/** 取某次提交时这篇文档的内容；该版本里没有这个文件时返回 null（用于「删掉之前的最后一版」）。 */
export async function readDocVersion(path: string, ref: string): Promise<{ content: string; sha: string } | null> {
  const safe = normalizeDocPath(path);
  const response = await github('/repos/' + REPO + '/contents/' + encodePath(safe) + '?ref=' + encodeURIComponent(ref));
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('GitHub API ' + response.status + ': ' + (await response.text()).slice(0, 200));
  const data = await response.json();
  return { content: Buffer.from(String(data.content || ''), 'base64').toString('utf8'), sha: String(data.sha || '') };
}

/**
 * 回滚到某个历史版本：把旧内容写回去，生成一条新的提交（不是改写历史）。
 * 这和 GitHub 上的 revert 行为一致：历史只增不改，谁恢复的、从哪一版恢复的都留在提交信息里。
 */
export async function restoreDocVersion(
  path: string,
  ref: string,
  actor: string,
): Promise<{ sha: string; content: string; restoredFrom: string }> {
  const safe = normalizeDocPath(path);
  const target = await readDocVersion(safe, ref);
  if (!target) throw new Error('这个提交里没有该文档，无法作为恢复来源');

  let currentSha: string | undefined;
  try {
    currentSha = (await getDoc(safe)).sha;
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (!/GitHub API 404/.test(message)) throw error;
  }
  if (target.content.trim() === '' ) throw new Error('目标版本内容为空，已拒绝恢复');

  const sha = await saveDoc(safe, target.content, currentSha, `docs: restore ${safe} to ${ref.slice(0, 7)} by ${actor}`);
  return { sha, content: target.content, restoredFrom: ref.slice(0, 7) };
}
