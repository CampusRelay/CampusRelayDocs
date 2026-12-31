import { readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { openJson, sealJson } from './secret-box';

export type AuditStatus = 'ok' | 'fail';

export interface AuditEntry {
  id: string;
  /** ISO 时间，写入时由服务端生成，避免客户端伪造。 */
  at: string;
  /** 操作者账号；未登录操作（例如登录失败）用 anonymous。 */
  actor: string;
  actorName: string;
  actorRole: string;
  /** 动作标识，前端按此映射中文文案。 */
  action: string;
  /** 操作对象：文档路径、账号名等。 */
  target: string;
  /** 一句话说明，含关键参数（例如「由 a1b2c3d 回滚」）。 */
  detail: string;
  status: AuditStatus;
  meta?: Record<string, string | number | null>;
}

export interface AuditDocument {
  version: 1;
  entries: AuditEntry[];
}

/** 审计日志与账号、审核队列放在同一个 data 目录，方便一起备份和检索。 */
export const AUDIT_STORE_PATH = 'data/audit.json';

/**
 * 审计内容（账号名、操作对象、审核备注）同样是敏感数据：`admin-data` 分支也
 * 在公开仓库里，任何人都能直接读。整份文件与账号、审核队列一样加密，
 * `audit.view` 只是后台 API 的权限，不是仓库读权限。
 */
const SEAL_AAD = 'audit';

/** 只保留最近若干条，仓库里的 JSON 不会无限增长。 */
const MAX_ENTRIES = 500;

const REPO = process.env.DOCS_GITHUB_REPO || 'CampusRelay/CampusRelayDocs';
const BRANCH = process.env.DOCS_GITHUB_BRANCH || 'main';
/**
 * 审计日志单独放在一条数据分支上，不进 main：
 * main 的每次提交都会触发站点构建部署，登录 / 退出这种高频动作不该发版；
 * 同时审计记录也不会混进文档的提交历史。
 */
const DATA_BRANCH = process.env.DOCS_AUDIT_BRANCH || 'admin-data';
const API = 'https://api.github.com';
const USE_FILE_STORE = (process.env.DOCS_ADMIN_STORE || '').toLowerCase() === 'file';
const FILE_PATH = process.env.DOCS_ADMIN_STORE_PATH
  ? process.env.DOCS_ADMIN_STORE_PATH.replace(/[^/]+$/, 'audit.json')
  : AUDIT_STORE_PATH;

export class AuditStoreConflictError extends Error {
  constructor() {
    super('审计日志已被其他会话更新');
  }
}

function githubToken(): string {
  const value = process.env.DOCS_GITHUB_TOKEN || '';
  if (!value) throw new Error('未配置 DOCS_GITHUB_TOKEN');
  return value;
}

async function github(url: string, init: RequestInit = {}) {
  return fetch(API + url, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + githubToken(),
      'X-GitHub-Api-Version': '2022-11-28',
      ...(init.headers || {}),
    },
    cache: 'no-store',
  });
}

function emptyDocument(): AuditDocument {
  return { version: 1, entries: [] };
}

function normalizeDocument(raw: unknown): AuditDocument {
  const data = (raw || {}) as Partial<AuditDocument>;
  const entries = Array.isArray(data.entries) ? data.entries : [];
  return {
    version: 1,
    entries: entries
      .filter((entry): entry is AuditEntry => !!entry && typeof entry === 'object' && typeof (entry as AuditEntry).id === 'string')
      .map((entry): AuditEntry => ({
        id: String(entry.id),
        at: typeof entry.at === 'string' ? entry.at : new Date().toISOString(),
        actor: String(entry.actor || 'anonymous'),
        actorName: String(entry.actorName || entry.actor || 'anonymous'),
        actorRole: String(entry.actorRole || ''),
        action: String(entry.action || 'unknown'),
        target: String(entry.target || ''),
        detail: typeof entry.detail === 'string' ? entry.detail : '',
        status: entry.status === 'fail' ? 'fail' : ('ok' as AuditStatus),
        meta: entry.meta && typeof entry.meta === 'object' ? entry.meta : undefined,
      }))
      .slice(0, MAX_ENTRIES),
  };
}

let dataBranchReady = false;

/** 数据分支不存在时从 main 的 HEAD 建一条，之后所有审计提交都落在这条分支上。 */
async function ensureDataBranch(): Promise<void> {
  if (dataBranchReady) return;
  const existing = await github('/repos/' + REPO + '/git/ref/heads/' + DATA_BRANCH);
  if (existing.ok) {
    dataBranchReady = true;
    return;
  }
  const mainRef = await github('/repos/' + REPO + '/git/ref/heads/' + BRANCH);
  if (!mainRef.ok) throw new Error('GitHub API ' + mainRef.status + ': ' + (await mainRef.text()).slice(0, 200));
  const mainSha = String(((await mainRef.json()) as { object?: { sha?: string } }).object?.sha || '');
  if (!mainSha) throw new Error('无法读取主分支 HEAD');
  const created = await github('/repos/' + REPO + '/git/refs', {
    method: 'POST',
    body: JSON.stringify({ ref: 'refs/heads/' + DATA_BRANCH, sha: mainSha }),
  });
  // 422 = 别人刚好也建好了，按成功处理
  if (!created.ok && created.status !== 422) {
    throw new Error('GitHub API ' + created.status + ': ' + (await created.text()).slice(0, 200));
  }
  dataBranchReady = true;
}

export async function loadAudit(): Promise<{ doc: AuditDocument; sha: string | null }> {
  if (USE_FILE_STORE) {
    try {
      const text = await readFile(FILE_PATH, 'utf8');
      return { doc: normalizeDocument(openJson(text, SEAL_AAD)), sha: null };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return { doc: emptyDocument(), sha: null };
    }
  }
  const response = await github('/repos/' + REPO + '/contents/' + AUDIT_STORE_PATH + '?ref=' + DATA_BRANCH);
  if (response.status === 404) return { doc: emptyDocument(), sha: null };
  if (!response.ok) throw new Error('GitHub API ' + response.status + ': ' + (await response.text()).slice(0, 200));
  const data = await response.json();
  const raw = Buffer.from(String(data.content || ''), 'base64').toString('utf8');
  const doc = normalizeDocument(openJson(raw, SEAL_AAD));
  return { doc, sha: typeof data.sha === 'string' ? data.sha : null };
}

async function saveAudit(doc: AuditDocument, sha: string | null, message: string): Promise<string | null> {
  // 缺密钥时这里会抛错，recordAudit 会吞掉异常（审计是旁路），不会退回明文
  const payload = sealJson(doc, SEAL_AAD);
  if (USE_FILE_STORE) {
    await writeFile(FILE_PATH, payload, 'utf8');
    return null;
  }
  await ensureDataBranch();
  const body = JSON.stringify({
    message,
    content: Buffer.from(payload, 'utf8').toString('base64'),
    branch: DATA_BRANCH,
    ...(sha ? { sha } : {}),
  });
  const response = await github('/repos/' + REPO + '/contents/' + AUDIT_STORE_PATH, { method: 'PUT', body });
  if (response.status === 409 || response.status === 422) throw new AuditStoreConflictError();
  if (!response.ok) throw new Error('GitHub API ' + response.status + ': ' + (await response.text()).slice(0, 200));
  const data = await response.json();
  return typeof data?.content?.sha === 'string' ? data.content.sha : null;
}

export type AuditInput = Omit<AuditEntry, 'id' | 'at'>;

/**
 * 记录一条审计日志。这里刻意不保存来源 IP：仓库是公开的，提交历史会永久保留，
 * 记 IP 等于把管理员与登录尝试者的网络位置公开。
 * 审计是「旁路」：写入失败不能影响业务动作本身，所以这里吞掉异常，最多重试一次。
 */
export async function recordAudit(input: AuditInput): Promise<void> {
  const entry: AuditEntry = {
    id: randomUUID().replace(/-/g, '').slice(0, 16),
    at: new Date().toISOString(),
    actor: input.actor || 'anonymous',
    actorName: input.actorName || input.actor || 'anonymous',
    actorRole: input.actorRole || '',
    action: input.action,
    target: input.target || '',
    detail: input.detail || '',
    status: input.status === 'fail' ? 'fail' : 'ok',
    meta: input.meta,
  };

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { doc, sha } = await loadAudit();
      doc.entries.unshift(entry);
      doc.entries = doc.entries.slice(0, MAX_ENTRIES);
      await saveAudit(doc, sha, `docs(audit): ${entry.action} ${entry.target || entry.actor}`.trim());
      return;
    } catch (error) {
      if (attempt === 0 && error instanceof AuditStoreConflictError) continue;
      return;
    }
  }
}

/** 供接口返回：按时间倒序，支持按动作与操作者过滤。 */
export function filterAudit(
  doc: AuditDocument,
  options: { action?: string; actor?: string; target?: string; limit?: number } = {},
): AuditEntry[] {
  const limit = Math.min(Math.max(options.limit || 100, 1), MAX_ENTRIES);
  return doc.entries
    .filter((entry) => (options.action ? entry.action === options.action : true))
    .filter((entry) => (options.actor ? entry.actor === options.actor : true))
    .filter((entry) => (options.target ? entry.target === options.target : true))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, limit);
}
