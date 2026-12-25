import { NextResponse } from 'next/server';
import { ADMIN_COOKIE, adminCookieOptions, checkAdminPassword, createSessionToken } from '@/lib/admin-auth';
export async function POST(request: Request) {
  const data = await request.json().catch(() => ({}));
  const password = typeof data.password === 'string' ? data.password : '';
  if (!process.env.DOCS_ADMIN_PASSWORD) return NextResponse.json({ error: '管理员密码尚未配置' }, { status: 503 });
  if (!checkAdminPassword(password)) return NextResponse.json({ error: '密码不正确' }, { status: 401 });
  const response = NextResponse.json({ ok: true });
  response.cookies.set(ADMIN_COOKIE, createSessionToken(), adminCookieOptions);
  return response;
}
