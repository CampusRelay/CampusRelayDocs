import { NextResponse } from 'next/server';
import { ADMIN_COOKIE, adminCookieOptions, clientIp, login } from '@/lib/admin-auth';
import { recordAudit } from '@/lib/audit-store';

export const runtime = 'nodejs';

/**
 * 只在真的值得留痕时才写审计，避免有人刷登录接口把仓库写满、顺带触发一轮部署：
 * - 同一账号 + IP 连续失败第 3 次起记一条 login.fail；
 * - 只有「刚好进入锁定状态」的那一次记 login.blocked，锁定期间的后续请求不再重复写。
 */
const AUDIT_FAILURE_THRESHOLD = 3;

export async function POST(request: Request) {
  const data = await request.json().catch(() => ({}));
  const username = typeof data.username === 'string' ? data.username.slice(0, 64) : '';
  const password = typeof data.password === 'string' ? data.password.slice(0, 256) : '';
  const ip = await clientIp();

  const result = await login(username, password, ip);
  if (!result.ok) {
    const response = NextResponse.json({ error: result.error }, { status: result.status });
    if (result.retryAfter) response.headers.set('Retry-After', String(result.retryAfter));
    response.headers.set('Cache-Control', 'no-store');

    const justLocked = !!result.justLocked;
    const repeated = !justLocked && (result.failures ?? 0) >= AUDIT_FAILURE_THRESHOLD && !result.retryAfter;
    if (justLocked || repeated) {
      void recordAudit({
        actor: username.trim().toLowerCase() || 'anonymous',
        actorName: username.trim().toLowerCase() || 'anonymous',
        actorRole: '',
        action: justLocked ? 'login.blocked' : 'login.fail',
        target: username.trim().toLowerCase(),
        detail: justLocked ? `连续失败触发锁定：${result.error}` : `连续失败 ${result.failures} 次：${result.error}`,
        status: 'fail',
      });
    }
    return response;
  }

  void recordAudit({
    actor: result.identity.username,
    actorName: result.identity.displayName,
    actorRole: result.identity.bootstrap ? 'super' : result.identity.role,
    action: 'login',
    target: result.identity.username,
    detail: result.identity.bootstrap ? '环境变量密码登录（尚未建账号）' : '账号密码登录',
    status: 'ok',
  });

  const response = NextResponse.json({ ok: true, user: result.identity });
  response.cookies.set(ADMIN_COOKIE, result.token, adminCookieOptions);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
