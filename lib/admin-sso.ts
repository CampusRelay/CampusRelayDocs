import { createSessionToken, DUMMY_PASSWORD_HASH, verifyPassword } from '@/lib/admin-crypto';
import { ALL_PERMISSIONS, roleLabel, type AdminRole } from '@/lib/admin-permissions';
import {
  AdminStoreConflictError,
  findAdmin,
  invalidateAdminCache,
  loadAdmins,
  saveAdmins,
  type AdminAccount,
  type AdminDocument,
} from '@/lib/admin-store';
import type { AdminIdentity } from '@/lib/admin-auth';
import { lockRemainingSeconds, noteFailure, noteSuccess } from '@/lib/login-limiter';
import { recordAudit } from '@/lib/audit-store';
import type { SsoProfile } from '@/lib/oauth-client';

/**
 * 主站账号 → 文档站账号的绑定规则：
 *
 * 1. 主站 `sub` 已经绑定过某个账号 → 直接登录（仍要求账号 active）。
 * 2. 还没绑定 → **不自动建号、也不靠同名账号自动认领**，必须让用户输入
 *    「文档站账号 + 密码」完成绑定（与密码登录共用同一套限流和校验）。
 *    绑定成功后这个账号只认这一个主站账号，换绑需要超级管理员先解除。
 * 3. 主站的学校角色不映射成文档站权限：账号不存在就让超级管理员先建，再来绑定。
 */

const SESSION_MAX_AGE = 60 * 60 * 24 * 7;

export interface SsoLoginSuccess {
  ok: true;
  identity: AdminIdentity;
  token: string;
  /** 这次操作把主站账号绑定到了已有账号上。 */
  bound: boolean;
}

export interface SsoLoginFailure {
  ok: false;
  status: number;
  code: string;
  error: string;
}

export type SsoGate =
  | { kind: 'login'; result: SsoLoginSuccess }
  /** 主站身份有效但还没绑定：回登录页用「账号 + 密码」绑定 */
  | { kind: 'bind' }
  | { kind: 'error'; failure: SsoLoginFailure };

function identityOf(account: AdminAccount): AdminIdentity {
  return {
    username: account.username,
    displayName: account.displayName,
    role: account.role,
    permissions: account.role === 'super' ? [...ALL_PERMISSIONS] : account.permissions,
    bootstrap: false,
  };
}

function accountBySubject(doc: AdminDocument, sub: string): AdminAccount | undefined {
  return doc.admins.find((item) => item.ssoSubject && item.ssoSubject === sub);
}

async function loadAdminsSafely(): Promise<{ doc: AdminDocument | null; sha: string | null }> {
  try {
    return await loadAdmins(true);
  } catch {
    return { doc: null, sha: null };
  }
}

function sessionFor(account: AdminAccount): SsoLoginSuccess {  return {
    ok: true,
    identity: identityOf(account),
    token: createSessionToken({
      username: account.username,
      sessionVersion: account.sessionVersion,
      bootstrap: false,
      expiresAt: Date.now() + SESSION_MAX_AGE * 1000,
    }),
    bound: false,
  };
}

async function auditSso(profile: SsoProfile, account: AdminAccount, detail: string): Promise<void> {
  await recordAudit({
    actor: account.username,
    actorName: account.displayName,
    actorRole: roleLabel(account.role as AdminRole),
    action: 'login.sso',
    target: account.username,
    detail: ['主站 ' + profile.username + (profile.schoolName ? '@' + profile.schoolName : ''), detail].join('，'),
    status: 'ok',
    meta: { sub: profile.sub, isPlatformAdmin: profile.isPlatformAdmin ? 1 : 0, role: profile.role },
  });
}

/** 主站已经确认身份后，判断直接放行还是先去绑定。 */
export async function ssoGate(profile: SsoProfile): Promise<SsoGate> {
  const { doc } = await loadAdminsSafely();
  if (!doc) {
    return { kind: 'error', failure: { ok: false, status: 502, code: 'store_unavailable', error: '读取账号数据失败，请稍后重试' } };
  }
  const account = accountBySubject(doc, profile.sub);
  if (!account) return { kind: 'bind' };
  if (account.status !== 'active') {
    return { kind: 'error', failure: { ok: false, status: 403, code: 'disabled_account', error: '这个文档站账号已被停用' } };
  }
  const result = sessionFor(account);
  await auditSso(profile, account, '已绑定，直接登录');
  return { kind: 'login', result };
}

/**
 * 用「文档站账号 + 密码」把主站账号绑上去并直接登录。
 * 账号密码校验与普通登录共用限流（账号+IP / 账号跨 IP / IP 三维），失败同样计数。
 */
export async function bindSsoAccount(
  profile: SsoProfile,
  input: { username: string; password: string; ip: string },
): Promise<SsoLoginSuccess | SsoLoginFailure> {
  const name = input.username.trim().toLowerCase();
  if (!name || !input.password) return { ok: false, status: 400, code: 'missing', error: '请输入文档站账号和密码' };

  const attemptKeys = { account: name, ip: input.ip };
  const remaining = await lockRemainingSeconds(attemptKeys);
  if (remaining > 0) {
    return { ok: false, status: 429, code: 'locked', error: `尝试次数过多，请 ${Math.ceil(remaining / 60)} 分钟后重试` };
  }

  const { doc, sha } = await loadAdminsSafely();
  if (!doc) {
    return { ok: false, status: 502, code: 'store_unavailable', error: '读取账号数据失败，请稍后重试' };
  }
  const account = findAdmin(doc, name);

  if (!account) {
    verifyPassword(input.password, DUMMY_PASSWORD_HASH);
    await noteFailure(attemptKeys);
    return {
      ok: false,
      status: 401,
      code: 'bad_credentials',
      error: '账号或密码不正确；如果这个账号还不存在，需要超级管理员先在「成员」里创建',
    };
  }

  if (account.ssoSubject && account.ssoSubject !== profile.sub) {
    return {
      ok: false,
      status: 409,
      code: 'already_bound',
      error: '这个账号已经绑定了另一个主站账号，需要超级管理员先解除绑定',
    };
  }

  if (account.status !== 'active') {
    return { ok: false, status: 403, code: 'disabled_account', error: '这个文档站账号已被停用' };
  }

  if (!verifyPassword(input.password, account.passwordHash || DUMMY_PASSWORD_HASH)) {
    const outcome = await noteFailure(attemptKeys);
    return {
      ok: false,
      status: outcome.locked ? 429 : 401,
      code: outcome.locked ? 'locked' : 'bad_credentials',
      error: outcome.locked ? `尝试次数过多，请 ${Math.ceil(outcome.retryAfter / 60)} 分钟后重试` : '账号或密码不正确',
    };
  }

  await noteSuccess(attemptKeys);

  const firstBind = !account.ssoSubject;
  if (firstBind) {
    account.ssoSubject = profile.sub;
    account.updatedAt = new Date().toISOString();
    try {
      await saveAdmins(doc, sha, `docs(account): bind sso ${account.username}`);
      invalidateAdminCache();
    } catch (error) {
      if (error instanceof AdminStoreConflictError) {
        return { ok: false, status: 409, code: 'conflict', error: '账号刚被其他人修改，请刷新后重试' };
      }
      return { ok: false, status: 502, code: 'save_failed', error: '保存绑定关系失败，请稍后重试' };
    }
  }

  const result = sessionFor(account);
  await auditSso(profile, account, firstBind ? '账号密码绑定成功' : '已绑定，直接登录');
  return { ...result, bound: true };
}
