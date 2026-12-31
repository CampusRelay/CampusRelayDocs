import { NextResponse } from 'next/server';
import { getAdminIdentity, requirePermission, type AdminIdentity } from '@/lib/admin-auth';
import { hasPermission } from '@/lib/admin-permissions';
import { commitFiles, deleteDoc, DocCommitConflictError, getBranchHeadSha, getDoc, normalizeDocPath, saveDoc } from '@/lib/github-docs';
import {
  findReview,
  loadReviews,
  newReviewId,
  publicReview,
  REVIEW_STORE_PATH,
  reviewsStoreIsFile,
  saveReviews,
  serializeReviews,
  type ReviewAction,
  type ReviewItem,
} from '@/lib/review-store';

export const runtime = 'nodejs';

function fail(error: string, status = 400) {
  return NextResponse.json({ error }, { status });
}

function titleOf(path: string): string {
  return path.split('/').pop()!.replace(/\.mdx$/, '');
}

/** 读当前文档内容：只有「文件不存在」才算 null，其他 GitHub 错误照常抛出，避免把故障误判成文档被删。 */
async function fetchCurrent(path: string): Promise<{ content: string; sha: string } | null> {
  try {
    return await getDoc(path);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (/GitHub API 404/.test(message)) return null;
    throw error;
  }
}

/** 成员只能看自己的提交；有审核权限的人能看全部。 */
function canSeeAll(identity: AdminIdentity): boolean {
  return hasPermission(identity.permissions, 'review.approve') || identity.role === 'super';
}

export async function GET(request: Request) {
  const identity = await getAdminIdentity();
  if (!identity) return fail('请先登录', 401);
  const canReview = canSeeAll(identity);
  if (!canReview && !hasPermission(identity.permissions, 'docs.submit')) return fail('当前账号没有该操作权限', 403);

  const url = new URL(request.url);
  const id = url.searchParams.get('id') || '';
  const onlyPending = url.searchParams.get('status') === 'pending';

  try {
    const { doc } = await loadReviews();
    const visible = canReview ? doc.items : doc.items.filter((item) => item.author === identity.username);

    if (id) {
      const item = visible.find((entry) => entry.id === id);
      if (!item) return fail('审核记录不存在', 404);
      const currentDoc = await fetchCurrent(item.path);
      const original = currentDoc?.content || '';
      return NextResponse.json({ review: { ...publicReview(item), content: item.content, baseSha: item.baseSha }, original });
    }

    const list = (onlyPending ? visible.filter((item) => item.status === 'pending') : visible).sort(
      (a, b) => b.createdAt.localeCompare(a.createdAt),
    );
    return NextResponse.json({
      reviews: list.map(publicReview),
      pending: visible.filter((item) => item.status === 'pending').length,
      mine: identity.username,
      canReview,
    });
  } catch (error) {
    return fail(error instanceof Error ? error.message : '读取审核队列失败', 502);
  }
}

export async function POST(request: Request) {
  const auth = await requirePermission('docs.submit');
  if (auth.response) return auth.response;
  const identity = auth.identity;

  const data = await request.json().catch(() => ({}));
  let path: string;
  try {
    path = normalizeDocPath(String(data.path || ''));
  } catch (error) {
    return fail(error instanceof Error ? error.message : '文档路径不合法');
  }
  const action: ReviewAction = data.action === 'create' || data.action === 'delete' ? data.action : 'update';
  const content = typeof data.content === 'string' ? data.content : '';
  if (action !== 'delete' && !content.trim()) return fail('内容不能为空');
  if (content.length > 400_000) return fail('内容太长，请拆分为多篇文档');

  try {
    const { doc, sha } = await loadReviews();
    const duplicate = doc.items.find(
      (item) => item.status === 'pending' && item.path === path && item.author === identity.username,
    );
    if (duplicate) return fail('这篇文档你已经提交过一次，正在等待审核；可以撤回后再提交', 409);

    const now = new Date().toISOString();
    const item: ReviewItem = {
      id: newReviewId(),
      path,
      title: titleOf(path),
      action,
      content: action === 'delete' ? '' : content,
      baseSha: typeof data.sha === 'string' && data.sha ? data.sha : null,
      author: identity.username,
      authorName: identity.displayName,
      createdAt: now,
      status: 'pending',
    };
    doc.items.unshift(item);
    // 只保留最近 200 条，避免仓库文件无限增长
    doc.items = doc.items.slice(0, 200);
    await saveReviews(doc, sha, `docs(review): submit ${path} by ${identity.username}`);

    return NextResponse.json({ ok: true, review: publicReview(item) }, { status: 201 });
  } catch (error) {
    return fail(error instanceof Error ? error.message : '提交失败', 502);
  }
}

export async function PATCH(request: Request) {
  const auth = await requirePermission('review.approve');
  if (auth.response) return auth.response;
  const reviewer = auth.identity;

  const data = await request.json().catch(() => ({}));
  const id = String(data.id || '');
  const decision = data.decision === 'approved' ? 'approved' : data.decision === 'rejected' ? 'rejected' : '';
  const note = typeof data.note === 'string' ? data.note.trim().slice(0, 500) : '';
  if (!id) return fail('缺少审核记录 id');
  if (!decision) return fail('decision 只能是 approved 或 rejected');

  try {
    // 先记住读取基线时的分支 HEAD：文档 sha 校验和最终提交都以它为前置条件，
    // 期间有人推了新提交就整体失败，不会用旧内容覆盖别人的修改。
    const baselineHead = await getBranchHeadSha();
    const { doc, sha } = await loadReviews();
    const item = findReview(doc, id);
    if (!item) return fail('审核记录不存在', 404);
    if (item.status !== 'pending') return fail('这条提交已经处理过了', 409);
    if (item.author === reviewer.username) return fail('不能审核自己提交的改动', 403);

    const now = new Date().toISOString();

    if (decision === 'approved') {
      if (!hasPermission(reviewer.permissions, 'docs.edit')) {
        return fail('审核通过会把改动直接发布到 main，需要「编辑文档」权限', 403);
      }

      const current = await fetchCurrent(item.path);

      // 提交之后再核对一次：作者提交时记录的 baseSha 与仓库当前 sha 不一致，
      // 说明这期间有人改过同一篇文档，直接写入会把别人的修改静默覆盖掉。
      if (item.baseSha && current && current.sha !== item.baseSha) {
        return fail('这篇文档在你提交之后又被别人修改过，请让作者基于最新版本重新提交，不要直接通过', 409);
      }

      let docChange: { path: string; content: string | null } | null = null;

      if (item.action === 'delete') {
        if (!current) return fail('这篇文档已经不在仓库里了，直接驳回即可', 409);
        docChange = { path: item.path, content: null };
        item.resultSha = null;
      } else if (item.action === 'create') {
        if (current) return fail('目标路径已经有同名文档，请驳回后让作者修改，或改用修改提交', 409);
        docChange = { path: item.path, content: item.content };
      } else {
        if (!current) return fail('这篇文档在仓库里已经不存在了，请驳回这条提交', 409);
        if (current.content !== item.content) docChange = { path: item.path, content: item.content };
      }

      item.status = 'approved';
      item.reviewedBy = reviewer.username;
      item.reviewedName = reviewer.displayName;
      item.reviewedAt = now;
      if (note) item.note = note;

      const message = `docs(review): ${decision} ${item.path} by ${reviewer.username}`;

      if (reviewsStoreIsFile()) {
        // 本地调试：文档仍然走 GitHub，审核队列在本地文件，做不到同一提交
        if (docChange) {
          if (docChange.content === null) {
            const latest = await fetchCurrent(item.path);
            if (latest) await deleteDoc(item.path, latest.sha);
          } else {
            item.resultSha = await saveDoc(item.path, docChange.content, current?.sha);
          }
        } else if (current) {
          item.resultSha = current.sha;
        }
        await saveReviews(doc, sha, message);
      } else {
        // 文档内容 + 审核状态放进同一个提交：要么都写入，要么都不写入
        const changes = [...(docChange ? [docChange] : []), { path: REVIEW_STORE_PATH, content: serializeReviews(doc) }];
        const result = await commitFiles(changes, message, { expectedHeadSha: baselineHead });
        if (docChange) item.resultSha = item.action === 'delete' ? null : result.blobs[docChange.path] ?? null;
        else if (current) item.resultSha = current.sha;
      }

      return NextResponse.json({ ok: true, review: publicReview(item) });
    }

    item.status = 'rejected';
    item.reviewedBy = reviewer.username;
    item.reviewedName = reviewer.displayName;
    item.reviewedAt = now;
    if (note) item.note = note;

    await saveReviews(doc, sha, `docs(review): ${decision} ${item.path} by ${reviewer.username}`);
    return NextResponse.json({ ok: true, review: publicReview(item) });
  } catch (error) {
    if (error instanceof DocCommitConflictError) return fail(error.message, 409);
    return fail(error instanceof Error ? error.message : '审核处理失败', 502);
  }
}

export async function DELETE(request: Request) {
  const identity = await getAdminIdentity();
  if (!identity) return fail('请先登录', 401);

  const id = (new URL(request.url).searchParams.get('id') || '').trim();
  if (!id) return fail('缺少 id');

  try {
    const { doc, sha } = await loadReviews();
    const item = findReview(doc, id);
    if (!item) return fail('审核记录不存在', 404);
    const own = item.author === identity.username;
    if (!own && !hasPermission(identity.permissions, 'review.approve')) return fail('只能撤回自己的提交', 403);
    if (item.status !== 'pending') return fail('只有待审核的提交可以撤回', 409);

    item.status = 'withdrawn';
    item.reviewedBy = identity.username;
    item.reviewedName = identity.displayName;
    item.reviewedAt = new Date().toISOString();
    await saveReviews(doc, sha, `docs(review): withdraw ${item.path} by ${identity.username}`);
    return NextResponse.json({ ok: true, review: publicReview(item) });
  } catch (error) {
    return fail(error instanceof Error ? error.message : '撤回失败', 502);
  }
}
