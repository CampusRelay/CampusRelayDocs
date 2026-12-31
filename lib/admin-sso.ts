import { createSessionToken } from '@/lib/admin-crypto';
import { ALL_PERMISSIONS, roleLabel, type AdminRole } from '@/lib/admin-permissions';
import {
  AdminStoreConflictError,
  findAdmin,
  loadAdmins,
  invalidateAdminCache,
  saveAdmins,
  type AdminAccount,
  type AdminDocument,
} from '@/lib/admin-store';
import type { AdminIdentity } from '@/lib/admin-auth';
import { recordAudit } from '@/lib/audit-store';
import type { SsoProfile } from '@/lib/oauth-client';

/**
 * 主站账号 → 文档站账号的映射规则（从严到宽，命中哪条走哪条）：
 *
 * 1. 已绑定过：`ssoSubject` 与主站的 `sub` 相同 → 直接登录（仍要求账号 active）。
 * 2. 同名账号：文档站里存在同名 `username` 且还没绑定 → 首次登录时把 `ssoSubject`
 *    写进账号，之后只认这个主站账号（换号要管理员重置）。
 * 3. 主站平台管理员：没有同名账号时自动开一个「超级管理员」账号，`passwordHash` 为空，
 *    只能走主站登录，不能再用密码登录。
 * 4. 其余情况一律拒绝：主站的学校角色不等于文档站权限，必须由站长先在成员页添加账号。
 */

const SESSION_MAX_AGE = 60 * 60 * 24 * 7;

export interface SsoLoginSuccess {
  ok: true;
  identity: AdminIdentity;
  token: string;
  /** 这次登录新建了账号（平台管理员首次登录）。 */
  created: boolean;
  /** 这次登录把主站账号绑定到了已有账号上。 */
  bound: boolean;
}

export interface SsoLoginFailure {
  ok: false;
  status: number;
  code: string;
  error: string;
}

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

async function persist(doc: AdminDocument, message: string): Promise<void> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { sha } = await loadAdmins(true);
      await saveAdmins(doc, sha, message);
      invalidateAdminCache();
      return;
    } catch (error) {
      if (attempt === 0 && error instanceof AdminStoreConflictError) continue;
      throw error;
    }
  }
}

export async function loginWithSso(profile: SsoProfile): Promise<SsoLoginSuccess | SsoLoginFailure> {
  const username = profile.username.trim().toLowerCase();
  if (!username) return { ok: false, status: 400, code: 'bad_profile', error: '主站账号名无效' };

  const { doc } = await loadAdmins();
  let account = accountBySubject(doc, profile.sub);
  let bound = false;
  let created = false;

  if (!account) {
    account = findAdmin(doc, username);
    if (account && account.ssoSubject && account.ssoSubject !== profile.sub) {
      return {
        ok: false,
        status: 409,
        code: 'already_bound',
        error: '这个文档站账号已经绑定了另一个主站账号，需要超级管理员先解除绑定',
      };
    }
    if (account) {
      // 首次登录：把这个主站账号绑上去
      account.ssoSubject = profile.sub;
      account.updatedAt = new Date().toISOString();
      bound = true;
      try {
        await persist(doc, `docs(account): bind sso ${username}`);
      } catch {
        // 绑定失败不阻断登录：下一次登录还会再试一次
      }
    } else if (profile.isPlatformAdmin) {
      const now = new Date().toISOString();
      account = {
        username,
        displayName: profile.displayName || username,
        role: 'super',
        permissions: [...ALL_PERMISSIONS],
        passwordHash: '',
        status: 'active',
        sessionVersion: 1,
        createdAt: now,
        createdBy: 'sso',
        updatedAt: now,
        ssoSubject: profile.sub,
      };
      doc.admins.push(account);
      created = true;
      try {
        await persist(doc, `docs(account): provision sso ${username}`);
      } catch {
        // 账号写不进去就不要放行，避免出现「登录成功但账号不存在」的假象
        return { ok: false, status: 502, code: 'provision_failed', error: '无法写入管理员账号，请稍后重试' };
      }
    } else {
      return {
        ok: false,
        status: 403,
        code: 'not_admin',
        error: '这个主站账号还不是文档站成员，请让超级管理员在「成员」里按同名账号添加',
      };
    }
  }

  if (account.status !== 'active') {
    return { ok: false, status: 403, code: 'disabled', error: '这个文档站账号已被停用' };
  }

  const identity = identityOf(account);
  const token = createSessionToken({
    username: account.username,
    sessionVersion: account.sessionVersion,
    bootstrap: false,
    expiresAt: Date.now() + SESSION_MAX_AGE * 1000,
  });

  await recordAudit({
    actor: account.username,
    actorName: account.displayName,
    actorRole: roleLabel(account.role as AdminRole),
    action: 'login.sso',
    target: account.username,
    detail: [
      '主站 ' + profile.username + (profile.schoolName ? '@' + profile.schoolName : ''),
      created ? '自动创建账号' : bound ? '首次绑定主站账号' : '已绑定',
    ].join('，'),
    status: 'ok',
    meta: { sub: profile.sub, isPlatformAdmin: profile.isPlatformAdmin ? 1 : 0, role: profile.role },
  });

  return { ok: true, identity, token, created, bound };
}
