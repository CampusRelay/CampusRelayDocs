import { NextResponse } from 'next/server';
import {ADMIN_COOKIE, adminCookieOptions, getAdminIdentity, requirePermission, type AdminIdentity } from '@/lib/admin-auth';
import { recordAudit } from '@/lib/audit-store';
import { createSessionToken } from '@/lib/admin-crypto';
import { hashPassword, validatePassword } from '@/lib/admin-crypto';
import { ADMIN_STORE_PATH, findAdmin, loadAdmins, publicAdmin, saveAdmins, type AdminDocument } from '@/lib/admin-store';
import { ALL_PERMISSIONS, DEFAULT_ADMIN_PERMISSIONS, DEFAULT_MEMBER_PERMISSIONS, missingPermissions, normalizePermissions, roleLabel, roleRank, type AdminRole } from '@/lib/admin-permissions';

export const runtime = 'nodejs';

const USERNAME_PATTERN = /^[a-z0-9._-]{3,32}$/;

function fail(error: string, status = 400) {
  return NextResponse.json({ error }, { status });
}

/**
 * 能不能管理某个账号：
 * - 超管可以管所有人；
 * - 同级以下才能管（普通管理员管不了超管）；
 * - 管普通成员只看等级，不需要自己有「提交修改」权限；
 * - 管普通管理员还要求权限是对方的超集，防止反向管理权限更高的人。
 */
function canTouch(actor: AdminIdentity, targetRole: AdminRole, targetPermissions: string[]): boolean {
  if (actor.role === 'super') return true;
  if (roleRank(actor.role) < roleRank(targetRole)) return false;
  if (targetRole === 'member') return true;
  return missingPermissions(actor.permissions, targetPermissions).length === 0;
}

async function commit(doc: AdminDocument, sha: string | null, message: string) {
  await saveAdmins(doc, sha, message);
}

export async function GET() {
  const auth = await requirePermission('admin.manage');
  if (auth.response) return auth.response;
  const actor = auth.identity;
  const { doc } = await loadAdmins(true);

  const admins = doc.admins
    .map((account) => ({
      ...publicAdmin(account),
      self: account.username === actor.username,
      manageable: canTouch(actor, account.role, account.permissions),
    }))
    .sort((a, b) => (a.role === b.role ? a.username.localeCompare(b.username) : a.role === 'super' ? -1 : 1));

  return NextResponse.json({
    admins,
    mine: actor.permissions,
    bootstrap: actor.bootstrap,
    canGrant: actor.permissions.includes('admin.grant'),
    store: ADMIN_STORE_PATH,
  });
}

export async function POST(request: Request) {
  const auth = await requirePermission('admin.manage');
  if (auth.response) return auth.response;
  const actor = auth.identity;

  const data = await request.json().catch(() => ({}));
  const username = String(data.username || '').trim().toLowerCase();
  const displayName = String(data.displayName || '').trim().slice(0, 40) || username;
  const password = String(data.password || '');
  const wantedRole: AdminRole = data.role === 'member' ? 'member' : 'admin';
  const requested = wantedRole === 'member'
    ? [...DEFAULT_MEMBER_PERMISSIONS]
    : normalizePermissions(data.permissions ?? DEFAULT_ADMIN_PERMISSIONS, 'admin');
  const permissions = actor.bootstrap ? ALL_PERMISSIONS.slice() : requested;

  if (!USERNAME_PATTERN.test(username)) return fail('账号需为 3–32 位小写字母、数字或 . _ -');
  const passwordError = validatePassword(password);
  if (passwordError) return fail(passwordError);
  if (!permissions.length) return fail('请至少勾选一项权限');
  // 普通成员固定只有「提交修改」，不需要管理员自己也有该权限；普通管理员仍按权限子集校验
  if (actor.role !== 'super' && wantedRole === 'admin') {
    const extra = missingPermissions(actor.permissions, permissions);
    if (extra.length) return fail('不能授予自己不具备的权限：' + extra.join('、'), 403);
  }

  const { doc, sha } = await loadAdmins(true);
  if (findAdmin(doc, username)) return fail('该账号已存在', 409);

  const now = new Date().toISOString();
  // 用环境变量密码创建的第一个账号接管最高管理员身份
  const role: AdminRole = actor.bootstrap ? 'super' : wantedRole;
  doc.admins.push({
    username,
    displayName,
    role,
    permissions,
    passwordHash: hashPassword(password),
    status: 'active',
    sessionVersion: 1,
    createdAt: now,
    createdBy: actor.username,
    updatedAt: now,
  });

  await commit(doc, sha, `docs(admin): create ${role} ${username} by ${actor.username}`);
  void recordAudit({
    actor: actor.username,
    actorName: actor.displayName,
    actorRole: actor.bootstrap ? 'super' : actor.role,
    action: 'admin.create',
    target: username,
    detail: `创建${roleLabel(role)} · 权限 ${permissions.join(', ') || '无'}`,
    status: 'ok',
    meta: { role, permissions: permissions.join(',') },
  });
  const created = findAdmin(doc, username)!;
  const response = NextResponse.json({ ok: true, admin: publicAdmin(created) }, { status: 201 });

  // 用环境变量密码建出的第一个账号：直接把当前会话切到新账号，避免刚建完就掉线
  if (actor.bootstrap) {
    response.cookies.set(ADMIN_COOKIE, createSessionToken({
      username: created.username,
      sessionVersion: created.sessionVersion,
      bootstrap: false,
      expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
    }), adminCookieOptions);
  }
  return response;
}

export async function PATCH(request: Request) {
  const auth = await requirePermission('admin.grant');
  if (auth.response) return auth.response;
  const actor = auth.identity;

  const data = await request.json().catch(() => ({}));
  const username = String(data.username || '').trim().toLowerCase();
  const { doc, sha } = await loadAdmins(true);
  const target = findAdmin(doc, username);
  if (!target) return fail('管理员不存在', 404);
  if (target.role === 'super') return fail('最高管理员的权限不可通过接口修改', 403);

  const isSelf = target.username === actor.username;
  const wantsPermissions = data.permissions !== undefined;
  const wantsPassword = typeof data.password === 'string' && data.password.length > 0;
  const wantsStatus = data.status === 'active' || data.status === 'disabled';
  const wantsName = typeof data.displayName === 'string';
  const wantsRole = data.role === 'admin' || data.role === 'member';
  // 解除主站绑定：sso: false
  const wantsUnbind = data.sso === false;

  if (!wantsPermissions && !wantsPassword && !wantsStatus && !wantsName && !wantsRole && !wantsUnbind) return fail('没有需要更新的内容');
  if (isSelf && (wantsPermissions || wantsStatus || wantsRole)) return fail('不能修改自己的权限、角色或状态', 403);
  if (!canTouch(actor, target.role, target.permissions)) return fail('不能管理等级或权限高于自己的账号', 403);

  let nextPermissions = target.permissions;
  if (wantsPermissions || wantsRole) {
    if (target.role === 'member' && !wantsRole) return fail('普通成员的权限固定为「提交修改」，不需要单独配置', 403);
    nextPermissions = normalizePermissions(
      data.permissions ?? (wantsRole && data.role === 'admin' ? DEFAULT_ADMIN_PERMISSIONS : undefined),
      wantsRole ? (data.role as AdminRole) : target.role,
    );
    if (!nextPermissions.length) return fail('请至少保留一项权限');
    const nextRole = wantsRole ? (data.role as AdminRole) : target.role;
    // 只有把账号设成普通管理员时才校验权限子集；普通成员固定「提交修改」，不要求管理员自己也有
    if (actor.role !== 'super' && nextRole === 'admin') {
      const extra = missingPermissions(actor.permissions, nextPermissions);
      if (extra.length) return fail('不能授予自己不具备的权限：' + extra.join('、'), 403);
    }
  }

  if (wantsPassword) {
    const passwordError = validatePassword(data.password);
    if (passwordError) return fail(passwordError);
  }

  if (wantsRole) target.role = data.role as AdminRole;
  target.permissions = nextPermissions;
  if (wantsPassword) target.passwordHash = hashPassword(data.password);
  if (wantsStatus) target.status = data.status;
  if (wantsName) target.displayName = String(data.displayName).trim().slice(0, 40) || target.displayName;
  if (wantsUnbind) delete target.ssoSubject;
  // 改密码或停用后，旧会话立即失效
  if (wantsPassword || wantsStatus) target.sessionVersion = (target.sessionVersion || 1) + 1;
  target.updatedAt = new Date().toISOString();

  const action = wantsRole ? 'role' : wantsPermissions ? 'permissions' : wantsPassword ? 'password' : wantsUnbind ? 'sso' : wantsStatus ? 'status' : 'profile';
  await commit(doc, sha, `docs(admin): update ${target.username} (${action}) by ${actor.username}`);
  const changes: string[] = [];
  if (wantsPermissions) changes.push('权限改为 ' + (target.permissions.join(', ') || '无'));
  if (wantsPassword) changes.push('重置密码');
  if (wantsStatus) changes.push(target.status === 'disabled' ? '停用账号' : '启用账号');
  if (wantsName) changes.push('修改显示名');
  if (wantsUnbind) changes.push('解除主站账号绑定');
  void recordAudit({
    actor: actor.username,
    actorName: actor.displayName,
    actorRole: actor.bootstrap ? 'super' : actor.role,
    // 解绑单独记一类动作，方便以后查「谁解除过主站绑定」
    action: wantsUnbind && changes.length === 1 ? 'admin.unbind_sso' : 'admin.update',
    target: target.username,
    detail: changes.join('；') || action,
    status: 'ok',
    meta: { action, role: target.role, status: target.status },
  });

  return NextResponse.json({ ok: true, admin: publicAdmin(target), relogin: isSelf && wantsPassword });
}

export async function DELETE(request: Request) {
  const auth = await requirePermission('admin.manage');
  if (auth.response) return auth.response;
  const actor = auth.identity;

  const username = (new URL(request.url).searchParams.get('username') || '').trim().toLowerCase();
  if (!username) return fail('缺少 username');
  if (username === actor.username) return fail('不能删除自己', 403);

  const { doc, sha } = await loadAdmins(true);
  const target = findAdmin(doc, username);
  if (!target) return fail('管理员不存在', 404);
  if (target.role === 'super') return fail('不能删除最高管理员', 403);
  if (!canTouch(actor, target.role, target.permissions)) return fail('不能删除等级或权限高于自己的账号', 403);

  doc.admins = doc.admins.filter((item) => item.username !== username);
  await commit(doc, sha, `docs(admin): remove admin ${username} by ${actor.username}`);
  void recordAudit({
    actor: actor.username,
    actorName: actor.displayName,
    actorRole: actor.bootstrap ? 'super' : actor.role,
    action: 'admin.remove',
    target: username,
    detail: `删除账号（原角色 ${target.role === 'admin' ? '普通管理员' : '超级管理员'}）`,
    status: 'ok',
    meta: { role: target.role },
  });
  return NextResponse.json({ ok: true, username });
}

export async function HEAD() {
  const identity = await getAdminIdentity();
  return new NextResponse(null, { status: identity ? 204 : 401 });
}
