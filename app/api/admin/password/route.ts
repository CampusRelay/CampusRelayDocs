import { NextResponse } from 'next/server';
import {ADMIN_COOKIE, adminCookieOptions, getAdminIdentity } from '@/lib/admin-auth';
import { recordAudit } from '@/lib/audit-store';
import { createSessionToken, hashPassword, validatePassword, verifyPassword } from '@/lib/admin-crypto';
import { findAdmin, loadAdmins, saveAdmins } from '@/lib/admin-store';

export const runtime = 'nodejs';

/** 任何已登录管理员都可以改自己的密码，需要验证原密码。 */
export async function POST(request: Request) {
  const identity = await getAdminIdentity();
  if (!identity) return NextResponse.json({ error: '请先登录管理员' }, { status: 401 });
  if (identity.bootstrap) return NextResponse.json({ error: '请先创建正式管理员账号' }, { status: 403 });

  const data = await request.json().catch(() => ({}));
  const currentPassword = String(data.currentPassword || '');
  const newPassword = String(data.newPassword || '');
  const passwordError = validatePassword(newPassword);
  if (passwordError) return NextResponse.json({ error: passwordError }, { status: 400 });

  const { doc, sha } = await loadAdmins(true);
  const account = findAdmin(doc, identity.username);
  if (!account) return NextResponse.json({ error: '账号不存在' }, { status: 404 });
  if (!verifyPassword(currentPassword, account.passwordHash)) {
    return NextResponse.json({ error: '原密码不正确' }, { status: 401 });
  }

  account.passwordHash = hashPassword(newPassword);
  account.sessionVersion = (account.sessionVersion || 1) + 1;
  account.updatedAt = new Date().toISOString();
  await saveAdmins(doc, sha, `docs(admin): change own password by ${account.username}`);
  void recordAudit({
    actor: account.username,
    actorName: account.displayName,
    actorRole: account.role,
    action: 'admin.password',
    target: account.username,
    detail: '修改自己的密码，其他设备登录已失效',
    status: 'ok',
  });

  const response = NextResponse.json({ ok: true, message: '密码已更新，其他设备上的登录已失效' });
  response.cookies.set(ADMIN_COOKIE, createSessionToken({
    username: account.username,
    sessionVersion: account.sessionVersion,
    bootstrap: false,
    expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
  }), adminCookieOptions);
  return response;
}
