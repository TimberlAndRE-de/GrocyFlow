import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
vi.mock('../src/lib/server/standalone', () => ({
  restorePending: () => false,
  identity: () => ({
    session: async (token: string) =>
      token === 'valid-session'
        ? {
            userId: 'actor',
            context: 'context',
            role: 'user',
            mustChangePassword: false,
            sessionHash: 'hash',
            username: 'alice',
            instance: 'instance',
          }
        : null,
  }),
}));
vi.mock('$app/env/private', () => ({
  LOG_LEVEL: 'error',
  GROCYFLOW_TIMEZONE: 'Europe/Berlin',
  GROCYFLOW_SHOPPING_LIST_ID: '',
  GROCYFLOW_METADATA_SECRET: '',
  GROCYFLOW_EXCLUSIVE_WRITER: 'false',
  GROCY_URL: 'http://grocy:80',
  GROCY_API_KEY: 'key',
  GROCYFLOW_PASSWORD: 'pw',
  GROCYFLOW_SESSION_SECRET: 's'.repeat(32),
}));
import { handle } from '../src/hooks.server';
import { csrfFor } from '../src/lib/server/identity';
import { config } from '../src/lib/server/config';
const resolve = vi.fn(async () => new Response('private response'));
function event(path: string, method = 'GET', origin?: string, token?: string) {
  return {
    request: new Request(`https://grocyflow.test${path}`, {
      method,
      headers: {
        ...(origin ? { Origin: origin } : {}),
        ...(token === 'valid-session'
          ? { 'X-CSRF-Token': csrfFor(token) }
          : {}),
      },
    }),
    url: new URL(`https://grocyflow.test${path}`),
    cookies: { get: () => token },
    locals: {},
  } as unknown as RequestEvent;
}
beforeEach(() => resolve.mockClear());
describe('Zugriffsschutz vor Grocy-Anfragen', () => {
  it.each([
    '/api/stock',
    '/api/operation',
    '/api/lookup?barcode=123',
    '/api/entries?id=1',
    '/api/pictures/1',
  ])('verweigert %s ohne Sitzung', async (path) => {
    await expect(handle({ event: event(path), resolve })).rejects.toMatchObject(
      { status: 401 },
    );
    expect(resolve).not.toHaveBeenCalled();
  });
  it('leitet private Seiten zur Anmeldung um', async () => {
    await expect(handle({ event: event('/'), resolve })).rejects.toMatchObject({
      status: 303,
      location: '/login',
    });
  });
  it.each([undefined, 'null', 'https://evil.test'])(
    'verweigert Mutationen von %s',
    async (origin) => {
      await expect(
        handle({
          event: event('/api/add', 'POST', origin, 'valid-session'),
          resolve,
        }),
      ).rejects.toMatchObject({ status: 403 });
      expect(resolve).not.toHaveBeenCalled();
    },
  );
  it('akzeptiert gültige gleiche Origins und setzt Sicherheitsheader', async () => {
    const response = await handle({
      event: event(
        '/api/add',
        'POST',
        'https://grocyflow.test',
        'valid-session',
      ),
      resolve,
    });
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('X-Frame-Options')).toBe('DENY');
    expect(response.headers.get('Referrer-Policy')).toBe('same-origin');
  });
  it('verweigert manipulierte Cookies', async () => {
    await expect(
      handle({ event: event('/api/stock', 'GET', undefined, 'bad'), resolve }),
    ).rejects.toMatchObject({ status: 401 });
  });
  it('liest private Konfiguration zur Laufzeit', () =>
    expect(config()).toMatchObject({ key: 'key', url: 'http://grocy:80' }));
});
