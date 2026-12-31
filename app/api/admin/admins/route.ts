import { NextResponse } from 'next/server';
import { ADMIN_COOKIE, adminCookieOptions, getAdminIdentity, requirePermission, type AdminIdentity } from '@/lib/admin-auth';
import { createSessionToken } from '@/lib/admin-crypto';
import { hashPassword, validatePassword } from '@/lib/admin-crypto';
import { ADMIN_STORE_PATH, findAdmin, loadAdmins, publicAdmin, saveAdmins, type AdminDocument } from '@/lib/admin-store';
import { ALL_PERMISSIONS, DEFAULT_ADMIN_PERMISSIONS, missingPermissions, normalizePermissions } from '@/lib/admin-permissions';

export const runtime = 'nodejs';

const USERNAME_PATTERN = /^[a-z0-9._-]{3,32}$/;

function fail(error: string, status = 400) {
  return NextResponse.json({ error }, { status });
}

/** 普通管理员只能操作「权限不超出自己」的账号，防止反向管理更高权限的人。 */
function canTouch(actor: AdminIdentity, targetPermissions: string[]): boolean {
  if (actor.role === 'super') return true;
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
      manageable: canTouch(actor, account.permissions),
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
  const requested = normalizePermissions(data.permissions ?? DEFAULT_ADMIN_PERMISSIONS, 'admin');
  const permissions = actor.bootstrap ? ALL_PERMISSIONS.slice() : requested;

  if (!USERNAME_PATTERN.test(username)) return fail('账号需为 3–32 位小写字母、数字或 . _ -');
  const passwordError = validatePassword(password);
  if (passwordError) return fail(passwordError);
  if (!permissions.length) return fail('请至少勾选一项权限');
  if (actor.role !== 'super') {
    const extra = missingPermissions(actor.permissions, permissions);
    if (extra.length) return fail('不能授予自己不具备的权限：' + extra.join('、'), 403);
  }

  const { doc, sha } = await loadAdmins(true);
  if (findAdmin(doc, username)) return fail('该账号已存在', 409);

  const now = new Date().toISOString();
  // 用环境变量密码创建的第一个账号接管最高管理员身份
  const role = actor.bootstrap ? 'super' : 'admin';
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

  await commit(doc, sha, `docs(admin): create admin ${username} by ${actor.username}`);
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

  if (!wantsPermissions && !wantsPassword && !wantsStatus && !wantsName) return fail('没有需要更新的内容');
  if (isSelf && (wantsPermissions || wantsStatus)) return fail('不能修改自己的权限或状态', 403);
  if (!canTouch(actor, target.permissions)) return fail('不能修改权限高于自己的管理员', 403);

  let nextPermissions = target.permissions;
  if (wantsPermissions) {
    nextPermissions = normalizePermissions(data.permissions, 'admin');
    if (!nextPermissions.length) return fail('请至少保留一项权限');
    if (actor.role !== 'super') {
      const extra = missingPermissions(actor.permissions, nextPermissions);
      if (extra.length) return fail('不能授予自己不具备的权限：' + extra.join('、'), 403);
    }
  }

  if (wantsPassword) {
    const passwordError = validatePassword(data.password);
    if (passwordError) return fail(passwordError);
  }

  target.permissions = nextPermissions;
  if (wantsPassword) target.passwordHash = hashPassword(data.password);
  if (wantsStatus) target.status = data.status;
  if (wantsName) target.displayName = String(data.displayName).trim().slice(0, 40) || target.displayName;
  // 改密码或停用后，旧会话立即失效
  if (wantsPassword || wantsStatus) target.sessionVersion = (target.sessionVersion || 1) + 1;
  target.updatedAt = new Date().toISOString();

  const action = wantsPermissions ? 'permissions' : wantsPassword ? 'password' : wantsStatus ? 'status' : 'profile';
  await commit(doc, sha, `docs(admin): update ${target.username} (${action}) by ${actor.username}`);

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
  if (!canTouch(actor, target.permissions)) return fail('不能删除权限高于自己的管理员', 403);

  doc.admins = doc.admins.filter((item) => item.username !== username);
  await commit(doc, sha, `docs(admin): remove admin ${username} by ${actor.username}`);
  return NextResponse.json({ ok: true, username });
}

export async function HEAD() {
  const identity = await getAdminIdentity();
  return new NextResponse(null, { status: identity ? 204 : 401 });
}
