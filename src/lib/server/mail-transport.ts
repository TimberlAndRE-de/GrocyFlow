import nodemailer from 'nodemailer';
import { X509Certificate } from 'node:crypto';
import type SMTPTransport from 'nodemailer/lib/smtp-transport/index.js';
import type { MailCipher } from './mail-key.ts';
import {
  decryptMailPassword,
  readMailKey,
  MailKeyUnavailable,
} from './mail-key.ts';

export type SmtpConfiguration = {
  version: string;
  host: string;
  port: number;
  tls_mode: 'starttls' | 'implicit';
  relay: boolean;
  username: string;
  sender_name: string;
  sender_address: string;
  password_cipher: MailCipher | null;
  key_id?: string | null;
};
export const smtpDeadlineMs = 30000;
function controls(value: string) {
  return Array.from(value).some(
    (c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127,
  );
}
export function validMailAddress(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 254 &&
    !controls(value) &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) &&
    !Array.from(value).some((c) => '<>(),;:\\"[]'.includes(c))
  );
}
export function validateSmtpConfiguration(value: SmtpConfiguration): void {
  if (
    typeof value.host !== 'string' ||
    typeof value.sender_address !== 'string' ||
    !/^(?=.{1,253}$)[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(value.host) ||
    !Number.isInteger(value.port) ||
    value.port < 1 ||
    value.port > 65535 ||
    !['starttls', 'implicit'].includes(value.tls_mode) ||
    typeof value.relay !== 'boolean' ||
    typeof value.username !== 'string' ||
    value.username.length > 254 ||
    controls(value.username) ||
    (!value.relay && !value.username) ||
    typeof value.sender_name !== 'string' ||
    value.sender_name.length > 200 ||
    controls(value.sender_name) ||
    !validMailAddress(value.sender_address)
  )
    throw Error('invalid_smtp_configuration');
}
export async function smtpTransport(
  config: SmtpConfiguration,
  keyPath: string | undefined,
  ca?: string,
) {
  validateSmtpConfiguration(config);
  const key = await readMailKey(keyPath);
  if (config.key_id !== key.keyId) throw new MailKeyUnavailable();
  if (ca) {
    try {
      new X509Certificate(ca);
    } catch {
      throw Object.assign(Error('mail_tls_configuration'), { code: 'ETLS' });
    }
  }
  const options: SMTPTransport.Options = {
    host: config.host,
    port: config.port,
    secure: config.tls_mode === 'implicit',
    requireTLS: true,
    ignoreTLS: false,
    tls: {
      rejectUnauthorized: true,
      minVersion: 'TLSv1.2',
      ...(ca ? { ca } : {}),
    },
    ...(config.relay
      ? {}
      : {
          auth: {
            user: config.username,
            pass: config.password_cipher
              ? decryptMailPassword(config.password_cipher, key)
              : undefined,
          },
        }),
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
    dnsTimeout: 5000,
    pool: false,
    logger: false,
    debug: false,
    disableFileAccess: true,
    disableUrlAccess: true,
  };
  if (!config.relay && !config.password_cipher)
    throw Error('mail_password_missing');
  return nodemailer.createTransport(options);
}
// Only known pre-transfer failures and explicit SMTP negative replies are safe.
// Never expose raw provider errors (which may contain addresses/credentials).
export function classifySmtpFailure(error: unknown): {
  state: 'retry_wait' | 'failed' | 'unknown';
  code: string;
  pause: boolean;
} {
  const e = (error && typeof error === 'object' ? error : {}) as {
    code?: string;
    command?: string;
    responseCode?: number;
    syscall?: string;
    originalCode?: string;
    errors?: unknown[];
  };
  const reply = e.responseCode;
  if (
    e.code === 'EAUTH' ||
    e.code === 'ETLS' ||
    [
      'CERT_HAS_EXPIRED',
      'DEPTH_ZERO_SELF_SIGNED_CERT',
      'SELF_SIGNED_CERT_IN_CHAIN',
      'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
      'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
      'ERR_TLS_CERT_ALTNAME_INVALID',
    ].includes(e.originalCode ?? e.code ?? '')
  )
    return {
      state: 'failed',
      code: e.code === 'EAUTH' ? 'smtp_authentication' : 'smtp_tls',
      pause: true,
    };
  if (typeof reply === 'number' && reply >= 500 && reply < 600)
    return {
      state: 'failed',
      code: 'smtp_rejected',
      pause: e.code === 'EAUTH',
    };
  if (typeof reply === 'number' && reply >= 400 && reply < 500)
    return {
      state: 'retry_wait',
      code: 'smtp_temporary_rejection',
      pause: false,
    };
  const failedConnect = (value: unknown) =>
    !!value &&
    typeof value === 'object' &&
    'syscall' in value &&
    value.syscall === 'connect';
  if (
    e.code === 'EDNS' ||
    // A library-level CONN label alone is insufficient: it can also label a
    // socket that closes after DATA. A failed connect syscall is pre-transfer.
    failedConnect(e) ||
    (Array.isArray(e.errors) &&
      e.errors.length > 0 &&
      e.errors.every(failedConnect))
  )
    return { state: 'retry_wait', code: 'smtp_connect', pause: false };
  return { state: 'unknown', code: 'smtp_acceptance_unknown', pause: false };
}
export const retryDelaysMs = [0, 60000, 300000, 1800000, 7200000] as const;
