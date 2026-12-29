import { NextResponse } from 'next/server';
import {clearSessionCookie, getAdminIdentity } from '@/lib/admin-auth';
import { recordAudit } from '@/lib/audit-store';

export const runtime = 'nodejs';

export async function POST() {
  const identity = await getAdminIdentity();
  if (identity) {
    void recordAudit({
      actor: identity.username,
      actorName: identity.displayName,
      actorRole: identity.bootstrap ? 'super' : identity.role,
      action: 'logout',
      target: identity.username,
      detail: '主动退出登录',
      status: 'ok',
    });
  }
  return clearSessionCookie(NextResponse.json({ ok: true }));
}
