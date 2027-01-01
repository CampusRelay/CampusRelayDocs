import { createHmac, timingSafeEqual } from 'node:crypto';
import type { SsoProfile } from '@/lib/oauth-client';

/**
 * 主站登录「待绑定」状态：主站已经证明了这个人是谁，但文档站里还没有对应账号的绑定关系，
 * 于是把主站身份签个名放进短时 cookie，让用户下一步用「文档站账号 + 密码」完成绑定。
 *
 * 用 DOCS_SESSION_SECRET 做 HMAC，10 分钟有效；客户端无法伪造或读到内容。
 */

const PRODUCTION = process.env.NODE_ENV === 'production';
export const SSO_PENDING_COOKIE = PRODUCTION ? '__Host-campusrelay_docs_sso_pending' : 'campusrelay_docs_sso_pending';
export const SSO_PENDING_MAX_AGE = 600;

export const ssoPendingCookieOptions = {
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: PRODUCTION,
  path: '/',
  maxAge: SSO_PENDING_MAX_AGE,
};

export interface SsoPending extends SsoProfile {
  issuedAt: number;
}

function secret(): string {
  return process.env.DOCS_SESSION_SECRET || '';
}

function sign(body: string): string {
  return createHmac('sha256', secret()).update('sso-pending|' + body).digest('base64url');
}

export function encodePending(profile: SsoProfile): string {
  const payload: SsoPending = { ...profile, issuedAt: Date.now() };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return body + '.' + sign(body);
}

export function decodePending(value: string | undefined | null): SsoPending | null {
  if (!value) return null;
  const [body, signature] = value.split('.');
  if (!body || !signature) return null;
  if (!secret()) return null;
  const expected = sign(body);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SsoPending;
    if (!payload || typeof payload.sub !== 'string' || !payload.sub) return null;
    if (Date.now() - Number(payload.issuedAt || 0) > SSO_PENDING_MAX_AGE * 1000) return null;
    return payload;
  } catch {
    return null;
  }
}
