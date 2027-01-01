import { NextResponse, type NextRequest } from 'next/server';
import { ADMIN_COOKIE, adminCookieOptions, clientIp } from '@/lib/admin-auth';
import { bindSsoAccount } from '@/lib/admin-sso';
import { decodePending, SSO_PENDING_COOKIE, ssoPendingCookieOptions } from '@/lib/sso-pending';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 主站已确认身份、但文档站没有绑定关系时：用「账号 + 密码」把两边绑在一起。 */
export async function POST(request: NextRequest) {
  let pending: ReturnType<typeof decodePending> = null;
  try {
    pending = decodePending(request.cookies.get(SSO_PENDING_COOKIE)?.value);
  } catch {
    pending = null;
  }
  if (!pending) {
    return NextResponse.json(
      { error: '绑定已过期，请重新从主站登录', code: 'pending_expired' },
      { status: 400 },
    );
  }

  let payload: { username?: unknown; password?: unknown };
  try {
    payload = (await request.json()) as { username?: unknown; password?: unknown };
  } catch {
    return NextResponse.json({ error: '请求格式不正确', code: 'bad_request' }, { status: 400 });
  }

  const username = typeof payload.username === 'string' ? payload.username : '';
  const password = typeof payload.password === 'string' ? payload.password : '';
  if (!username.trim() || !password) {
    return NextResponse.json({ error: '请输入文档站账号和密码', code: 'missing' }, { status: 400 });
  }

  const ip = await clientIp();
  const result = await bindSsoAccount(pending, { username, password, ip });

  if (!result.ok) {
    return NextResponse.json({ error: result.error, code: result.code }, { status: result.status });
  }

  const response = NextResponse.json({
    ok: true,
    bound: result.bound,
    username: result.identity.username,
    displayName: result.identity.displayName,
    role: result.identity.role,
  });
  response.cookies.set(ADMIN_COOKIE, result.token, adminCookieOptions);
  response.cookies.set(SSO_PENDING_COOKIE, '', { ...ssoPendingCookieOptions, maxAge: 0 });
  return response;
}
