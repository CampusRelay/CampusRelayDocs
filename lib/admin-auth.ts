import { createHmac, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';

export const ADMIN_COOKIE = 'campusrelay_docs_admin';
const MAX_AGE = 60 * 60 * 24 * 7;

function secret(): string {
  return process.env.DOCS_SESSION_SECRET || '';
}
function sign(value: string): string {
  return createHmac('sha256', secret()).update(value).digest('hex');
}
export function createSessionToken(): string {
  const value = String(Date.now() + MAX_AGE * 1000);
  return value + '.' + sign(value);
}
export function verifySessionToken(token: string | undefined): boolean {
  if (!token || !secret()) return false;
  const [value, sig] = token.split('.');
  if (!value || !sig || Number(value) < Date.now()) return false;
  const expected = sign(value);
  if (expected.length !== sig.length) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(sig));
}
export function checkAdminPassword(password: string): boolean {
  const expected = process.env.DOCS_ADMIN_PASSWORD || '';
  if (!expected || !password) return false;
  const a = Buffer.from(password); const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
export async function isAdminAuthenticated(): Promise<boolean> {
  const store = await cookies();
  return verifySessionToken(store.get(ADMIN_COOKIE)?.value);
}
export const adminCookieOptions = { httpOnly: true, sameSite: 'lax' as const, secure: true, path: '/', maxAge: MAX_AGE };
