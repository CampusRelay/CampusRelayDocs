import { createHash, randomBytes } from 'node:crypto';

/**
 * 文档站作为 OAuth 客户端接 CampusRelay 主站（cr.orlyn.top）的单点登录。
 *
 * 授权码 + PKCE(S256)，客户端可选机密（配了 secret 就走 confidential 流程）。
 * 主站那边的端点、scope 见 CampusRelayServer 的「OAuth 授权中心」文档：
 * `/oauth/authorize`、`/oauth/token`、`/oauth/userinfo`。
 *
 * 全部配置来自环境变量；只要缺 `DOCS_OAUTH_CLIENT_ID` 就视为未开启，
 * 登录页不显示入口、接口直接拒绝。
 */

export interface OAuthSettings {
  clientId: string;
  clientSecret: string;
  issuer: string;
  authorizeUrl: string;
  tokenUrl: string;
  userinfoUrl: string;
  scope: string;
  /** 固定回跳地址；留空时按请求的 host 推导（反代会把 Host 带过来）。 */
  redirectUri: string;
}

function trimSlash(value: string): string {
  return value.replace(/\/+$/, '');
}

export function oauthSettings(): OAuthSettings | null {
  const clientId = (process.env.DOCS_OAUTH_CLIENT_ID || '').trim();
  if (!clientId) return null;
  const issuer = trimSlash((process.env.DOCS_OAUTH_ISSUER || 'https://cr.orlyn.top').trim());
  return {
    clientId,
    clientSecret: (process.env.DOCS_OAUTH_CLIENT_SECRET || '').trim(),
    issuer,
    authorizeUrl: (process.env.DOCS_OAUTH_AUTHORIZE_URL || issuer + '/oauth/authorize').trim(),
    tokenUrl: (process.env.DOCS_OAUTH_TOKEN_URL || issuer + '/oauth/token').trim(),
    userinfoUrl: (process.env.DOCS_OAUTH_USERINFO_URL || issuer + '/oauth/userinfo').trim(),
    scope: (process.env.DOCS_OAUTH_SCOPE || 'openid profile.read').trim(),
    redirectUri: (process.env.DOCS_OAUTH_REDIRECT_URI || '').trim(),
  };
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

/** 站点对外的基地址：优先环境变量，其次反代带来的 Host / X-Forwarded-*。 */
export function publicOrigin(request: Request, explicit?: string): string {
  if (explicit) return trimSlash(explicit);
  const configured = (process.env.DOCS_PUBLIC_URL || '').trim();
  if (configured) return trimSlash(configured);
  const url = new URL(request.url);
  const forwardedHost = request.headers.get('x-forwarded-host');
  const host = forwardedHost || request.headers.get('host') || url.host;
  const proto = request.headers.get('x-forwarded-proto') || url.protocol.replace(':', '');
  return `${proto}://${host}`;
}

export function callbackUrl(request: Request, settings: OAuthSettings): string {
  return settings.redirectUri || publicOrigin(request) + '/api/admin/oauth/callback';
}

export function buildAuthorizeUrl(settings: OAuthSettings, params: { state: string; challenge: string; redirectUri: string }): string {
  const url = new URL(settings.authorizeUrl);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', settings.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('scope', settings.scope);
  url.searchParams.set('state', params.state);
  url.searchParams.set('code_challenge', params.challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

export interface TokenResponse {
  access_token: string;
  token_type?: string;
  scope?: string;
  expires_in?: number;
}

export interface SsoProfile {
  sub: string;
  username: string;
  displayName: string;
  role: string;
  schoolName: string;
  isPlatformAdmin: boolean;
}

export class SsoError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
  }
}

/** 换取令牌：授权码 + PKCE；confidential 客户端额外带上 client_secret。 */
export async function exchangeCode(settings: OAuthSettings, params: { code: string; verifier: string; redirectUri: string }): Promise<TokenResponse> {
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code: params.code,
    redirect_uri: params.redirectUri,
    client_id: settings.clientId,
    code_verifier: params.verifier,
  });
  if (settings.clientSecret) form.set('client_secret', settings.clientSecret);

  const response = await fetch(settings.tokenUrl, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
    cache: 'no-store',
  });
  const text = await response.text();
  if (!response.ok) throw new SsoError('主站拒绝了这次授权（' + response.status + '）', 'token_failed');
  const data = JSON.parse(text || '{}') as Partial<TokenResponse> & { error?: string; error_description?: string };
  if (!data.access_token) {
    throw new SsoError('主站返回的令牌无效：' + (data.error_description || data.error || 'unknown'), 'token_failed');
  }
  return data as TokenResponse;
}

/** 用 access token 读主站账号信息（scope 需要 profile.read）。 */
export async function fetchProfile(settings: OAuthSettings, accessToken: string): Promise<SsoProfile> {
  const response = await fetch(settings.userinfoUrl, {
    headers: { Accept: 'application/json', Authorization: 'Bearer ' + accessToken },
    cache: 'no-store',
  });
  if (!response.ok) throw new SsoError('读取主站账号信息失败（' + response.status + '）', 'userinfo_failed');
  const data = (await response.json()) as Record<string, unknown>;
  const sub = String(data.sub || data.user_id || '');
  const username = String(data.username || '');
  if (!sub || !username) throw new SsoError('主站账号信息缺少 sub / username', 'userinfo_invalid');
  return {
    sub,
    username,
    displayName: String(data.display_name || data.username || username),
    role: String(data.role || ''),
    schoolName: String(data.school_name || ''),
    isPlatformAdmin: data.is_platform_admin === true,
  };
}
