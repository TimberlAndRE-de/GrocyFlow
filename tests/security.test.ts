import { describe, expect, it } from 'vitest';
import {
  equal,
  issueSession,
  LoginLimiter,
  revokeSession,
  SESSION_SECONDS,
  verifySession,
} from '../src/lib/server/auth';
import { OperationGuard } from '../src/lib/server/operations';
describe('Sitzung', () => {
  const secret = 'a'.repeat(32);
  const now = 1000000;
  it('läuft standardmäßig nach 30 Tagen ab', () => {
    const token = issueSession(secret, now);
    expect(verifySession(token, secret, now)).toBe(true);
    expect(verifySession(token, secret, now + SESSION_SECONDS * 1000)).toBe(
      false,
    );
  });
  it('weist manipulierte, fehlende und falsch signierte Cookies ab', () => {
    const token = issueSession(secret, now);
    for (const value of [undefined, 'x', token + 'x', '99999999999.x.x'])
      expect(verifySession(value, secret, now)).toBe(false);
    expect(verifySession(token, 'b'.repeat(32), now)).toBe(false);
  });
  it('widerruft die aktuelle Sitzung beim Logout', () => {
    const token = issueSession(secret, now);
    revokeSession(token, now);
    expect(verifySession(token, secret, now)).toBe(false);
  });
  it('vergleicht Passwörter beliebiger Länge sicher', () => {
    expect(equal('abc', 'abc')).toBe(true);
    expect(equal('a', 'abcd')).toBe(false);
  });
  it('begrenzt Versuche auch bei falschen Passwörtern und setzt Zeitfenster zurück', () => {
    const limiter = new LoginLimiter();
    for (let i = 0; i < 5; i++) expect(limiter.allow('ip', 0)).toBe(true);
    expect(limiter.allow('ip', 0)).toBe(false);
    expect(limiter.allow('ip', 900001)).toBe(true);
  });
});
describe('einmalige Vorgänge', () => {
  it('reserviert vor Schreibzugriff und lässt keinen zweiten Aufruf zu', () => {
    const guard = new OperationGuard();
    const token = guard.issue('session', 0);
    guard.claim(token, 'session', 0);
    expect(() => guard.claim(token, 'session', 0)).toThrow();
  });
  it('bindet Kennungen an die Sitzung und lehnt unbekannte oder abgelaufene ab', () => {
    const guard = new OperationGuard();
    const token = guard.issue('session', 0);
    expect(() => guard.claim(token, 'other', 0)).toThrow();
    expect(() => guard.claim('missing', 'session', 0)).toThrow();
    expect(() => guard.claim(token, 'session', 1800001)).toThrow();
  });
});
