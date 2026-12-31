import { readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { openJson, sealJson } from './secret-box';

export type ReviewAction = 'update' | 'create' | 'delete';
export type ReviewStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';

export interface ReviewItem {
  id: string;
  path: string;
  title: string;
  action: ReviewAction;
  content: string;
  /** 提交时文档在 GitHub 上的 blob sha，审核通过时用于判断「期间是否被别人改过」。 */
  baseSha: string | null;
  author: string;
  authorName: string;
  createdAt: string;
  status: ReviewStatus;
  reviewedBy?: string;
  reviewedName?: string;
  reviewedAt?: string;
  note?: string;
  /** 审核通过后写入 GitHub 得到的 sha。 */
  resultSha?: string | null;
}

export interface ReviewDocument {
  version: 1;
  items: ReviewItem[];
}

/** 待审核记录与管理员账号放在同一个仓库目录下，方便一起审计。 */
export const REVIEW_STORE_PATH = 'data/reviews.json';

/**
 * 待审核草稿里带着未发布的文档正文、作者与审核意见，公开仓库里同样只存密文。
 * 历史明文照旧可读，下一次写入自动转成密文。
 */
const SEAL_AAD = 'reviews';

const REPO = process.env.DOCS_GITHUB_REPO || 'CampusRelay/CampusRelayDocs';
const BRANCH = process.env.DOCS_GITHUB_BRANCH || 'main';
const API = 'https://api.github.com';
const USE_FILE_STORE = (process.env.DOCS_ADMIN_STORE || '').toLowerCase() === 'file';
const FILE_PATH = process.env.DOCS_ADMIN_STORE_PATH
  ? process.env.DOCS_ADMIN_STORE_PATH.replace(/[^/]+$/, 'reviews.json')
  : REVIEW_STORE_PATH;

export class ReviewStoreConflictError extends Error {
  constructor() {
    super('审核队列已被其他会话更新，请刷新后重试');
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

function emptyDocument(): ReviewDocument {
  return { version: 1, items: [] };
}

function normalizeDocument(raw: unknown): ReviewDocument {
  const data = (raw || {}) as Partial<ReviewDocument>;
  const items = Array.isArray(data.items) ? data.items : [];
  const statuses: ReviewStatus[] = ['pending', 'approved', 'rejected', 'withdrawn'];
  return {
    version: 1,
    items: items
      .filter((item): item is ReviewItem => !!item && typeof item === 'object' && typeof (item as ReviewItem).id === 'string')
      .map((item) => ({
        id: String(item.id),
        path: String(item.path || ''),
        title: String(item.title || item.path || ''),
        action: item.action === 'create' || item.action === 'delete' ? item.action : 'update',
        content: typeof item.content === 'string' ? item.content : '',
        baseSha: typeof item.baseSha === 'string' ? item.baseSha : null,
        author: String(item.author || ''),
        authorName: String(item.authorName || item.author || ''),
        createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
        status: statuses.includes(item.status as ReviewStatus) ? (item.status as ReviewStatus) : 'pending',
        reviewedBy: typeof item.reviewedBy === 'string' ? item.reviewedBy : undefined,
        reviewedName: typeof item.reviewedName === 'string' ? item.reviewedName : undefined,
        reviewedAt: typeof item.reviewedAt === 'string' ? item.reviewedAt : undefined,
        note: typeof item.note === 'string' ? item.note : undefined,
        resultSha: typeof item.resultSha === 'string' ? item.resultSha : null,
      })),
  };
}

export async function loadReviews(): Promise<{ doc: ReviewDocument; sha: string | null }> {
  if (USE_FILE_STORE) {
    try {
      const text = await readFile(FILE_PATH, 'utf8');
      return { doc: normalizeDocument(openJson(text, SEAL_AAD)), sha: null };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return { doc: emptyDocument(), sha: null };
    }
  }
  const response = await github('/repos/' + REPO + '/contents/' + REVIEW_STORE_PATH + '?ref=' + BRANCH);
  if (response.status === 404) return { doc: emptyDocument(), sha: null };
  if (!response.ok) throw new Error('GitHub API ' + response.status + ': ' + (await response.text()).slice(0, 200));
  const data = await response.json();
  const raw = Buffer.from(String(data.content || ''), 'base64').toString('utf8');
  const doc = normalizeDocument(openJson(raw, SEAL_AAD));
  return { doc, sha: typeof data.sha === 'string' ? data.sha : null };
}

export function serializeReviews(doc: ReviewDocument): string {
  // 整份审核队列用 AES-256-GCM 封装；缺少密钥时直接抛错，不退回明文
  return sealJson(doc, SEAL_AAD);
}

/** 本地调试（DOCS_ADMIN_STORE=file）时审核队列写本地文件，其余情况走仓库提交。 */
export function reviewsStoreIsFile(): boolean {
  return USE_FILE_STORE;
}

export async function saveReviews(doc: ReviewDocument, sha: string | null, message: string): Promise<string | null> {
  const payload = serializeReviews(doc);
  if (USE_FILE_STORE) {
    await writeFile(FILE_PATH, payload, 'utf8');
    return null;
  }
  const body = JSON.stringify({
    message,
    content: Buffer.from(payload, 'utf8').toString('base64'),
    branch: BRANCH,
    ...(sha ? { sha } : {}),
  });
  const response = await github('/repos/' + REPO + '/contents/' + REVIEW_STORE_PATH, { method: 'PUT', body });
  if (response.status === 409 || response.status === 422) throw new ReviewStoreConflictError();
  if (!response.ok) throw new Error('GitHub API ' + response.status + ': ' + (await response.text()).slice(0, 200));
  const data = await response.json();
  return typeof data?.content?.sha === 'string' ? data.content.sha : null;
}

export function newReviewId(): string {
  return randomUUID().replace(/-/g, '').slice(0, 16);
}

export function findReview(doc: ReviewDocument, id: string): ReviewItem | undefined {
  return doc.items.find((item) => item.id === id);
}

/** 列表视图不带正文，避免一次拉几十篇 MDX。 */
export function publicReview(item: ReviewItem) {
  return {
    id: item.id,
    path: item.path,
    title: item.title,
    action: item.action,
    status: item.status,
    author: item.author,
    authorName: item.authorName,
    createdAt: item.createdAt,
    reviewedBy: item.reviewedBy,
    reviewedName: item.reviewedName,
    reviewedAt: item.reviewedAt,
    note: item.note,
    size: item.content.length,
  };
}
