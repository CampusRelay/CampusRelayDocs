import { NextResponse } from 'next/server';
import { buildAuthorizeUrl, callbackUrl, oauthSettings, pkceChallenge, publicOrigin, randomToken } from '@/lib/oauth-client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PRODUCTION = process.env.NODE_ENV === 'production';
/** 只在授权跳转往返期间存在的临时 cookie：state + PKCE verifier。 */
export const SSO_COOKIE = PRODUCTION ? '__Host-campusrelay_docs_sso' : 'campusrelay_docs_sso';

export async function GET(request: Request) {
  const settings = oauthSettings();
  const base = publicOrigin(request);
  if (!settings) return NextResponse.redirect(`${base}/admin?sso_error=disabled`);

  const state = randomToken(24);
  const verifier = randomToken(48);
  const redirectUri = callbackUrl(request, settings);

  const response = NextResponse.redirect(buildAuthorizeUrl(settings, { state, challenge: pkceChallenge(verifier), redirectUri }));
  response.cookies.set(SSO_COOKIE, JSON.stringify({ state, verifier, redirectUri, at: Date.now() }), {
    httpOnly: true,
    sameSite: 'lax',
    secure: PRODUCTION,
    path: '/',
    maxAge: 600,
  });
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
