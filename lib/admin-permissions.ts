export type AdminRole = 'super' | 'admin' | 'member';

export interface PermissionInfo {
  key: string;
  label: string;
  description: string;
}

/** 后台可授予的能力清单，顺序即前端展示顺序。 */
export const PERMISSIONS: PermissionInfo[] = [
  { key: 'docs.edit', label: '编辑文档', description: '新建、修改、删除 content/docs 下的文档并直接发布' },
  { key: 'docs.submit', label: '提交修改', description: '新建、修改、删除文档，但改动进入待审核队列，审核通过才发布' },
  { key: 'docs.rollback', label: '回滚版本', description: '查看文档历史版本，把文档恢复到任意一版（会生成一条新提交）' },
  { key: 'review.approve', label: '审核改动', description: '查看待审核的文档改动，通过与驳回并填写审核意见' },
  { key: 'audit.view', label: '查看审计', description: '查看登录、发布、回滚、账号变更等操作记录' },
  { key: 'admin.manage', label: '管理成员', description: '查看账号列表，创建与停用普通管理员和普通成员' },
  { key: 'admin.grant', label: '授予权限', description: '修改管理员权限、重置密码、启用或停用账号' },
];

export const ALL_PERMISSIONS: string[] = PERMISSIONS.map((item) => item.key);

/** 普通管理员创建时的默认能力：能改文档、能回滚，不能碰账号。 */
export const DEFAULT_ADMIN_PERMISSIONS: string[] = ['docs.edit', 'docs.rollback'];

/** 普通成员的固定能力：只能提交改动，必须等审核。 */
export const DEFAULT_MEMBER_PERMISSIONS: string[] = ['docs.submit'];

/** 角色等级，数字越大权限越高；用于「不能管理比自己高的账号」。 */
const ROLE_RANK: Record<AdminRole, number> = { member: 1, admin: 2, super: 3 };

export function roleRank(role: AdminRole): number {
  return ROLE_RANK[role] ?? 0;
}

export function roleLabel(role: AdminRole): string {
  return role === 'super' ? '超级管理员' : role === 'admin' ? '普通管理员' : '普通成员';
}

export function isKnownPermission(value: string): boolean {
  return ALL_PERMISSIONS.includes(value);
}

/** 成员能力固定；超管隐含全部；其余按勾选清洗。 */
export function normalizePermissions(input: unknown, role: AdminRole): string[] {
  if (role === 'super') return [...ALL_PERMISSIONS];
  if (role === 'member') return [...DEFAULT_MEMBER_PERMISSIONS];
  if (!Array.isArray(input)) return [];
  const picked = new Set(input.filter((value): value is string => typeof value === 'string' && isKnownPermission(value)));
  return ALL_PERMISSIONS.filter((key) => picked.has(key));
}

export function hasPermission(permissions: string[], key: string): boolean {
  return permissions.includes(key);
}

/** 子集判断：普通管理员只能授予自己已有的能力，避免越权提权。 */
export function isSubsetOf(child: string[], parent: string[]): boolean {
  return child.every((key) => parent.includes(key));
}

export function permissionLabel(key: string): string {
  return PERMISSIONS.find((item) => item.key === key)?.label || key;
}

export function missingPermissions(actor: string[], wanted: string[]): string[] {
  return wanted.filter((key) => !actor.includes(key));
}
