import { NextResponse } from 'next/server';
import { requireAnyPermission, requirePermission } from '@/lib/admin-auth';
import { deleteDoc, getDoc, listDocs, normalizeDocPath, saveDoc } from '@/lib/github-docs';
export const runtime = 'nodejs';

/** 读文档：编辑、提交审核、审核三种账号都需要读全文。 */
async function canRead() {
  const auth = await requireAnyPermission(['docs.edit', 'docs.submit', 'review.approve']);
  return auth.response ?? null;
}
export async function GET(request: Request) {
  const denied = await canRead(); if (denied) return denied;
  const path = new URL(request.url).searchParams.get('path');
  try { return path ? NextResponse.json(await getDoc(path)) : NextResponse.json(await listDocs()); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : '读取文档失败' }, { status: 502 }); }
}
export async function PUT(request: Request) {
  const auth = await requirePermission('docs.edit');
  if (auth.response) {
    // 普通成员没有直接发布权，给一句明确的下一步
    if (auth.response.status === 403) return NextResponse.json({ error: '当前账号没有直接发布权限，请用「提交待审核」让管理员审核' }, { status: 403 });
    return auth.response;
  }
  try {
    const data = await request.json();
    const path = normalizeDocPath(String(data.path || ''));
    if (typeof data.content !== 'string' || !data.content.trim()) return NextResponse.json({ error: '内容不能为空' }, { status: 400 });
    const sha = await saveDoc(path, data.content, typeof data.sha === 'string' && data.sha ? data.sha : undefined);
    return NextResponse.json({ ok: true, path, sha });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : '保存失败' }, { status: 502 }); }
}
export async function DELETE(request: Request) {
  const auth = await requirePermission('docs.edit');
  if (auth.response) {
    if (auth.response.status === 403) return NextResponse.json({ error: '当前账号没有直接删除权限，请提交删除申请走审核' }, { status: 403 });
    return auth.response;
  }
  try {
    const data = await request.json();
    if (!data.path || !data.sha) return NextResponse.json({ error: '缺少 path 或 sha' }, { status: 400 });
    await deleteDoc(String(data.path), String(data.sha));
    return NextResponse.json({ ok: true });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : '删除失败' }, { status: 502 }); }
}
