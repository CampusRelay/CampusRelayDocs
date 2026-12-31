import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/admin-auth';
import { filterAudit, loadAudit } from '@/lib/audit-store';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const auth = await requirePermission('audit.view');
  if (auth.response) return auth.response;

  const url = new URL(request.url);
  const action = url.searchParams.get('action') || undefined;
  const actor = url.searchParams.get('actor') || undefined;
  const target = url.searchParams.get('target') || undefined;
  const limit = Number(url.searchParams.get('limit') || 100);

  try {
    const { doc } = await loadAudit();
    return NextResponse.json({
      entries: filterAudit(doc, { action, actor, target, limit }),
      total: doc.entries.length,
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : '读取审计日志失败' }, { status: 502 });
  }
}
