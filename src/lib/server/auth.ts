import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
export const COOKIE = '__Host-grocyflow';
export const SESSION_SECONDS = 30 * 24 * 60 * 60;
export function equal(a: string, b: string) {
  return timingSafeEqual(
    createHash('sha256').update(a).digest(),
    createHash('sha256').update(b).digest(),
  );
}
export function sign(value: string, secret: string) {
  return createHmac('sha256', secret).update(value).digest('base64url');
}
export function issueSession(secret: string, now = Date.now()) {
  const payload = `${Math.floor(now / 1000) + SESSION_SECONDS}.${randomBytes(24).toString('base64url')}`;
  return `${payload}.${sign(payload, secret)}`;
}
const revoked = new Map<string, number>();
export function revokeSession(token: string, now = Date.now()) {
  for (const [key, until] of revoked) if (until <= now) revoked.delete(key);
  revoked.set(token, now + SESSION_SECONDS * 1000);
}
export function verifySession(
  token: string | undefined,
  secret: string,
  now = Date.now(),
) {
  if (!token || token.length > 200 || revoked.has(token)) return false;
  const parts = token.split('.');
  if (
    parts.length !== 3 ||
    !/^\d+$/.test(parts[0]) ||
    !/^[\w-]{32}$/.test(parts[1])
  )
    return false;
  const expiration = Number(parts[0]) * 1000;
  return (
    expiration > now &&
    expiration <= now + SESSION_SECONDS * 1000 &&
    equal(parts[2], sign(`${parts[0]}.${parts[1]}`, secret))
  );
}
export class LoginLimiter {
  reset(key: string) {
    this.attempts.delete(key);
  }
  private attempts = new Map<string, { count: number; until: number }>();
  allow(key: string, now = Date.now()) {
    for (const [id, record] of this.attempts)
      if (record.until <= now) this.attempts.delete(id);
    if (this.attempts.size > 10000 && !this.attempts.has(key)) return false;
    const record = this.attempts.get(key) ?? {
      count: 0,
      until: now + 15 * 60 * 1000,
    };
    record.count++;
    this.attempts.set(key, record);
    return record.count <= 5;
  }
}
export const loginLimiter = new LoginLimiter();
