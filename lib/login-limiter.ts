import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/**
 * 登录失败计数：内存 + 落盘。
 *
 * 之前只放在进程内存里，服务一重启（每次部署都会重启）就全部清零，
 * 慢速爆破可以靠「打几次 → 等重启」绕过。这里把状态写进磁盘上的小文件，
 * 并且在「账号 + IP」「账号（跨 IP）」「IP」三个维度同时计数：
 *
 * - account+ip：单个来源对单个账号，5 次锁 15 分钟；
 * - account：同一个账号被多个 IP 换着打，10 次锁 15 分钟；
 * - ip：同一个来源打不同账号，20 次锁 15 分钟。
 *
 * 登录成功时：清掉「账号 + IP」与账号维度，并从 IP 维度里扣掉这个账号贡献的次数，
 * 免得同一出口 IP 的历史失败把无辜账号一起锁死。
 */

const WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;
const MAX_FAILURES_PER_ACCOUNT_IP = 5;
const MAX_FAILURES_PER_ACCOUNT = 10;
const MAX_FAILURES_PER_IP = 20;

const STORE_PATH = process.env.DOCS_RATE_LIMIT_PATH || '.cache/login-attempts.json';

interface Bucket {
  failures: number;
  windowStartedAt: number;
  lockedUntil: number;
  /** IP 维度专用：记录每个账号各贡献了多少次失败。 */
  contributions?: Record<string, number>;
}

interface StoreFile {
  version: 1;
  buckets: Record<string, Bucket>;
}

let buckets = new Map<string, Bucket>();
let loaded = false;
let loading: Promise<void> | null = null;
let writing: Promise<void> = Promise.resolve();

function isExpired(bucket: Bucket, now: number): boolean {
  return bucket.lockedUntil <= now && now - bucket.windowStartedAt > WINDOW_MS;
}

function prune(now: number): void {
  for (const [key, bucket] of buckets) {
    if (isExpired(bucket, now)) buckets.delete(key);
  }
}

async function ensureLoaded(): Promise<void> {
  if (loaded) return;
  if (loading) return loading;
  loading = (async () => {
    try {
      const text = await readFile(STORE_PATH, 'utf8');
      const parsed = JSON.parse(text) as Partial<StoreFile>;
      const now = Date.now();
      for (const [key, bucket] of Object.entries(parsed.buckets || {})) {
        if (!bucket || typeof bucket !== 'object') continue;
        const item: Bucket = {
          failures: Number(bucket.failures) || 0,
          windowStartedAt: Number(bucket.windowStartedAt) || now,
          lockedUntil: Number(bucket.lockedUntil) || 0,
          ...(bucket.contributions && typeof bucket.contributions === 'object' ? { contributions: bucket.contributions } : {}),
        };
        if (isExpired(item, now)) continue;
        buckets.set(key, item);
      }
    } catch (error) {
      // 首次运行或文件损坏都按空状态处理；不能让限流文件故障挡住登录
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') buckets = new Map();
    }
    loaded = true;
  })();
  return loading;
}

function persist(): Promise<void> {
  const snapshot: StoreFile = { version: 1, buckets: Object.fromEntries(buckets) };
  writing = writing.then(async () => {
    try {
      await mkdir(dirname(STORE_PATH), { recursive: true });
      const tmp = STORE_PATH + '.' + process.pid + '.tmp';
      await writeFile(tmp, JSON.stringify(snapshot), 'utf8');
      await rename(tmp, STORE_PATH);
    } catch {
      // 落盘失败只影响重启后的计数，不影响当前进程的拦截
    }
  });
  return writing;
}

function lockSeconds(key: string, now: number): number {
  const bucket = buckets.get(key);
  if (!bucket || bucket.lockedUntil <= now) return 0;
  return Math.ceil((bucket.lockedUntil - now) / 1000);
}

export interface LoginAttemptKeys {
  account: string;
  ip: string;
}

function keysOf(input: LoginAttemptKeys) {
  const account = input.account.trim().toLowerCase();
  const ip = input.ip || 'unknown';
  return {
    accountIp: `acct-ip:${account}@${ip}`,
    account: `acct:${account}`,
    ip: `ip:${ip}`,
  };
}

/** 返回还要等多少秒才能再试；0 表示当前没被锁。 */
export async function lockRemainingSeconds(input: LoginAttemptKeys): Promise<number> {
  await ensureLoaded();
  const now = Date.now();
  prune(now);
  const keys = keysOf(input);
  return Math.max(lockSeconds(keys.accountIp, now), lockSeconds(keys.account, now), lockSeconds(keys.ip, now));
}

export interface FailureOutcome {
  /** 账号 + IP 维度累计失败次数，用于「连续失败 N 次」这类审计门槛。 */
  failures: number;
  locked: boolean;
  /** 这一条失败是否让账号刚到锁定状态（用于只记一次 login.blocked）。 */
  justLocked: boolean;
  retryAfter: number;
}

function bump(key: string, limit: number, now: number, contribution?: string): { bucket: Bucket; justLocked: boolean } {
  const bucket = buckets.get(key) || { failures: 0, windowStartedAt: now, lockedUntil: 0 };
  const wasLocked = bucket.lockedUntil > now;
  bucket.failures += 1;
  if (contribution) {
    bucket.contributions = bucket.contributions || {};
    bucket.contributions[contribution] = (bucket.contributions[contribution] || 0) + 1;
  }
  if (bucket.failures >= limit && !wasLocked) bucket.lockedUntil = now + LOCK_MS;
  buckets.set(key, bucket);
  return { bucket, justLocked: bucket.lockedUntil > now && !wasLocked };
}

export async function noteFailure(input: LoginAttemptKeys): Promise<FailureOutcome> {
  await ensureLoaded();
  const now = Date.now();
  const keys = keysOf(input);
  const accountIp = bump(keys.accountIp, MAX_FAILURES_PER_ACCOUNT_IP, now);
  const account = bump(keys.account, MAX_FAILURES_PER_ACCOUNT, now);
  const ip = bump(keys.ip, MAX_FAILURES_PER_IP, now, input.account.trim().toLowerCase());
  await persist();

  const retryAfter = Math.max(lockSeconds(keys.accountIp, now), lockSeconds(keys.account, now), lockSeconds(keys.ip, now));
  return {
    failures: accountIp.bucket.failures,
    locked: retryAfter > 0,
    justLocked: accountIp.justLocked || account.justLocked || ip.justLocked,
    retryAfter,
  };
}

export async function noteSuccess(input: LoginAttemptKeys): Promise<void> {
  await ensureLoaded();
  const keys = keysOf(input);
  buckets.delete(keys.accountIp);
  buckets.delete(keys.account);

  const ipBucket = buckets.get(keys.ip);
  if (ipBucket) {
    const account = input.account.trim().toLowerCase();
    const contributed = ipBucket.contributions?.[account] || 0;
    // 只扣掉这个账号贡献的失败次数，同 IP 其他账号的失败记录保留
    if (contributed > 0) {
      ipBucket.failures = Math.max(ipBucket.failures - contributed, 0);
      if (ipBucket.contributions) delete ipBucket.contributions[account];
      if (ipBucket.failures === 0) buckets.delete(keys.ip);
      else buckets.set(keys.ip, ipBucket);
    }
  }
  await persist();
}

/** 测试或管理员手动解锁时使用。 */
export async function resetAll(): Promise<void> {
  await ensureLoaded();
  buckets = new Map();
  await persist();
}
