import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * 公开仓库里的敏感数据（管理员账号、密码哈希、审核队列）只以密文形式提交。
 *
 * 密钥来源（按优先级）：
 * 1. DOCS_STORE_KEY：base64 的 32 字节密钥，推荐在生产环境单独配置；
 * 2. 从 DOCS_SESSION_SECRET 派生（同一条会话签名密钥，不会额外落盘）。
 *
 * 都不存在时拒绝写入：宁可报错，也不把明文哈希提交到公开仓库。
 */

const SEALED_VERSION = 'sealed-v1';
const MARK = 'cr-docs-store';

export interface SealedPayload {
  format: typeof SEALED_VERSION;
  iv: string;
  tag: string;
  data: string;
}

export function storeKey(): Buffer | null {
  const raw = (process.env.DOCS_STORE_KEY || '').trim();
  if (raw) {
    const decoded = Buffer.from(raw, 'base64');
    if (decoded.length === 32) return decoded;
    return createHash('sha256').update(raw).digest();
  }
  const sessionSecret = (process.env.DOCS_SESSION_SECRET || '').trim();
  if (!sessionSecret) return null;
  return createHash('sha256').update(MARK + '|' + sessionSecret).digest();
}

export function isSealed(value: unknown): value is SealedPayload {
  const item = value as SealedPayload | null;
  return !!item && item.format === SEALED_VERSION && typeof item.iv === 'string' && typeof item.tag === 'string' && typeof item.data === 'string';
}

/** 把对象序列化成密文包装后的 JSON 文本。 */
export function sealJson(value: unknown, aad = ''): string {
  const key = storeKey();
  if (!key) throw new Error('未配置 DOCS_STORE_KEY 或 DOCS_SESSION_SECRET，拒绝把明文数据写入公开仓库');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(MARK + '|' + aad, 'utf8'));
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  const payload: SealedPayload = {
    format: SEALED_VERSION,
    iv: iv.toString('base64url'),
    tag: cipher.getAuthTag().toString('base64url'),
    data: data.toString('base64url'),
  };
  return JSON.stringify(payload, null, 2) + '\n';
}

/**
 * 解封：密文走 AES-GCM 解密；遇到历史明文（升级前提交的 JSON）照常解析，
 * 下一次写入会自动变成密文。
 */
export function openJson(text: string, aad = ''): unknown {
  const parsed = text.trim() ? JSON.parse(text) : {};
  if (!isSealed(parsed)) return parsed;

  const key = storeKey();
  if (!key) throw new Error('数据已加密，但当前环境缺少 DOCS_STORE_KEY / DOCS_SESSION_SECRET');
  const iv = Buffer.from(parsed.iv, 'base64url');
  const tag = Buffer.from(parsed.tag, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(MARK + '|' + aad, 'utf8'));
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(Buffer.from(parsed.data, 'base64url')), decipher.final()]);
  return JSON.parse(plain.toString('utf8'));
}

/** 常量时间比较两个字符串，用于密钥类校验。 */
export function safeEqual(a: string, b: string): boolean {
  const left = createHash('sha256').update(a).digest();
  const right = createHash('sha256').update(b).digest();
  return timingSafeEqual(left, right);
}
