import { describe, it, expect } from 'vitest';
import argon2 from 'argon2';
import {
  username,
  passwordHash,
  csrfFor,
  digest,
  Identity,
} from '../src/lib/server/identity';
import {
  authorize,
  withActor,
  type Actor,
} from '../src/lib/server/auth-context';
describe('M1 identity boundaries', () => {
  it('normalizes ASCII usernames without allowing Unicode lookalikes or controls', () => {
    expect(username(' Alice.Name ')).toBe('alice.name');
    for (const name of ['ab', 'älice', 'a b', 'a\nlice', 'x'.repeat(65)])
      expect(() => username(name)).toThrow();
  });
  it('uses Argon2id and rejects invalid password sizes', async () => {
    const hash = await passwordHash('Synthetic personal password');
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await argon2.verify(hash, 'Synthetic personal password')).toBe(true);
    expect(await argon2.verify(hash, 'another password')).toBe(false);
    expect(() => passwordHash('short')).toThrow();
    expect(() => passwordHash('ä'.repeat(600))).toThrow();
  });
  it('does not accept legacy signed tokens or malformed tokens', async () => {
    const identity = new Identity({
      read: () => {
        throw Error('must not query');
      },
    } as never);
    for (const token of [
      undefined,
      'bad',
      '1234.' + 'a'.repeat(32) + '.signature',
    ])
      expect(await identity.session(token)).toBeNull();
  });
  it('bounds concurrent Argon2 work instead of creating an unbounded queue', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 3 }, () =>
        passwordHash('Synthetic bounded password'),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
  });
  it('binds CSRF to the session and stores only stable digests', () => {
    expect(csrfFor('a')).not.toBe(csrfFor('b'));
    expect(digest('a')).toMatch(/^[a-f0-9]{64}$/);
  });
  it('requires actor and prevents user system mutations', () => {
    expect(() => authorize('inventory.purchase')).toThrow();
    const actor = { role: 'user', mustChangePassword: false } as Actor;
    withActor(actor, () => {
      expect(() => authorize('inventory.purchase')).not.toThrow();
      expect(() => authorize('preferences.set')).toThrow();
      expect(() => authorize('users.create')).toThrow();
    });
    withActor({ ...actor, mustChangePassword: true }, () =>
      expect(() => authorize('inventory.consume')).toThrow(),
    );
  });
});
