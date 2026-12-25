import { NextResponse } from 'next/server';
import { isAdminAuthenticated } from '@/lib/admin-auth';
import { deleteDoc, getDoc, listDocs, normalizeDocPath, saveDoc } from '@/lib/github-docs';
export const runtime = 'nodejs';

async function authorized() {
  if (!(await isAdminAuthenticated())) return NextResponse.json({ error: '请先登录管理员' }, { status: 401 });
  return null;
}
export async function GET(request: Request) {
  const denied = await authorized(); if (denied) return denied;
  const path = new URL(request.url).searchParams.get('path');
  try { return path ? NextResponse.json(await getDoc(path)) : NextResponse.json({ pages: await listDocs() }); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : '读取文档失败' }, { status: 502 }); }
}
export async function PUT(request: Request) {
  const denied = await authorized(); if (denied) return denied;
  try {
    const data = await request.json();
    const path = normalizeDocPath(String(data.path || ''));
    if (typeof data.content !== 'string' || !data.content.trim()) return NextResponse.json({ error: '内容不能为空' }, { status: 400 });
    const sha = await saveDoc(path, data.content, typeof data.sha === 'string' && data.sha ? data.sha : undefined);
    return NextResponse.json({ ok: true, path, sha });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : '保存失败' }, { status: 502 }); }
}
export async function DELETE(request: Request) {
  const denied = await authorized(); if (denied) return denied;
  try {
    const data = await request.json();
    if (!data.path || !data.sha) return NextResponse.json({ error: '缺少 path 或 sha' }, { status: 400 });
    await deleteDoc(String(data.path), String(data.sha));
    return NextResponse.json({ ok: true });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : '删除失败' }, { status: 502 }); }
}
