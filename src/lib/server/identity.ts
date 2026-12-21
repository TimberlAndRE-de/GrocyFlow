import { activityContext } from './activity-context.ts';
import { randomBytes, createHash, createHmac } from 'node:crypto';
import argon2 from 'argon2';
import type { PoolClient } from 'pg';
import { Database } from './database/database.ts';
import type { Actor } from './auth-context.ts';
export const IDENTITY_COOKIE = '__Host-grocyflow-v1';
export const digest = (value: string) =>
  createHash('sha256').update(value).digest('hex');
export const csrfFor = (token: string) =>
  createHmac('sha256', token).update('grocyflow-csrf-v1').digest('base64url');
export function username(value: unknown) {
  if (typeof value !== 'string') throw Error('Invalid credentials');
  const name = value.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{2,63}$/.test(name))
    throw Error('Invalid credentials');
  return name;
}
let running = 0;
async function bounded<T>(work: () => Promise<T>) {
  if (running >= 2) throw Error('Authentication busy');
  running++;
  try {
    return await work();
  } finally {
    running--;
  }
}
export function passwordHash(password: string) {
  if (password.length < 12 || Buffer.byteLength(password) > 1024)
    throw Error('Passwort: mindestens 12 Zeichen, höchstens 1024 Bytes.');
  return bounded(() =>
    argon2.hash(password, {
      type: argon2.argon2id,
      memoryCost: 19456,
      timeCost: 2,
      parallelism: 1,
    }),
  );
}
let dummy: Promise<string> | undefined;
async function passwordMatches(hash: string | undefined, password: string) {
  dummy ??= passwordHash(randomBytes(24).toString('hex'));
  const encoded = hash ?? (await dummy);
  if (Buffer.byteLength(password) > 1024) return false;
  return bounded(() => argon2.verify(encoded, password));
}
export class Identity {
  readonly database: Database;
  constructor(database: Database) {
    this.database = database;
  }
  async session(token: string | undefined): Promise<Actor | null> {
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const row = (
      await this.database.read(
        `SELECT u.id::text AS "userId",u.username,u.display_name AS "displayName",u.role,u.must_change_password AS "mustChangePassword",s.context::text,a.instance_id::text AS instance FROM gf.sessions s JOIN gf.users u ON u.id=s.user_id JOIN gf.auth_state a ON a.singleton WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() AND s.generation=a.generation AND u.active AND (NOT u.must_change_password OR u.temporary_expires_at>clock_timestamp())`,
        [digest(token)],
      )
    )[0];
    return row ? ({ ...row, sessionHash: digest(token) } as Actor) : null;
  }
  async login(
    rawName: unknown,
    password: string,
    address: string,
    persistent: boolean,
  ) {
    // Hash both dimensions; a successful login does not clear an address's failure budget.
    const name =
      typeof rawName === 'string'
        ? rawName.trim().toLowerCase().slice(0, 128)
        : '';
    const allowed = await this.database.transaction(async (c) => {
      await c.query('DELETE FROM gf.login_rate_limits WHERE until<now()');
      const count = (
        await c.query('SELECT count(*)::int AS n FROM gf.login_rate_limits')
      ).rows[0].n;
      if (count > 20000) return false;
      let ok = true;
      for (const [key, limit] of [
        [digest('global'), 60],
        [digest('ip:' + address), 20],
        [digest('user:' + name), 5],
      ] as const) {
        const row = (
          await c.query(
            `INSERT INTO gf.login_rate_limits(key,attempts,until) VALUES($1,1,now()+interval '15 minutes') ON CONFLICT(key) DO UPDATE SET attempts=gf.login_rate_limits.attempts+1 RETURNING attempts`,
            [key],
          )
        ).rows[0];
        if (row.attempts > limit) ok = false;
      }
      return ok;
    });
    if (!allowed) return { status: 429 as const };
    let normalized = '';
    try {
      normalized = username(rawName);
    } catch {
      /* Same verification work for unknown names. */
    }
    const user = (
      await this.database.read(
        'SELECT id::text,password_hash,active,must_change_password,temporary_expires_at FROM gf.users WHERE username=$1',
        [normalized],
      )
    )[0];
    const valid = await passwordMatches(user?.password_hash, password);
    if (
      !valid ||
      !user?.active ||
      (user.must_change_password &&
        (!user.temporary_expires_at ||
          new Date(user.temporary_expires_at).getTime() <= Date.now()))
    )
      return { status: 401 as const };
    const token = randomBytes(32).toString('base64url');
    const seconds = persistent ? 30 * 86400 : 12 * 3600;
    await this.database.transaction(async (c) => {
      const latest = (
        await c.query(
          'SELECT password_hash,active FROM gf.users WHERE id=$1 FOR UPDATE',
          [user.id],
        )
      ).rows[0];
      if (!latest?.active || latest.password_hash !== user.password_hash)
        throw Error('Credentials changed');
      await c.query(
        `INSERT INTO gf.sessions(token_hash,user_id,generation,expires_at,persistent) SELECT $1,$2,generation,now()+$3*interval '1 second',$4 FROM gf.auth_state WHERE singleton`,
        [digest(token), user.id, seconds, persistent],
      );
      await c.query('UPDATE gf.users SET last_login_at=now() WHERE id=$1', [
        user.id,
      ]);
    });
    return { status: 200 as const, token, seconds };
  }
  async logout(token: string) {
    await this.database.transaction(async (c) => {
      // Same user -> session lock order as commands and password changes.
      const s = (
        await c.query('SELECT user_id FROM gf.sessions WHERE token_hash=$1', [
          digest(token),
        ])
      ).rows[0];
      if (s)
        await c.query('SELECT id FROM gf.users WHERE id=$1 FOR UPDATE', [
          s.user_id,
        ]);
      await c.query(
        'UPDATE gf.sessions SET revoked_at=coalesce(revoked_at,now()) WHERE token_hash=$1',
        [digest(token)],
      );
    });
  }
  async changePassword(actor: Actor, current: string, next: string) {
    if (current === next)
      throw Error('Neues Passwort muss sich vom bisherigen unterscheiden.');
    const user = (
      await this.database.read(
        'SELECT password_hash FROM gf.users WHERE id=$1',
        [actor.userId],
      )
    )[0];
    if (!user || !(await passwordMatches(user.password_hash, current)))
      throw Error('Aktuelles Passwort ungültig.');
    const hash = await passwordHash(next);
    await this.database.transaction(async (c) => {
      const row = (
        await c.query(
          'SELECT password_hash,active FROM gf.users WHERE id=$1 FOR UPDATE',
          [actor.userId],
        )
      ).rows[0];
      const s = (
        await c.query(
          `SELECT 1 FROM gf.sessions s JOIN gf.auth_state a ON a.singleton WHERE token_hash=$1 AND s.context=$2 AND revoked_at IS NULL AND expires_at>clock_timestamp() AND s.generation=a.generation FOR UPDATE OF s`,
          [actor.sessionHash, actor.context],
        )
      ).rows[0];
      if (!row?.active || row.password_hash !== user.password_hash || !s)
        throw Error('Sitzung nicht mehr gültig.');
      if (this.database.schemaVersion >= 8) {
        await c.query("SELECT set_config('gf.actor_id',$1,true)", [
          actor.userId,
        ]);
        await activityContext(c, 'security.password.change', null, 'admin');
      }
      await c.query(
        'UPDATE gf.users SET password_hash=$1,must_change_password=false,temporary_expires_at=NULL,version=version+1 WHERE id=$2',
        [hash, actor.userId],
      );
      await c.query(
        'UPDATE gf.sessions SET revoked_at=now() WHERE user_id=$1',
        [actor.userId],
      );
      if (this.database.schemaVersion >= 8)
        await c.query('SELECT gf.activity_admin_note($1)', [actor.userId]);
    });
  }
}
/** Private operator entry point; password never enters argv or logs. */
export async function provisionAdmin(
  c: Pick<PoolClient, 'query'>,
  input: { username: string; displayName: string; password: string },
  recover = false,
) {
  const name = username(input.username),
    hash = await passwordHash(input.password);
  if (!input.displayName?.trim() || input.displayName.length > 200)
    throw Error('Invalid display name');
  await c.query('BEGIN');
  try {
    await c.query('SELECT pg_advisory_xact_lock(470100,1)');
    const state = (
      await c.query(
        'SELECT bootstrapped FROM gf.auth_state WHERE singleton FOR UPDATE',
      )
    ).rows[0];
    if (!state) throw Error('Identity migration required');
    if (recover) {
      const user = (
        await c.query(
          "SELECT id FROM gf.users WHERE username=$1 AND role='admin' AND active FOR UPDATE",
          [name],
        )
      ).rows[0];
      if (!user) throw Error('Active administrator required');
      await c.query(
        "UPDATE gf.users SET password_hash=$1,must_change_password=true,temporary_expires_at=now()+interval '24 hours',version=version+1 WHERE id=$2",
        [hash, user.id],
      );
      await c.query(
        'UPDATE gf.sessions SET revoked_at=now() WHERE user_id=$1',
        [user.id],
      );
    } else {
      if (
        state.bootstrapped ||
        (await c.query('SELECT 1 FROM gf.users LIMIT 1')).rowCount
      )
        throw Error('First administrator already provisioned');
      await c.query(
        "INSERT INTO gf.users(username,display_name,role,password_hash,temporary_expires_at) VALUES($1,$2,'admin',$3,now()+interval '24 hours')",
        [name, input.displayName, hash],
      );
      await c.query(
        'UPDATE gf.auth_state SET bootstrapped=true WHERE singleton',
      );
    }
    const schema = (
      await c.query('SELECT version FROM gf.schema_contract WHERE singleton')
    ).rows[0].version;
    if (schema >= 8) {
      const target = (
        await c.query(
          'SELECT id::text,display_name FROM gf.users WHERE username=$1',
          [name],
        )
      ).rows[0];
      const action = recover
        ? 'security.admin.recover'
        : 'security.admin.bootstrap';
      const group = (
        await c.query(
          "INSERT INTO gf.activity_groups(scope,action,actor_name,actor_kind)VALUES('admin',$1,'Operator','system')RETURNING id::text",
          [action],
        )
      ).rows[0];
      await c.query(
        "INSERT INTO gf.activity_changes(group_id,object_type,object_id,object_name,after_value)VALUES($1,'users',$2,$3,jsonb_build_object('event',$4::text))",
        [group.id, target.id, target.display_name, action],
      );
    }
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  }
}
