import { NextResponse } from 'next/server';
import {requirePermission, type AdminIdentity } from '@/lib/admin-auth';
import { recordAudit } from '@/lib/audit-store';
import { listDocHistory, readDocVersion, restoreDocVersion } from '@/lib/doc-history';
import { getDoc, normalizeDocPath } from '@/lib/github-docs';

export const runtime = 'nodejs';

function fail(error: string, status = 400) {
  return NextResponse.json({ error }, { status });
}

function roleOf(identity: AdminIdentity) {
  return identity.bootstrap ? 'super' : identity.role;
}

/** 看历史：能编辑文档或能回滚的人都能看。 */
export async function GET(request: Request) {
  const auth = await requirePermission('docs.edit');
  if (auth.response) return auth.response;

  const url = new URL(request.url);
  let path: string;
  try {
    path = normalizeDocPath(url.searchParams.get('path') || '');
  } catch (error) {
    return fail(error instanceof Error ? error.message : '文档路径不合法');
  }
  const ref = (url.searchParams.get('ref') || '').trim();

  try {
    if (ref) {
      // 取某一版的快照，用于预览与 diff
      const version = await readDocVersion(path, ref);
      if (!version) return fail('这个提交里没有该文档', 404);
      return NextResponse.json({ path, ref, content: version.content });
    }

    const commits = await listDocHistory(path);
    let current: { content: string; sha: string } | null = null;
    try {
      const doc = await getDoc(path);
      current = { content: doc.content, sha: doc.sha };
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (!/GitHub API 404/.test(message)) throw error;
    }
    return NextResponse.json({ path, commits, current });
  } catch (error) {
    return fail(error instanceof Error ? error.message : '读取历史失败', 502);
  }
}

/** 回滚到指定版本：写入旧内容，产生一条新提交（历史只增不改）。 */
export async function POST(request: Request) {
  const auth = await requirePermission('docs.rollback');
  if (auth.response) return auth.response;
  const identity = auth.identity;

  const data = await request.json().catch(() => ({}));
  let path: string;
  try {
    path = normalizeDocPath(String(data.path || ''));
  } catch (error) {
    return fail(error instanceof Error ? error.message : '文档路径不合法');
  }
  const ref = String(data.ref || '').trim();
  if (!/^[0-9a-f]{7,40}$/i.test(ref)) return fail('请提供合法的提交 sha');

  try {
    const result = await restoreDocVersion(path, ref, identity.username);
    void recordAudit({
      actor: identity.username,
      actorName: identity.displayName,
      actorRole: roleOf(identity),
      action: 'doc.restore',
      target: path,
      detail: `回滚到 ${result.restoredFrom}`,
      status: 'ok',
      meta: { ref, sha: result.sha },
    });
    return NextResponse.json({ ok: true, path, sha: result.sha, content: result.content, restoredFrom: result.restoredFrom });
  } catch (error) {
    const message = error instanceof Error ? error.message : '回滚失败';
    void recordAudit({
      actor: identity.username,
      actorName: identity.displayName,
      actorRole: roleOf(identity),
      action: 'doc.restore',
      target: path,
      detail: message,
      status: 'fail',
      meta: { ref },
    });
    return fail(message, 502);
  }
}
