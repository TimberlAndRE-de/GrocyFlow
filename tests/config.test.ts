import { beforeEach, describe, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({
  env: {
    GROCYFLOW_TIMEZONE: '',
    GROCYFLOW_SHOPPING_LIST_ID: '',
    GROCYFLOW_METADATA_SECRET: '',
    GROCYFLOW_EXCLUSIVE_WRITER: 'false',
    GROCY_URL: 'http://grocy:80',
    GROCY_API_KEY: 'key',
    GROCYFLOW_PASSWORD: 'pw',
    GROCYFLOW_SESSION_SECRET: 's'.repeat(32),
  },
}));
vi.mock('$app/env/private', () => state.env);
import { config } from '../src/lib/server/config';
beforeEach(() =>
  Object.assign(state.env, {
    GROCYFLOW_TIMEZONE: '',
    GROCYFLOW_SHOPPING_LIST_ID: '',
    GROCYFLOW_METADATA_SECRET: '',
    GROCYFLOW_EXCLUSIVE_WRITER: 'false',
    GROCY_URL: 'http://grocy:80',
    GROCY_API_KEY: 'key',
    GROCYFLOW_PASSWORD: 'pw',
    GROCYFLOW_SESSION_SECRET: 's'.repeat(32),
  }),
);
describe('Laufzeitkonfiguration', () => {
  it.each([
    'GROCY_URL',
    'GROCY_API_KEY',
    'GROCYFLOW_PASSWORD',
    'GROCYFLOW_SESSION_SECRET',
  ] as const)('verweigert fehlendes %s', (key) => {
    state.env[key] = '';
    expect(() => config()).toThrow('Serverkonfiguration');
  });
  it('verweigert zu kurze Signaturschlüssel', () => {
    state.env.GROCYFLOW_SESSION_SECRET = 'short';
    expect(() => config()).toThrow();
  });
  it.each([
    'file:///etc/passwd',
    'https://user:password@grocy',
    'https://grocy/?key=secret',
    'https://grocy/#foo',
  ])('verweigert %s', (url) => {
    state.env.GROCY_URL = url;
    expect(() => config()).toThrow();
  });
});

it('defaults household zone and rejects invalid IANA names', () => {
  expect(config().timezone).toBe('Europe/Berlin');
  state.env.GROCYFLOW_TIMEZONE = 'invalid/private';
  expect(() => config()).toThrow();
  state.env.GROCYFLOW_TIMEZONE = 'America/New_York';
  expect(config().timezone).toBe('America/New_York');
});
