export type AdminRole = 'super' | 'admin';

export interface PermissionInfo {
  key: string;
  label: string;
  description: string;
}

/** 后台可授予的能力清单，顺序即前端展示顺序。 */
export const PERMISSIONS: PermissionInfo[] = [
  { key: 'docs.edit', label: '编辑文档', description: '新建、修改、删除 content/docs 下的文档并发布' },
  { key: 'admin.manage', label: '管理管理员', description: '查看管理员列表，创建与停用普通管理员' },
  { key: 'admin.grant', label: '授予权限', description: '修改管理员权限、重置密码、启用或停用账号' },
];

export const ALL_PERMISSIONS: string[] = PERMISSIONS.map((item) => item.key);

/** 普通管理员创建时的默认能力：只能改文档，不能碰账号。 */
export const DEFAULT_ADMIN_PERMISSIONS: string[] = ['docs.edit'];

export function isKnownPermission(value: string): boolean {
  return ALL_PERMISSIONS.includes(value);
}

export function normalizePermissions(input: unknown, role: AdminRole): string[] {
  if (role === 'super') return [...ALL_PERMISSIONS];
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
