import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

/** scrypt 参数：单次约 50ms，足够抵挡离线爆破，又不会拖慢登录。 */
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;
const KEY_LENGTH = 64;

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

/** 密码策略：至少 10 位，必须同时包含字母和数字，不含空白字符。 */
export function validatePassword(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) return `密码至少需要 ${PASSWORD_MIN_LENGTH} 位`;
  if (password.length > PASSWORD_MAX_LENGTH) return `密码长度不能超过 ${PASSWORD_MAX_LENGTH} 位`;
  if (/\s/.test(password)) return '密码不能包含空格等空白字符';
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) return '密码必须同时包含字母和数字';
  return null;
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password.normalize('NFKC'), salt, KEY_LENGTH, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: SCRYPT_MAXMEM });
  return ['scrypt', SCRYPT_N, SCRYPT_R, SCRYPT_P, salt.toString('base64url'), hash.toString('base64url')].join('$');
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [n, r, p] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  if (!n || !r || !p) return false;
  const salt = Buffer.from(parts[4], 'base64url');
  const expected = Buffer.from(parts[5], 'base64url');
  if (!salt.length || !expected.length) return false;
  const actual = scryptSync(password.normalize('NFKC'), salt, expected.length, { N: n, r, p, maxmem: SCRYPT_MAXMEM });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** 账号不存在时也跑一次哈希，避免用响应时间判断账号是否存在。 */
export const DUMMY_PASSWORD_HASH = hashPassword(randomBytes(12).toString('hex'));

export interface SessionPayload {
  username: string;
  sessionVersion: number;
  bootstrap: boolean;
  expiresAt: number;
}

function sessionSecret(): string {
  return process.env.DOCS_SESSION_SECRET || '';
}

function sign(value: string): string {
  return createHmac('sha256', sessionSecret()).update(value).digest('base64url');
}

export function createSessionToken(payload: SessionPayload): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return 'v2.' + body + '.' + sign(body);
}

export function verifySessionToken(token: string | undefined | null): SessionPayload | null {
  if (!token || !sessionSecret()) return null;
  const [version, body, signature] = token.split('.');
  if (version !== 'v2' || !body || !signature) return null;
  const expected = sign(body);
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SessionPayload;
    if (typeof payload?.username !== 'string' || typeof payload?.expiresAt !== 'number') return null;
    if (payload.expiresAt <= Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

export function randomSessionSalt(): string {
  return randomBytes(9).toString('base64url');
}
