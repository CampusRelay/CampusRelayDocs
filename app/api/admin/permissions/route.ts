import { NextResponse } from 'next/server';
import { getAdminIdentity } from '@/lib/admin-auth';
import { PERMISSIONS } from '@/lib/admin-permissions';

export const runtime = 'nodejs';

export async function GET() {
  const identity = await getAdminIdentity();
  if (!identity) return NextResponse.json({ error: '请先登录管理员' }, { status: 401 });
  return NextResponse.json({ permissions: PERMISSIONS, mine: identity.permissions });
}
