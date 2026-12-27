import { constants } from 'node:fs';
import { open, lstat } from 'node:fs/promises';
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
} from 'node:crypto';

export type MailKey = { version: 1; keyId: string; key: Buffer };
export type MailCipher = {
  version: 1;
  keyId: string;
  nonce: string;
  tag: string;
  ciphertext: string;
};
export class MailKeyUnavailable extends Error {
  constructor() {
    super('mail_key_unavailable');
  }
}
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function base64(value: unknown, length?: number): Buffer {
  if (typeof value !== 'string' || value.length > 8192)
    throw new MailKeyUnavailable();
  const result = Buffer.from(value, 'base64');
  if (
    result.toString('base64') !== value ||
    (length !== undefined && result.length !== length)
  )
    throw new MailKeyUnavailable();
  return result;
}
// Explicit operator operation only. Normal application startup never calls this.
export async function createMailKey(path: string): Promise<void> {
  const file = await open(
    path,
    constants.O_WRONLY |
      constants.O_CREAT |
      constants.O_EXCL |
      (constants.O_NOFOLLOW || 0),
    0o600,
  );
  try {
    await file.writeFile(
      JSON.stringify({
        version: 1,
        keyId: randomUUID(),
        key: randomBytes(32).toString('base64'),
      }) + '\n',
      'utf8',
    );
    await file.sync();
  } finally {
    await file.close();
  }
}
export async function readMailKey(path: string | undefined): Promise<MailKey> {
  if (!path) throw new MailKeyUnavailable();
  try {
    const link = await lstat(path);
    if (link.isSymbolicLink() || !link.isFile()) throw new MailKeyUnavailable();
    const file = await open(
      path,
      constants.O_RDONLY | (constants.O_NOFOLLOW || 0),
    );
    try {
      const stat = await file.stat();
      if (
        stat.ino !== link.ino ||
        stat.dev !== link.dev ||
        !stat.isFile() ||
        stat.size > 1024 ||
        stat.nlink !== 1 ||
        (process.platform !== 'win32' &&
          ((stat.mode & 0o077) !== 0 ||
            (process.getuid &&
              stat.uid !== process.getuid() &&
              stat.uid !== 0)))
      )
        throw new MailKeyUnavailable();
      const value = JSON.parse(await file.readFile('utf8'));
      if (
        value.version !== 1 ||
        !uuid.test(value.keyId) ||
        Object.keys(value).sort().join(',') !== 'key,keyId,version'
      )
        throw new MailKeyUnavailable();
      return { version: 1, keyId: value.keyId, key: base64(value.key, 32) };
    } finally {
      await file.close();
    }
  } catch {
    throw new MailKeyUnavailable();
  }
}
function aad(keyId: string): Buffer {
  return Buffer.from('GrocyFlow/SMTP/password/v1/' + keyId, 'utf8');
}
export function encryptMailPassword(
  password: string,
  key: MailKey,
): MailCipher {
  if (Buffer.byteLength(password, 'utf8') > 2048)
    throw Error('mail_password_too_long');
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key.key, nonce);
  cipher.setAAD(aad(key.keyId));
  const encrypted = Buffer.concat([
    cipher.update(password, 'utf8'),
    cipher.final(),
  ]);
  return {
    version: 1,
    keyId: key.keyId,
    nonce: nonce.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ciphertext: encrypted.toString('base64'),
  };
}
export function decryptMailPassword(value: MailCipher, key: MailKey): string {
  try {
    if (value.version !== 1 || value.keyId !== key.keyId)
      throw new MailKeyUnavailable();
    const decipher = createDecipheriv(
      'aes-256-gcm',
      key.key,
      base64(value.nonce, 12),
    );
    decipher.setAAD(aad(key.keyId));
    decipher.setAuthTag(base64(value.tag, 16));
    return Buffer.concat([
      decipher.update(base64(value.ciphertext)),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    throw new MailKeyUnavailable();
  }
}
