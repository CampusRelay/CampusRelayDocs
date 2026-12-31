import { NextResponse } from 'next/server';
import { ADMIN_COOKIE, adminCookieOptions, clientIp, login } from '@/lib/admin-auth';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const data = await request.json().catch(() => ({}));
  const username = typeof data.username === 'string' ? data.username.slice(0, 64) : '';
  const password = typeof data.password === 'string' ? data.password.slice(0, 256) : '';

  const result = await login(username, password, await clientIp());
  if (!result.ok) {
    const response = NextResponse.json({ error: result.error }, { status: result.status });
    if (result.retryAfter) response.headers.set('Retry-After', String(result.retryAfter));
    response.headers.set('Cache-Control', 'no-store');
    return response;
  }

  const response = NextResponse.json({ ok: true, user: result.identity });
  response.cookies.set(ADMIN_COOKIE, result.token, adminCookieOptions);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
