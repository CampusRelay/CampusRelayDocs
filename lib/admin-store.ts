import { readFile, writeFile } from 'node:fs/promises';
import { ALL_PERMISSIONS, normalizePermissions, type AdminRole } from '@/lib/admin-permissions';
import { openJson, sealJson } from '@/lib/secret-box';

export interface AdminAccount {
  username: string;
  displayName: string;
  role: AdminRole;
  permissions: string[];
  passwordHash: string;
  status: 'active' | 'disabled';
  /** 每次改密码 +1，用于一键踢掉旧会话。 */
  sessionVersion: number;
  /** 绑定的 CampusRelay 主站账号（OAuth `sub`）；只有绑过的账号才能走主站登录。 */
  ssoSubject?: string;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
}

export interface AdminDocument {
  version: 1;
  admins: AdminAccount[];
}

export const ADMIN_STORE_PATH = 'data/admins.json';
const CACHE_TTL_MS = 15_000;

const REPO = process.env.DOCS_GITHUB_REPO || 'CampusRelay/CampusRelayDocs';
const BRANCH = process.env.DOCS_GITHUB_BRANCH || 'main';
const API = 'https://api.github.com';
const USE_FILE_STORE = (process.env.DOCS_ADMIN_STORE || '').toLowerCase() === 'file';
const FILE_PATH = process.env.DOCS_ADMIN_STORE_PATH || ADMIN_STORE_PATH;

export class AdminStoreConflictError extends Error {
  constructor() {
    super('管理员配置已被其他会话更新，请刷新后重试');
  }
}

let cache: { doc: AdminDocument; sha: string | null; at: number } | null = null;

function githubToken(): string {
  const value = process.env.DOCS_GITHUB_TOKEN || '';
  if (!value) throw new Error('未配置 DOCS_GITHUB_TOKEN');
  return value;
}

async function github(url: string, init: RequestInit = {}) {
  const response = await fetch(API + url, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + githubToken(),
      'X-GitHub-Api-Version': '2022-11-28',
      ...(init.headers || {}),
    },
    cache: 'no-store',
  });
  return response;
}

function emptyDocument(): AdminDocument {
  return { version: 1, admins: [] };
}

function normalizeDocument(raw: unknown): AdminDocument {
  const data = (raw || {}) as Partial<AdminDocument>;
  const admins = Array.isArray(data.admins) ? data.admins : [];
  return {
    version: 1,
    admins: admins
      .filter((item): item is AdminAccount => !!item && typeof item === 'object' && typeof (item as AdminAccount).username === 'string')
      .map((item) => ({
        username: String(item.username).toLowerCase(),
        displayName: typeof item.displayName === 'string' ? item.displayName : item.username,
        role: item.role === 'super' ? 'super' : item.role === 'member' ? 'member' : 'admin',
        permissions: Array.isArray(item.permissions)
          ? normalizePermissions(item.permissions, item.role === 'super' ? 'super' : item.role === 'member' ? 'member' : 'admin')
          : [],
        passwordHash: String(item.passwordHash || ''),
        status: item.status === 'disabled' ? 'disabled' : 'active',
        sessionVersion: Number.isFinite(item.sessionVersion) ? Number(item.sessionVersion) : 1,
        ...(typeof item.ssoSubject === 'string' && item.ssoSubject ? { ssoSubject: item.ssoSubject } : {}),
        createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
        createdBy: typeof item.createdBy === 'string' ? item.createdBy : 'system',
        updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : new Date().toISOString(),
      })),
  };
}

export async function loadAdmins(force = false): Promise<{ doc: AdminDocument; sha: string | null }> {
  if (!force && cache && Date.now() - cache.at < CACHE_TTL_MS) {
    return { doc: cache.doc, sha: cache.sha };
  }
  if (USE_FILE_STORE) {
    try {
      const text = await readFile(FILE_PATH, 'utf8');
      const doc = normalizeDocument(openJson(text, ADMIN_STORE_PATH));
      cache = { doc, sha: null, at: Date.now() };
      return { doc, sha: null };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const doc = emptyDocument();
      cache = { doc, sha: null, at: Date.now() };
      return { doc, sha: null };
    }
  }
  const response = await github('/repos/' + REPO + '/contents/' + ADMIN_STORE_PATH + '?ref=' + BRANCH);
  if (response.status === 404) {
    const doc = emptyDocument();
    cache = { doc, sha: null, at: Date.now() };
    return { doc, sha: null };
  }
  if (!response.ok) throw new Error('GitHub API ' + response.status + ': ' + (await response.text()).slice(0, 200));
  const data = await response.json();
  const doc = normalizeDocument(openJson(Buffer.from(String(data.content || ''), 'base64').toString('utf8'), ADMIN_STORE_PATH));
  cache = { doc, sha: typeof data.sha === 'string' ? data.sha : null, at: Date.now() };
  return { doc, sha: cache.sha };
}

/** 写入管理员配置；GitHub 模式用 sha 乐观锁，冲突时抛 AdminStoreConflictError。 */
export async function saveAdmins(doc: AdminDocument, sha: string | null, message: string): Promise<string | null> {
  // 公开仓库只放密文，避免密码哈希出现在提交历史里
  const payload = sealJson(doc, ADMIN_STORE_PATH);
  if (USE_FILE_STORE) {
    await writeFile(FILE_PATH, payload, 'utf8');
    cache = { doc, sha: null, at: Date.now() };
    return null;
  }
  const body = JSON.stringify({
    message,
    content: Buffer.from(payload, 'utf8').toString('base64'),
    branch: BRANCH,
    ...(sha ? { sha } : {}),
  });
  const response = await github('/repos/' + REPO + '/contents/' + ADMIN_STORE_PATH, { method: 'PUT', body });
  if (response.status === 409 || response.status === 422) {
    cache = null;
    throw new AdminStoreConflictError();
  }
  if (!response.ok) {
    cache = null;
    throw new Error('GitHub API ' + response.status + ': ' + (await response.text()).slice(0, 200));
  }
  const data = await response.json();
  const nextSha = typeof data?.content?.sha === 'string' ? data.content.sha : null;
  cache = { doc, sha: nextSha, at: Date.now() };
  return nextSha;
}

export function invalidateAdminCache(): void {
  cache = null;
}

export function findAdmin(doc: AdminDocument, username: string): AdminAccount | undefined {
  const key = username.trim().toLowerCase();
  return doc.admins.find((item) => item.username === key);
}

export function publicAdmin(account: AdminAccount) {
  return {
    username: account.username,
    displayName: account.displayName,
    role: account.role,
    permissions: account.role === 'super' ? [...ALL_PERMISSIONS] : account.permissions,
    status: account.status,
    createdAt: account.createdAt,
    createdBy: account.createdBy,
    updatedAt: account.updatedAt,
    /** 是否已绑定 CampusRelay 主站账号（不返回 sub 本身）。 */
    sso: !!account.ssoSubject,
  };
}
