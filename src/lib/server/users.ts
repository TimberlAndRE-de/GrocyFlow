import { activityContext } from './activity-context.ts';
import type { PoolClient } from 'pg';
import { currentActor, lockActor } from './auth-context.ts';
import { passwordHash, username } from './identity.ts';
import { Database } from './database/database.ts';
import { personalDefaults } from '../personal-settings.ts';
export class AccountError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
const columns =
  'id::text,username,display_name AS "displayName",email,role,active,last_login_at::text AS "lastLoginAt",must_change_password AS "mustChangePassword",temporary_expires_at::text AS "temporaryExpiresAt",version::text';
function label(value: unknown) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.trim().length > 200 ||
    Array.from(value).some(
      (c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127,
    )
  )
    throw new AccountError(400, 'Anzeigename ist ungültig.');
  return value.trim();
}
function email(value: unknown) {
  if (value === undefined || value === '' || value === null) return null;
  if (
    typeof value !== 'string' ||
    value.length > 254 ||
    Array.from(value).some(
      (c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127,
    ) ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
  )
    throw new AccountError(400, 'E-Mail-Adresse ist ungültig.');
  return value;
}
export class Users {
  readonly database: Database;
  constructor(database: Database) {
    this.database = database;
  }
  private async transaction<T>(
    admin: boolean,
    target: string | undefined,
    work: (c: PoolClient, userId: string) => Promise<T>,
  ) {
    const actor = currentActor();
    if (!actor || actor.mustChangePassword)
      throw new AccountError(401, 'Anmeldung erforderlich.');
    if (admin && actor.role !== 'admin')
      throw new AccountError(403, 'Administrator erforderlich.');
    if (target && !/^[a-f0-9-]{36}$/.test(target))
      throw new AccountError(400, 'Ungültiges Konto.');
    return this.database.transaction(async (c) => {
      // Administrative mutations serialize BEFORE any user/session row lock.
      // Sorted user locks also prevent two administrators locking each other.
      if (admin) await c.query('SELECT pg_advisory_xact_lock(470100,1)');
      await c.query(
        'SELECT id FROM gf.users WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',
        [[actor.userId, target ?? actor.userId]],
      );
      try {
        await lockActor(c, admin ? 'users.manage' : 'profile.manage');
      } catch {
        throw new AccountError(
          403,
          'Sitzung oder Berechtigung nicht mehr gültig.',
        );
      }
      return work(c, target ?? actor.userId);
    });
  }
  async profile() {
    return this.transaction(
      false,
      undefined,
      async (c, id) =>
        (await c.query(`SELECT ${columns} FROM gf.users WHERE id=$1`, [id]))
          .rows[0],
    );
  }
  async list() {
    if (currentActor()?.role !== 'admin')
      throw new AccountError(403, 'Administrator erforderlich.');
    return this.transaction(
      true,
      undefined,
      async (c) =>
        (await c.query(`SELECT ${columns} FROM gf.users ORDER BY username`))
          .rows,
    );
  }
  async sessions(target?: string) {
    return this.transaction(
      !!target,
      target,
      async (c, id) =>
        (
          await c.query(
            `SELECT id::text,created_at::text AS "createdAt",expires_at::text AS "expiresAt",persistent,token_hash=$2 AS current FROM gf.sessions s JOIN gf.auth_state a ON a.singleton WHERE user_id=$1 AND s.revoked_at IS NULL AND expires_at>clock_timestamp() AND s.generation=a.generation ORDER BY created_at DESC`,
            [id, currentActor()!.sessionHash],
          )
        ).rows,
    );
  }
  async execute(raw: unknown, admin = false) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      throw new AccountError(400, 'Ungültige Angaben.');
    const p = raw as Record<string, unknown>,
      action = p.action;
    const allowed =
      action === 'create'
        ? ['action', 'username', 'displayName', 'email', 'role', 'password']
        : action === 'update'
          ? [
              'action',
              'id',
              'version',
              'displayName',
              'email',
              'role',
              'active',
            ]
          : action === 'reset'
            ? ['action', 'id', 'version', 'password']
            : action === 'revoke'
              ? ['action', 'id', 'sessionId']
              : [];
    if (
      !allowed.length ||
      Object.keys(p).some((k) => !allowed.includes(k)) ||
      (!admin && !['update', 'revoke'].includes(String(action))) ||
      (!admin && ('id' in p || 'role' in p || 'active' in p))
    )
      throw new AccountError(400, 'Ungültige Angaben.');
    if (admin && action !== 'create' && typeof p.id !== 'string')
      throw new AccountError(400, 'Konto erforderlich.');
    // Authorize before expensive hashing; hashes and passwords never enter receipts.
    if (admin && currentActor()?.role !== 'admin')
      throw new AccountError(403, 'Administrator erforderlich.');
    let name: string | undefined;
    if (action === 'create') {
      try {
        name = username(p.username);
      } catch {
        throw new AccountError(
          400,
          'Benutzername: 3–64 ASCII-Zeichen (Buchstaben, Ziffern, Punkt, Unterstrich, Bindestrich).',
        );
      }
    }
    if (
      (action === 'create' || action === 'reset') &&
      (typeof p.password !== 'string' ||
        p.password.length < 12 ||
        Buffer.byteLength(p.password) > 1024)
    )
      throw new AccountError(
        400,
        'Passwort: mindestens 12 Zeichen, höchstens 1024 Bytes.',
      );
    const hash =
      action === 'create' || action === 'reset'
        ? await passwordHash(typeof p.password === 'string' ? p.password : '')
        : undefined;
    const display =
      action === 'create' || action === 'update'
        ? label(p.displayName)
        : undefined;
    const mail =
      action === 'create' || action === 'update' ? email(p.email) : undefined;
    if (
      (action === 'create' || (admin && action === 'update')) &&
      !['admin', 'user'].includes(String(p.role))
    )
      throw new AccountError(400, 'Ungültige Rolle.');
    if (action === 'update' && admin && typeof p.active !== 'boolean')
      throw new AccountError(400, 'Ungültiger Aktivstatus.');
    if (
      ['update', 'reset'].includes(String(action)) &&
      (typeof p.version !== 'string' || !/^[1-9][0-9]{0,18}$/.test(p.version))
    )
      throw new AccountError(400, 'Version erforderlich.');
    if (
      action === 'revoke' &&
      p.sessionId !== 'all' &&
      (typeof p.sessionId !== 'string' || !/^[a-f0-9-]{36}$/.test(p.sessionId))
    )
      throw new AccountError(400, 'Ungültige Sitzung.');
    try {
      return await this.transaction(
        admin,
        admin ? (p.id as string | undefined) : undefined,
        async (c, id) => {
          if (admin && this.database.schemaVersion >= 8)
            await activityContext(
              c,
              'admin.user.' + String(action),
              null,
              'admin',
            );
          if (!admin && action === 'revoke' && this.database.schemaVersion >= 8)
            await activityContext(c, 'security.session.revoke', null, 'admin');
          if (action === 'create') {
            const row = (
              await c.query(
                `INSERT INTO gf.users(username,display_name,email,role,password_hash,temporary_expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '24 hours') RETURNING ${columns}`,
                [name, display, mail, p.role, hash],
              )
            ).rows[0];
            await c.query(
              `INSERT INTO gf.user_preferences(user_id,value) SELECT $1,value || $2::jsonb FROM gf.household_preferences WHERE singleton`,
              [
                row.id,
                JSON.stringify(personalDefaults(this.database.timezone)),
              ],
            );
            if (admin && this.database.schemaVersion >= 8)
              await c.query('SELECT gf.activity_admin_note($1)', [row.id]);
            return row;
          }
          const old = (
            await c.query(
              'SELECT role,active,version::text FROM gf.users WHERE id=$1',
              [id],
            )
          ).rows[0];
          if (!old) throw new AccountError(404, 'Konto nicht gefunden.');
          if (action !== 'revoke' && old.version !== p.version)
            throw new AccountError(
              409,
              'Konto wurde geändert. Bitte aktualisieren.',
            );
          let revoke = action === 'reset';
          if (action === 'update') {
            if (
              admin &&
              old.active &&
              old.role === 'admin' &&
              (!p.active || p.role !== 'admin') &&
              !(
                await c.query(
                  "SELECT 1 FROM gf.users WHERE active AND role='admin' AND id<>$1",
                  [id],
                )
              ).rowCount
            )
              throw new AccountError(
                409,
                'Der letzte aktive Administrator muss erhalten bleiben.',
              );
            if (admin) {
              revoke = old.role !== p.role || old.active !== p.active;
              await c.query(
                'UPDATE gf.users SET display_name=$1,email=$2,role=$3,active=$4,version=version+1 WHERE id=$5',
                [display, mail, p.role, p.active, id],
              );
            } else
              await c.query(
                'UPDATE gf.users SET display_name=$1,email=$2,version=version+1 WHERE id=$3',
                [display, mail, id],
              );
          } else if (action === 'reset')
            await c.query(
              "UPDATE gf.users SET password_hash=$1,must_change_password=true,temporary_expires_at=now()+interval '24 hours',version=version+1 WHERE id=$2",
              [hash, id],
            );
          if (revoke || action === 'revoke')
            await c.query(
              'UPDATE gf.sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL AND ($2::uuid IS NULL OR id=$2)',
              [id, revoke || p.sessionId === 'all' ? null : p.sessionId],
            );
          if (
            (admin || action === 'revoke') &&
            this.database.schemaVersion >= 8
          )
            await c.query('SELECT gf.activity_admin_note($1)', [id]);
          return {
            ...(
              await c.query(`SELECT ${columns} FROM gf.users WHERE id=$1`, [id])
            ).rows[0],
            reauthenticate:
              id === currentActor()!.userId &&
              (revoke ||
                (action === 'revoke' &&
                  (p.sessionId === 'all' ||
                    !!(
                      await c.query(
                        'SELECT 1 FROM gf.sessions WHERE id=$1 AND token_hash=$2',
                        [p.sessionId, currentActor()!.sessionHash],
                      )
                    ).rowCount))),
          };
        },
      );
    } catch (e) {
      if (e instanceof AccountError) throw e;
      if ((e as { code?: string }).code === '23505')
        throw new AccountError(
          409,
          'Benutzername bereits vergeben; auch deaktivierte Namen bleiben reserviert.',
        );
      throw e;
    }
  }
}
