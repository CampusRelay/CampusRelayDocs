import { NextResponse } from 'next/server';
import { ADMIN_COOKIE, adminCookieOptions } from '@/lib/admin-auth';
import { ssoGate } from '@/lib/admin-sso';
import { exchangeCode, fetchProfile, oauthSettings, publicOrigin, SsoError } from '@/lib/oauth-client';
import { SSO_PENDING_COOKIE, encodePending, ssoPendingCookieOptions } from '@/lib/sso-pending';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PRODUCTION = process.env.NODE_ENV === 'production';
const SSO_COOKIE = PRODUCTION ? '__Host-campusrelay_docs_sso' : 'campusrelay_docs_sso';

interface PendingState {
  state: string;
  verifier: string;
  redirectUri: string;
}

function redirectTo(request: Request, query: string) {
  return NextResponse.redirect(`${publicOrigin(request)}/admin?${query}`);
}

/** 主站跳回来的入口：校验 state → 换令牌 → 读账号 → 映射成文档站会话。 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const settings = oauthSettings();
  if (!settings) return redirectTo(request, 'sso_error=disabled');

  // 用户在主站点了「拒绝」
  if (url.searchParams.get('error')) {
    return redirectTo(request, 'sso_error=denied');
  }

  const code = url.searchParams.get('code') || '';
  const state = url.searchParams.get('state') || '';
  if (!code || !state) return redirectTo(request, 'sso_error=state');

  let pending: PendingState | null = null;
  try {
    const raw = request.headers.get('cookie') || '';
    const match = raw.match(new RegExp('(?:^|; )' + SSO_COOKIE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '=([^;]*)'));
    if (match) pending = JSON.parse(decodeURIComponent(match[1])) as PendingState;
  } catch {
    pending = null;
  }
  // state 必须是本次发起、且 10 分钟内有效的，防 CSRF / 登录劫持
  if (!pending || pending.state !== state) return redirectTo(request, 'sso_error=state');

  try {
    const token = await exchangeCode(settings, { code, verifier: pending.verifier, redirectUri: pending.redirectUri });
    const profile = await fetchProfile(settings, token.access_token);
    const gate = await ssoGate(profile);
    if (gate.kind === 'error') return redirectTo(request, 'sso_error=' + encodeURIComponent(gate.failure.code));

    if (gate.kind === 'bind') {
      // 主站身份有效但还没绑定：把身份签进短时 cookie，回登录页用「账号 + 密码」绑定
      const response = redirectTo(request, 'sso_bind=1');
      response.cookies.set(SSO_PENDING_COOKIE, encodePending(profile), ssoPendingCookieOptions);
      response.cookies.set(SSO_COOKIE, '', { ...adminCookieOptions, maxAge: 0 });
      response.headers.set('Cache-Control', 'no-store');
      return response;
    }

    const response = redirectTo(request, 'sso_ok=1');
    response.cookies.set(ADMIN_COOKIE, gate.result.token, adminCookieOptions);
    response.cookies.set(SSO_COOKIE, '', { ...adminCookieOptions, maxAge: 0 });
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch (error) {
    const reason = error instanceof SsoError ? error.code : 'unknown';
    return redirectTo(request, 'sso_error=' + encodeURIComponent(reason));
  }
}
