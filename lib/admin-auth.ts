import { createHmac, timingSafeEqual } from 'node:crypto';
import { cookies, headers } from 'next/headers';
import { NextResponse } from 'next/server';
import {
  createSessionToken,
  DUMMY_PASSWORD_HASH,
  verifyPassword,
  verifySessionToken,
} from '@/lib/admin-crypto';
import { ALL_PERMISSIONS, hasPermission, type AdminRole } from '@/lib/admin-permissions';
import { lockRemainingSeconds, noteFailure, noteSuccess } from '@/lib/login-limiter';
import { findAdmin, loadAdmins, type AdminAccount } from '@/lib/admin-store';

const MAX_AGE = 60 * 60 * 24 * 7;
const PRODUCTION = process.env.NODE_ENV === 'production';

/** 生产环境使用 __Host- 前缀：强制 Secure、Path=/ 且不允许 Domain，降低子域劫持风险。 */
export const ADMIN_COOKIE = PRODUCTION ? '__Host-campusrelay_docs_admin' : 'campusrelay_docs_admin';

export const adminCookieOptions = {
  httpOnly: true,
  sameSite: 'strict' as const,
  secure: PRODUCTION,
  path: '/',
  maxAge: MAX_AGE,
};

export interface AdminIdentity {
  username: string;
  displayName: string;
  role: AdminRole;
  permissions: string[];
  /** 还没有正式账号，正在用环境变量密码临时登录。 */
  bootstrap: boolean;
}

export function bootstrapUsername(): string {
  return (process.env.DOCS_ADMIN_USERNAME || 'root').trim().toLowerCase();
}

export function bootstrapEnabled(): boolean {
  return !!process.env.DOCS_ADMIN_PASSWORD && !!process.env.DOCS_SESSION_SECRET;
}

/* ------------------------------ 登录限流 ------------------------------ */

/**
 * 限流状态放在 lib/login-limiter.ts：内存 + 磁盘持久化，并且同时按
 * 「账号 + IP」「账号（跨 IP）」「IP」三个维度计数，服务重启不会清零。
 */

export async function clientIp(): Promise<string> {
  try {
    const store = await headers();
    const forwarded = store.get('cf-connecting-ip') || store.get('x-forwarded-for') || '';
    const first = forwarded.split(',')[0]?.trim();
    return first || store.get('x-real-ip') || 'unknown';
  } catch {
    return 'unknown';
  }
}

/* ------------------------------ 登录与身份 ------------------------------ */

export interface LoginResult {
  ok: true;
  identity: AdminIdentity;
  token: string;
}
export interface LoginFailure {
  ok: false;
  status: number;
  error: string;
  retryAfter?: number;
  /** 账号 + IP 维度的累计失败次数，登录接口据此决定是否留审计。 */
  failures?: number;
  /** 这次失败是否让账号刚好进入锁定状态（只记一次 login.blocked）。 */
  justLocked?: boolean;
}

/** 环境变量密码比较：两侧都做 HMAC 后比较，长度恒定。 */
function matchBootstrapPassword(password: string): boolean {
  const secret = process.env.DOCS_SESSION_SECRET || '';
  const a = createHmac('sha256', secret).update(password).digest();
  const b = createHmac('sha256', secret).update(process.env.DOCS_ADMIN_PASSWORD || '').digest();
  return timingSafeEqual(a, b);
}

export async function login(username: string, password: string, ip: string): Promise<LoginResult | LoginFailure> {
  const name = username.trim().toLowerCase();
  if (!name || !password) return { ok: false, status: 400, error: '请输入账号和密码' };

  const attemptKeys = { account: name, ip };
  const remaining = await lockRemainingSeconds(attemptKeys);
  if (remaining > 0) {
    return {
      ok: false,
      status: 429,
      error: `尝试次数过多，请 ${Math.ceil(remaining / 60)} 分钟后重试`,
      retryAfter: remaining,
      justLocked: false,
    };
  }

  const { doc } = await loadAdmins();
  const account = findAdmin(doc, name);
  const usingBootstrap = !account && doc.admins.length === 0 && bootstrapEnabled() && name === bootstrapUsername();

  let matched: boolean;
  if (account) {
    matched = account.status === 'active' && verifyPassword(password, account.passwordHash || DUMMY_PASSWORD_HASH);
  } else if (usingBootstrap) {
    matched = matchBootstrapPassword(password);
  } else {
    verifyPassword(password, DUMMY_PASSWORD_HASH);
    matched = false;
  }

  if (!matched) {
    const outcome = await noteFailure(attemptKeys);
    if (outcome.locked) {
      return {
        ok: false,
        status: 429,
        error: `尝试次数过多，请 ${Math.ceil(outcome.retryAfter / 60)} 分钟后重试`,
        retryAfter: outcome.retryAfter,
        failures: outcome.failures,
        justLocked: outcome.justLocked,
      };
    }
    return { ok: false, status: 401, error: '账号或密码不正确', failures: outcome.failures, justLocked: outcome.justLocked };
  }

  // 成功后清掉本账号的失败记录，并从 IP 维度里扣掉本账号贡献的次数
  await noteSuccess(attemptKeys);

  const identity: AdminIdentity = usingBootstrap
    ? { username: name, displayName: '临时最高管理员', role: 'super', permissions: [...ALL_PERMISSIONS], bootstrap: true }
    : {
        username: account!.username,
        displayName: account!.displayName,
        role: account!.role,
        permissions: account!.role === 'super' ? [...ALL_PERMISSIONS] : account!.permissions,
        bootstrap: false,
      };

  const token = createSessionToken({
    username: identity.username,
    sessionVersion: account ? account.sessionVersion : 0,
    bootstrap: usingBootstrap,
    expiresAt: Date.now() + MAX_AGE * 1000,
  });

  return { ok: true, identity, token };
}

export async function getAdminIdentity(): Promise<AdminIdentity | null> {
  const store = await cookies();
  const payload = verifySessionToken(store.get(ADMIN_COOKIE)?.value);
  if (!payload) return null;

  const { doc } = await loadAdmins();

  if (payload.bootstrap) {
    if (doc.admins.length !== 0 || !bootstrapEnabled() || payload.username !== bootstrapUsername()) return null;
    return { username: payload.username, displayName: '临时最高管理员', role: 'super', permissions: [...ALL_PERMISSIONS], bootstrap: true };
  }

  const account: AdminAccount | undefined = findAdmin(doc, payload.username);
  if (!account || account.status !== 'active' || account.sessionVersion !== payload.sessionVersion) return null;

  return {
    username: account.username,
    displayName: account.displayName,
    role: account.role,
    permissions: account.role === 'super' ? [...ALL_PERMISSIONS] : account.permissions,
    bootstrap: false,
  };
}

/** 供旧调用点使用：登录且拥有任一管理能力即视为已认证。 */
export async function isAdminAuthenticated(): Promise<boolean> {
  return (await getAdminIdentity()) !== null;
}

export async function requirePermission(
  key: string,
): Promise<{ identity: AdminIdentity; response?: undefined } | { identity?: undefined; response: NextResponse }> {
  const identity = await getAdminIdentity();
  if (!identity) return { response: NextResponse.json({ error: '请先登录管理员' }, { status: 401 }) };
  if (!hasPermission(identity.permissions, key)) {
    return { response: NextResponse.json({ error: '当前账号没有该操作权限' }, { status: 403 }) };
  }
  return { identity };
}

/** 满足其中任意一项能力即可放行（例如读文档：编辑、提交、审核都能读）。 */
export async function requireAnyPermission(
  keys: string[],
): Promise<{ identity: AdminIdentity; response?: undefined } | { identity?: undefined; response: NextResponse }> {
  const identity = await getAdminIdentity();
  if (!identity) return { response: NextResponse.json({ error: '请先登录管理员' }, { status: 401 }) };
  if (!keys.some((key) => hasPermission(identity.permissions, key))) {
    return { response: NextResponse.json({ error: '当前账号没有该操作权限' }, { status: 403 }) };
  }
  return { identity };
}

export function clearSessionCookie(response: NextResponse): NextResponse {
  response.cookies.set(ADMIN_COOKIE, '', { ...adminCookieOptions, maxAge: 0 });
  return response;
}
