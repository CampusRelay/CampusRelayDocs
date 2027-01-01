import { NextResponse } from 'next/server';
import { bootstrapEnabled, getAdminIdentity } from '@/lib/admin-auth';
import { loadAdmins } from '@/lib/admin-store';
import { oauthSettings } from '@/lib/oauth-client';

export const runtime = 'nodejs';

export async function GET() {
  const identity = await getAdminIdentity();
  const { doc } = await loadAdmins().catch(() => ({ doc: { version: 1 as const, admins: [] } }));
  const response = NextResponse.json({
    authenticated: !!identity,
    user: identity,
    // 尚未创建正式账号时，前端提示用环境变量密码登录并先建账号
    needsSetup: doc.admins.length === 0 && bootstrapEnabled(),
    // 配置了 DOCS_OAUTH_CLIENT_ID 才显示「使用主站登录」入口
    ssoEnabled: !!oauthSettings(),
  });
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
