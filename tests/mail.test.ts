import { describe, it, expect } from 'vitest';
import { mkdtemp, readFile, writeFile, rm, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  createMailKey,
  readMailKey,
  encryptMailPassword,
  decryptMailPassword,
} from '../src/lib/server/mail-key.ts';
import { nextMailSlot } from '../src/lib/server/mail-schedule.ts';
import {
  classifySmtpFailure,
  validateSmtpConfiguration,
} from '../src/lib/server/mail-transport.ts';

describe('separate authenticated SMTP secret', () => {
  it('explicit create is exclusive, random, private and independently recoverable', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'grocyflow-mail-unit-'));
    const path = join(dir, 'key.json');
    try {
      await expect(readMailKey(path)).rejects.toThrow('mail_key_unavailable');
      await createMailKey(path);
      await expect(createMailKey(path)).rejects.toThrow();
      const key = await readMailKey(path);
      expect(key.key.length).toBe(32);
      const encrypted = encryptMailPassword('synthetic app password', key);
      expect(decryptMailPassword(encrypted, key)).toBe(
        'synthetic app password',
      );
      expect(encryptMailPassword('synthetic app password', key).nonce).not.toBe(
        encrypted.nonce,
      );
      expect(JSON.stringify(encrypted)).not.toContain('synthetic app password');
      expect(() =>
        decryptMailPassword(
          { ...encrypted, tag: randomBytes(16).toString('base64') },
          key,
        ),
      ).toThrow('mail_key_unavailable');
      expect(() =>
        decryptMailPassword(encrypted, { ...key, keyId: randomUUID() }),
      ).toThrow('mail_key_unavailable');
      expect(() =>
        decryptMailPassword(encrypted, { ...key, key: randomBytes(32) }),
      ).toThrow('mail_key_unavailable');
      await writeFile(path, await readFile(path));
      expect((await readMailKey(path)).keyId).toBe(key.keyId);
      if (process.platform !== 'win32') {
        await chmod(path, 0o644);
        await expect(readMailKey(path)).rejects.toThrow('mail_key_unavailable');
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
describe('calendar windows', () => {
  const daily = {
    frequency: 'daily' as const,
    time: '08:00',
    timezone: 'Europe/Berlin',
    weekday: 1,
  };
  it('daily winter/summer and weekly calendar arithmetic', () => {
    expect(
      nextMailSlot(daily, Date.parse('2026-03-28T07:01:00Z')).instant,
    ).toBe('2026-03-29T06:00:00Z');
    expect(
      nextMailSlot(daily, Date.parse('2026-10-24T06:01:00Z')).instant,
    ).toBe('2026-10-25T07:00:00Z');
    expect(
      nextMailSlot(
        { ...daily, frequency: 'weekly' },
        Date.parse('2026-12-22T00:00:00Z'),
      ).instant,
    ).toBe('2026-12-28T07:00:00Z');
  });
  it('DST gap uses next valid wall time; fold uses first occurrence exactly once', () => {
    const slot = { ...daily, time: '02:30' };
    expect(nextMailSlot(slot, Date.parse('2026-03-28T03:00:00Z')).instant).toBe(
      '2026-03-29T01:30:00Z',
    );
    expect(nextMailSlot(slot, Date.parse('2026-10-24T03:00:00Z')).instant).toBe(
      '2026-10-25T00:30:00Z',
    );
    expect(nextMailSlot(slot, Date.parse('2026-10-25T00:31:00Z')).instant).toBe(
      '2026-10-26T01:30:00Z',
    );
  });
  it('rejects invalid IANA/time/weekday rather than falling back', () => {
    for (const bad of [
      { timezone: 'invalid/zone' },
      { timezone: '+01:00' },
      { time: '25:00' },
      { weekday: 7 },
    ])
      expect(() => nextMailSlot({ ...daily, ...bad }, Date.now())).toThrow();
  });
});
describe('safe retry classification', () => {
  it.each([
    [{ code: 'EDNS' }, 'retry_wait'],
    [{ code: 'ETIMEDOUT', command: 'CONN' }, 'unknown'],
    [{ code: 'ESOCKET', command: 'CONN', syscall: 'connect' }, 'retry_wait'],
    [
      {
        code: 'ESOCKET',
        errors: [
          { syscall: 'connect', code: 'ECONNREFUSED' },
          { syscall: 'connect', code: 'ECONNREFUSED' },
        ],
      },
      'retry_wait',
    ],
    [
      {
        code: 'ESOCKET',
        command: 'CONN',
        errors: [{ syscall: 'read', code: 'ECONNRESET' }],
      },
      'unknown',
    ],
    [{ code: 'ETIMEDOUT', command: 'DATA' }, 'unknown'],
    [{ code: 'ECONNRESET', command: 'DATA' }, 'unknown'],
    [{ responseCode: 451, command: 'DATA' }, 'retry_wait'],
    [{ responseCode: 550, command: 'RCPT TO' }, 'failed'],
    [{ code: 'EAUTH' }, 'failed'],
    [{ code: 'ETLS' }, 'failed'],
    [Error('unclassified network failure'), 'unknown'],
  ])('does not retry ambiguous acceptance (%j)', (error, state) => {
    expect(classifySmtpFailure(error).state).toBe(state);
  });
  it('does not allow insecure SMTP modes or header injection', () => {
    const value = {
      version: '1',
      host: 'smtp.example.invalid',
      port: 587,
      tls_mode: 'starttls' as const,
      relay: false,
      username: 'synthetic',
      sender_name: 'GrocyFlow',
      sender_address: 'sender@example.invalid',
      password_cipher: null,
    };
    expect(() => validateSmtpConfiguration(value)).not.toThrow();
    expect(() =>
      validateSmtpConfiguration({ ...value, tls_mode: 'implicit', port: 465 }),
    ).not.toThrow();
    for (const bad of [
      { host: 'smtp://smtp.example.invalid' },
      { sender_name: 'Name\r\nBcc: other@example.invalid' },
      { port: 0 },
      { relay: false, username: '' },
    ])
      expect(() => validateSmtpConfiguration({ ...value, ...bad })).toThrow();
  });
});
