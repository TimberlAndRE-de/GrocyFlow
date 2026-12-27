import { resolve, relative, isAbsolute, dirname } from 'node:path';
import {
  createMailKey,
  readMailKey,
  decryptMailPassword,
  encryptMailPassword,
} from '../src/lib/server/mail-key.ts';
import { client, syncDirectory, type Config } from './shared.mts';
function external(path: string) {
  if (!path || !isAbsolute(path))
    throw Error('Explicit absolute private key path required');
  const rel = relative(resolve(process.cwd()), resolve(path));
  if (!rel || (!rel.startsWith('..') && !isAbsolute(rel)))
    throw Error('Mail key must remain outside repository');
  return path;
}
export async function provisionMailKey(path: string) {
  await createMailKey(external(path));
  if (process.platform !== 'win32') await syncDirectory(dirname(path));
  return { created: true, privateBackupRequired: true };
}
export async function inspectMailKey(config: Config, path: string) {
  const key = await readMailKey(external(path));
  const c = await client(config, 'migration');
  try {
    const row = (
      await c.query(
        'SELECT password_cipher,key_id FROM gf.smtp_config WHERE singleton',
      )
    ).rows[0];
    if (row.key_id && row.key_id !== key.keyId)
      throw Error('mail_key_unavailable');
    if (row.password_cipher) decryptMailPassword(row.password_cipher, key);
    return {
      keyId: key.keyId,
      readable: true,
      passwordConfigured: !!row.password_cipher,
    };
  } finally {
    await c.end();
  }
}
export async function rotateMailKey(
  config: Config,
  oldPath: string,
  newPath: string,
) {
  if (resolve(oldPath) === resolve(newPath))
    throw Error('Distinct old and pre-provisioned new key files required');
  const old = await readMailKey(external(oldPath)),
    next = await readMailKey(external(newPath));
  if (old.keyId === next.keyId) throw Error('Distinct key identities required');
  const c = await client(config, 'migration');
  try {
    await c.query('BEGIN');
    await c.query('SET LOCAL ROLE gf_migration');
    const row = (
      await c.query(
        'SELECT password_cipher,key_id FROM gf.smtp_config WHERE singleton FOR UPDATE',
      )
    ).rows[0];
    if (row.key_id && row.key_id !== old.keyId)
      throw Error('mail_key_unavailable');
    const cipher = row.password_cipher
      ? encryptMailPassword(decryptMailPassword(row.password_cipher, old), next)
      : null;
    await c.query(
      "UPDATE gf.smtp_config SET password_cipher=$1,key_id=$2,version=version+1,enabled=false,verified_version=NULL,verified_at=NULL,status='key_rotated' WHERE singleton",
      [cipher ? JSON.stringify(cipher) : null, next.keyId],
    );
    await c.query(
      "UPDATE gf.mail_control SET paused=true,reason='key_rotated' WHERE singleton",
    );
    const audit = (
      await c.query(
        "INSERT INTO gf.activity_groups(scope,action,actor_name,actor_kind) VALUES('admin','security.smtp.key.rotate','Operator','system') RETURNING id",
      )
    ).rows[0];
    await c.query(
      "INSERT INTO gf.activity_changes(group_id,object_type,object_id,object_name,after_value) VALUES($1,'smtp','configuration','SMTP-Schlüssel',jsonb_build_object('event','security.smtp.key.rotate'))",
      [audit.id],
    );
    await c.query('COMMIT');
    return {
      rotated: true,
      keyId: next.keyId,
      activationRequired: true,
      externalMountChangeRequired: true,
    };
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
}
