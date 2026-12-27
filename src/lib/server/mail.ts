import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { currentActor, lockActor } from './auth-context.ts';
import { Database } from './database/database.ts';
import { AccountError } from './users.ts';
import { exactQuantity, compactUnit } from '../activity-presentation.ts';
import {
  decryptMailPassword,
  encryptMailPassword,
  readMailKey,
  MailKeyUnavailable,
} from './mail-key.ts';
import { nextMailSlot, validateMailSchedule } from './mail-schedule.ts';
import {
  classifySmtpFailure,
  retryDelaysMs,
  smtpDeadlineMs,
  smtpTransport,
  validateSmtpConfiguration,
  validMailAddress,
  type SmtpConfiguration,
} from './mail-transport.ts';

export const mailKinds = [
  'due',
  'minimum',
  'exhausted',
  'shoppingCompleted',
  'stockChanged',
  'off',
  'backupSuccess',
  'backupFailure',
] as const;
export type MailKind = (typeof mailKinds)[number];
export type MailPreferencesInput = {
  enabled: boolean;
  events: Partial<Record<MailKind, boolean>>;
  frequency: 'immediate' | 'daily' | 'weekly';
  time: string;
  timezone: string;
  weekday: number;
};
type Options = {
  keyPath?: string;
  ca?: string;
  blocked?: () => boolean;
  now?: () => number;
  appOrigin?: string;
  onFailure?: () => void;
};
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new AccountError(400, 'Ungültige Angaben.');
  return value as Record<string, unknown>;
}
function keys(value: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(value).some((k) => !allowed.includes(k)))
    throw new AccountError(400, 'Ungültige Angaben.');
}
function conflict() {
  return new AccountError(409, 'Der Stand wurde geändert. Bitte neu laden.');
}
function revision(value: unknown) {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,18}$/.test(value))
    throw new AccountError(400, 'Ungültige Version.');
}
function confirmed(p: Record<string, unknown>, generation: string): boolean {
  return (
    !!p.active &&
    validMailAddress(p.email) &&
    p.confirmed_address === p.email &&
    String(p.confirmed_revision) === String(p.revision) &&
    p.confirmed_generation === generation &&
    p.confirmed_lead_days === p.effective_lead_days &&
    !!p.confirmed_at
  );
}
function title(kind: string, facts: Record<string, unknown>): string {
  const labels: Record<string, string> = {
    due: 'Datumshinweis',
    minimum: 'Mindestbestand unterschritten',
    exhausted: 'Produkt vollständig aufgebraucht',
    shoppingCompleted: 'Einkauf abgeschlossen',
    stockChanged: 'Bestand geändert',
    off: 'Produkthinweis',
    backupSuccess: 'Backup erfolgreich',
    backupFailure: 'Backup fehlgeschlagen',
  };
  return String(
    facts.title ??
      (labels[kind] ?? 'Aktivität') +
        (facts.name ? ': ' + String(facts.name) : ''),
  ).slice(0, 200);
}
export class Mail {
  readonly database: Database;
  private readonly options: Options;
  private readonly now: () => number;
  private readonly appOrigin?: string;
  private running = false;
  private sending?: Promise<void>;
  private verifying = false;
  private stopped = false;
  private activeTransport?: Awaited<ReturnType<typeof smtpTransport>>;
  constructor(database: Database, options: Options = {}) {
    this.database = database;
    this.options = options;
    this.now = options.now ?? Date.now;
    if (options.appOrigin && options.appOrigin.length <= 2048) {
      try {
        const parsed = new URL(options.appOrigin);
        if (
          !parsed.username &&
          !parsed.password &&
          parsed.pathname === '/' &&
          !parsed.search &&
          !parsed.hash &&
          (parsed.protocol === 'https:' ||
            (parsed.protocol === 'http:' &&
              ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)))
        )
          this.appOrigin = parsed.origin;
      } catch {
        /* No untrusted link fallback. */
      }
    }
  }
  private async personal<T>(
    admin: boolean,
    work: (c: PoolClient, id: string) => Promise<T>,
  ) {
    const actor = currentActor();
    if (!actor || actor.mustChangePassword)
      throw new AccountError(401, 'Anmeldung erforderlich.');
    if (admin && actor.role !== 'admin')
      throw new AccountError(403, 'Administrator erforderlich.');
    return this.database.transaction(async (c) => {
      await c.query('SELECT id FROM gf.users WHERE id=$1 FOR UPDATE', [
        actor.userId,
      ]);
      try {
        await lockActor(c, admin ? 'smtp.manage' : 'profile.mail');
      } catch {
        throw new AccountError(
          403,
          'Sitzung oder Berechtigung nicht mehr gültig.',
        );
      }
      return work(c, actor.userId);
    });
  }
  private async preferencesRow(c: PoolClient, id: string, write = false) {
    await c.query(
      'INSERT INTO gf.mail_preferences(user_id,timezone) VALUES($1,$2) ON CONFLICT DO NOTHING',
      [id, this.database.timezone],
    );
    return (
      await c.query(
        `SELECT p.*,u.email,u.active,u.role,a.generation,coalesce((up.value->>'leadDays')::integer,(h.value->>'leadDays')::integer,3) AS effective_lead_days FROM gf.mail_preferences p JOIN gf.users u ON u.id=p.user_id LEFT JOIN gf.user_preferences up ON up.user_id=p.user_id CROSS JOIN gf.auth_state a CROSS JOIN gf.household_preferences h WHERE p.user_id=$1 FOR ${write ? 'UPDATE' : 'SHARE'} OF p`,
        [id],
      )
    ).rows[0];
  }
  async profile() {
    return this.personal(false, async (c, id) => {
      const p = await this.preferencesRow(c, id);
      return {
        revision: String(p.revision),
        enabled: p.enabled,
        events: p.events,
        frequency: p.frequency,
        time: p.local_time,
        timezone: p.timezone,
        weekday: p.weekday,
        leadDays: p.effective_lead_days,
        address: p.email,
        confirmed: confirmed(p, p.generation),
        confirmedAt: confirmed(p, p.generation) ? p.confirmed_at : null,
      };
    });
  }
  async saveProfile(raw: unknown) {
    const p = object(raw);
    revision(p.revision);
    keys(p, [
      'revision',
      'enabled',
      'events',
      'frequency',
      'time',
      'timezone',
      'weekday',
    ]);
    const events = object(p.events);
    if (
      typeof p.enabled !== 'boolean' ||
      Object.entries(events).some(
        ([k, v]) =>
          !mailKinds.includes(k as MailKind) || typeof v !== 'boolean',
      )
    )
      throw new AccountError(400, 'Ungültige Ereignisauswahl.');
    try {
      validateMailSchedule(p as unknown as MailPreferencesInput);
    } catch {
      throw new AccountError(400, 'Ungültiger Zustellrhythmus.');
    }
    return this.personal(false, async (c, id) => {
      const old = await this.preferencesRow(c, id, true);
      if (String(p.revision) !== String(old.revision)) throw conflict();
      if (
        old.role !== 'admin' &&
        Object.entries(events).some(([k, v]) => k.startsWith('backup') && v)
      )
        throw new AccountError(
          403,
          'Backupmeldungen sind Administratoren vorbehalten.',
        );
      await c.query(
        `UPDATE gf.mail_preferences SET revision=revision+1,enabled=$2,events=$3,frequency=$4,local_time=$5,timezone=$6,weekday=$7,confirmed_address=NULL,confirmed_revision=NULL,confirmed_generation=NULL,confirmed_at=NULL,confirmed_lead_days=NULL WHERE user_id=$1`,
        [
          id,
          p.enabled,
          JSON.stringify(events),
          p.frequency,
          p.time,
          p.timezone,
          p.weekday,
        ],
      );
      await c.query(
        "UPDATE gf.mail_outbox SET state='suppressed',finished_at=clock_timestamp(),last_error='preferences_changed' WHERE user_id=$1 AND job_kind='digest' AND state IN ('pending','leased','retry_wait')",
        [id],
      );
      await c.query('DELETE FROM gf.mail_schedule WHERE user_id=$1', [id]);
      return { saved: true, confirmationRequired: true };
    });
  }
  async confirmProfile(raw: unknown) {
    const p = object(raw);
    revision(p.revision);
    keys(p, ['revision', 'address', 'confirm']);
    if (p.confirm !== true)
      throw new AccountError(
        400,
        'Empfänger und Kanal ausdrücklich bestätigen.',
      );
    return this.personal(false, async (c, id) => {
      const current = await this.preferencesRow(c, id, true);
      if (
        String(p.revision) !== String(current.revision) ||
        !current.email ||
        p.address !== current.email
      )
        throw conflict();
      if (!validMailAddress(current.email))
        throw new AccountError(
          400,
          'Eine einzelne Profiladresse ohne Anzeigename oder Empfängerliste verwenden.',
        );
      if (confirmed(current, current.generation))
        return { confirmed: true, address: current.email };
      await c.query(
        'UPDATE gf.mail_preferences SET revision=revision+1,confirmed_address=$2,confirmed_revision=revision+1,confirmed_generation=$3,confirmed_at=clock_timestamp(),confirmed_lead_days=$4 WHERE user_id=$1',
        [id, current.email, current.generation, current.effective_lead_days],
      );
      await c.query(
        "UPDATE gf.mail_outbox SET state='suppressed',finished_at=clock_timestamp(),last_error='confirmation_changed' WHERE user_id=$1 AND state IN ('pending','leased','retry_wait')",
        [id],
      );
      await c.query('DELETE FROM gf.mail_schedule WHERE user_id=$1', [id]);
      return { confirmed: true, address: current.email };
    });
  }
  async admin() {
    return this.personal(true, async (c) => {
      const config = (
        await c.query(
          'SELECT version::text,enabled,host,port,tls_mode,relay,username,sender_name,sender_address,password_cipher IS NOT NULL AS "passwordConfigured",verified_version::text,verified_at,status FROM gf.smtp_config WHERE singleton',
        )
      ).rows[0];
      const control = (
        await c.query(
          'SELECT paused,reason,approved_generation=(SELECT generation FROM gf.auth_state WHERE singleton) AS "generationApproved" FROM gf.mail_control WHERE singleton',
        )
      ).rows[0];
      const counts = (
        await c.query(
          'SELECT state,count(*)::text AS count FROM gf.mail_outbox GROUP BY state ORDER BY state',
        )
      ).rows;
      const errors = (
        await c.query(
          'SELECT last_error AS code,count(*)::text AS count FROM gf.mail_outbox WHERE last_error IS NOT NULL GROUP BY last_error ORDER BY max(created_at) DESC LIMIT 20',
        )
      ).rows;
      let keyReady = false;
      try {
        const key = await readMailKey(this.options.keyPath);
        const secret = (
          await c.query(
            'SELECT password_cipher,key_id FROM gf.smtp_config WHERE singleton',
          )
        ).rows[0];
        if (secret.key_id && secret.key_id !== key.keyId)
          throw Error('mail_key_unavailable');
        if (secret.password_cipher)
          decryptMailPassword(secret.password_cipher, key);
        keyReady = true;
      } catch {
        /* Core operations remain available. */
      }
      return { config, control, counts, errors, keyReady };
    });
  }
  async saveConfig(raw: unknown) {
    const p = object(raw);
    revision(p.version);
    keys(p, [
      'version',
      'host',
      'port',
      'tls_mode',
      'relay',
      'username',
      'sender_name',
      'sender_address',
      'password',
      'clearPassword',
    ]);
    if (
      typeof p.password !== 'string' ||
      typeof p.clearPassword !== 'boolean' ||
      (p.clearPassword && p.password)
    )
      throw new AccountError(400, 'Passwortaktion ist ungültig.');
    if (Buffer.byteLength(p.password as string, 'utf8') > 2048)
      throw new AccountError(400, 'SMTP-Passwort ist zu lang.');
    try {
      validateSmtpConfiguration(p as unknown as SmtpConfiguration);
    } catch {
      throw new AccountError(400, 'SMTP-Konfiguration ist ungültig.');
    }
    // Load external key only after authenticating the administrator, before saving.
    return this.personal(true, async (c) => {
      const key = await readMailKey(this.options.keyPath);
      const old = (
        await c.query('SELECT * FROM gf.smtp_config WHERE singleton FOR UPDATE')
      ).rows[0];
      if (String(old.version) !== String(p.version)) throw conflict();
      if (old.key_id && old.key_id !== key.keyId)
        throw new AccountError(
          409,
          'Mail-Schlüssel passt nicht. Kontrollierte Operator-Rotation erforderlich.',
        );
      const cipher = p.clearPassword
        ? null
        : p.password
          ? encryptMailPassword(p.password as string, key)
          : old.password_cipher;
      await c.query(
        `UPDATE gf.smtp_config SET version=version+1,enabled=false,host=$1,port=$2,tls_mode=$3,relay=$4,username=$5,sender_name=$6,sender_address=$7,password_cipher=$8,key_id=$9,verified_version=NULL,verified_at=NULL,status='saved' WHERE singleton`,
        [
          p.host,
          p.port,
          p.tls_mode,
          p.relay,
          p.username,
          p.sender_name,
          p.sender_address,
          cipher === null ? null : JSON.stringify(cipher),
          key.keyId,
        ],
      );
      await c.query(
        "UPDATE gf.mail_control SET paused=true,reason='configuration_changed' WHERE singleton",
      );
      await c.query("SELECT gf.mail_admin_note('admin.smtp.save')");
      return { saved: true, enabled: false };
    });
  }
  async verify() {
    if (this.verifying || this.sending)
      throw new AccountError(
        429,
        'SMTP wird bereits verwendet. Bitte Status prüfen.',
      );
    if (this.stopped || this.options.blocked?.())
      throw new AccountError(409, 'SMTP ist derzeit gesperrt.');
    this.verifying = true;
    const owner = randomUUID();
    let acquired = false;
    let transport: Awaited<ReturnType<typeof smtpTransport>> | undefined;
    try {
      const config = await this.personal(true, async (c) => {
        const lease = (
          await c.query(
            'SELECT lease_until>clock_timestamp() AS active FROM gf.mail_control WHERE singleton FOR UPDATE',
          )
        ).rows[0];
        if (lease.active)
          throw new AccountError(
            429,
            'SMTP wird bereits verwendet. Bitte Status prüfen.',
          );
        const config = (
          await c.query('SELECT * FROM gf.smtp_config WHERE singleton')
        ).rows[0] as SmtpConfiguration;
        await c.query(
          "UPDATE gf.mail_control SET lease_owner=$1,lease_until=clock_timestamp()+interval '60 seconds' WHERE singleton",
          [owner],
        );
        acquired = true;
        return config;
      });
      let ok = false,
        code = 'mail_key_unavailable';
      try {
        transport = await smtpTransport(
          config,
          this.options.keyPath,
          this.options.ca,
        );
        this.activeTransport = transport;
        if (this.stopped || this.options.blocked?.())
          throw Error('mail_stopped');
        await this.deadline(transport.verify(), () => transport?.close());
        ok = true;
        code = 'verified';
      } catch (e) {
        if (!(e instanceof MailKeyUnavailable)) {
          code = classifySmtpFailure(e).code;
          if (code === 'smtp_acceptance_unknown')
            code = 'smtp_verification_failed';
        }
      }
      transport?.close();
      return await this.personal(true, async (c) => {
        const saved = await c.query(
          'UPDATE gf.smtp_config SET verified_version=CASE WHEN $2 THEN version ELSE NULL END,verified_at=clock_timestamp(),status=$3 WHERE singleton AND version=$1 RETURNING version',
          [config.version, ok, code],
        );
        if (!saved.rowCount) throw conflict();
        await c.query("SELECT gf.mail_admin_note('admin.smtp.verify')");
        return { ok, status: code };
      });
    } finally {
      transport?.close();
      if (this.activeTransport === transport) this.activeTransport = undefined;
      if (acquired)
        await this.database
          .transaction(async (c) => {
            await c.query(
              'UPDATE gf.mail_control SET lease_owner=NULL,lease_until=NULL WHERE singleton AND lease_owner=$1',
              [owner],
            );
          })
          .catch(() => {
            /* A crashed verification lease expires without any mail to retry. */
          });
      this.verifying = false;
    }
  }
  async control(raw: unknown) {
    const p = object(raw);
    revision(p.version);
    keys(p, ['action', 'version']);
    if (!['enable', 'pause', 'reactivate'].includes(String(p.action)))
      throw new AccountError(400, 'Ungültige Versandaktion.');
    return this.personal(true, async (c) => {
      const config = (
        await c.query('SELECT * FROM gf.smtp_config WHERE singleton FOR UPDATE')
      ).rows[0];
      if (String(p.version) !== String(config.version)) throw conflict();
      if (p.action === 'pause') {
        await c.query(
          'UPDATE gf.smtp_config SET enabled=false WHERE singleton',
        );
        await c.query(
          "UPDATE gf.mail_control SET paused=true,reason='administrator' WHERE singleton",
        );
      } else {
        if (this.options.blocked?.())
          throw new AccountError(409, 'Bestands-Restore zuerst bestätigen.');
        const key = await readMailKey(this.options.keyPath);
        if (config.key_id !== key.keyId)
          throw new AccountError(409, 'Mail-Schlüssel passt nicht.');
        if (config.password_cipher)
          decryptMailPassword(config.password_cipher, key);
        if (String(config.verified_version) !== String(config.version))
          throw new AccountError(
            409,
            'Verbindung zuerst erfolgreich überprüfen.',
          );
        const control = (
          await c.query(
            'SELECT *,approved_generation=(SELECT generation FROM gf.auth_state WHERE singleton) AS current FROM gf.mail_control WHERE singleton FOR UPDATE',
          )
        ).rows[0];
        if (!control.current && p.action !== 'reactivate')
          throw new AccountError(
            409,
            'Separate Mailreaktivierung nach Restore erforderlich.',
          );
        await this.quarantine(c);
        const enable = p.action === 'enable';
        await c.query(
          'UPDATE gf.mail_control SET paused=$1,reason=$2,approved_generation=(SELECT generation FROM gf.auth_state WHERE singleton),activated_at=CASE WHEN $3 THEN clock_timestamp() ELSE activated_at END WHERE singleton',
          [!enable, enable ? 'active' : 'administrator', enable],
        );
        await c.query('UPDATE gf.smtp_config SET enabled=$1 WHERE singleton', [
          enable,
        ]);
        // Only safe, untransferred jobs may follow a corrected configuration.
        if (enable)
          await c.query(
            "UPDATE gf.mail_outbox SET config_version=$1 WHERE state IN ('pending','retry_wait') AND writer_generation=(SELECT generation FROM gf.auth_state WHERE singleton)",
            [config.version],
          );
      }
      await c.query('SELECT gf.mail_admin_note($1)', [
        'admin.smtp.' + p.action,
      ]);
      return { enabled: p.action === 'enable' };
    });
  }
  async test(raw: unknown) {
    const p = object(raw);
    keys(p, ['requestId']);
    if (
      typeof p.requestId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        p.requestId,
      )
    )
      throw new AccountError(400, 'Ungültige Testanforderung.');
    const requestId = p.requestId.toLowerCase();
    return this.personal(true, async (c, id) => {
      const preferences = await this.preferencesRow(c, id);
      if (!confirmed(preferences, preferences.generation))
        throw new AccountError(
          409,
          'Eigene aktuelle Profiladresse zuerst bestätigen.',
        );
      const config = (
        await c.query('SELECT * FROM gf.smtp_config WHERE singleton')
      ).rows[0];
      if (String(config.verified_version) !== String(config.version))
        throw new AccountError(409, 'Verbindung zuerst überprüfen.');
      await c.query(
        'SELECT singleton FROM gf.mail_control WHERE singleton FOR UPDATE',
      );
      const prior = await c.query(
        "SELECT id,state FROM gf.mail_outbox WHERE user_id=$1 AND job_kind='test' AND logical_slot=$2",
        [id, requestId],
      );
      if (prior.rowCount) return prior.rows[0];
      if (this.options.blocked?.())
        throw new AccountError(409, 'Restore ist noch nicht bestätigt.');
      const control = (
        await c.query(
          'SELECT approved_generation=(SELECT generation FROM gf.auth_state WHERE singleton) AS current FROM gf.mail_control WHERE singleton',
        )
      ).rows[0];
      if (!control.current)
        throw new AccountError(
          409,
          'Mailreaktivierung nach Restore erforderlich.',
        );
      const key = await readMailKey(this.options.keyPath);
      if (config.key_id !== key.keyId)
        throw new AccountError(409, 'Mail-Schlüssel passt nicht.');
      const rate = (
        await c.query(
          "SELECT count(*) FILTER(WHERE created_at>clock_timestamp()-interval '1 minute' AND user_id=$1)::integer AS personal,count(*)::integer AS household FROM gf.mail_outbox WHERE job_kind='test' AND created_at>clock_timestamp()-interval '1 hour'",
          [id],
        )
      ).rows[0];
      if (rate.personal >= 1 || rate.household >= 3)
        throw new AccountError(429, 'Testmail-Limit erreicht.');
      const count = (
        await c.query(
          "SELECT count(*)::integer AS n FROM gf.mail_outbox WHERE state IN ('pending','leased','dispatching','retry_wait')",
        )
      ).rows[0].n;
      if (count >= 5000) throw new AccountError(429, 'Warteschlange voll.');
      if (
        !(
          await c.query(
            "INSERT INTO gf.mail_windows(user_id,job_kind,logical_slot) VALUES($1,'test',$2) ON CONFLICT DO NOTHING RETURNING logical_slot",
            [id, requestId],
          )
        ).rowCount
      )
        return { state: 'expired', idempotentReplay: true };
      const job = randomUUID();
      await c.query("SELECT gf.mail_admin_note('admin.smtp.test')");
      return (
        await c.query(
          `INSERT INTO gf.mail_outbox(id,user_id,job_kind,logical_slot,recipient,preference_revision,config_version,message_id,subject,body) VALUES($1,$2,'test',$3,$4,$5,$6,$7,'GrocyFlow: angeforderte Testmail','Diese Testmail wurde ausdrücklich im eigenen Administrationsprofil angefordert.') RETURNING id,state`,
          [
            job,
            id,
            requestId,
            preferences.email,
            preferences.revision,
            config.version,
            '<' + job + '@grocyflow.invalid>',
          ],
        )
      ).rows[0];
    });
  }
  private async deadline<T>(
    promise: Promise<T>,
    close: () => void,
  ): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            close();
            reject(Error('smtp_deadline'));
          }, smtpDeadlineMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  private async quarantine(c: PoolClient) {
    await c.query(
      "UPDATE gf.mail_outbox SET state='quarantined',finished_at=clock_timestamp(),last_error='restore_generation' WHERE writer_generation<>(SELECT generation FROM gf.auth_state WHERE singleton) AND state NOT IN ('accepted','unknown','quarantined')",
    );
    await c.query(
      'UPDATE gf.notification_events SET quarantined_at=clock_timestamp() WHERE writer_generation<>(SELECT generation FROM gf.auth_state WHERE singleton) AND quarantined_at IS NULL',
    );
    await c.query(
      'DELETE FROM gf.mail_schedule WHERE user_id IN (SELECT user_id FROM gf.mail_preferences WHERE confirmed_generation IS DISTINCT FROM (SELECT generation FROM gf.auth_state WHERE singleton))',
    );
  }
  private async barrier() {
    return this.database.transaction(async (c) => {
      const state = (
        await c.query(
          'SELECT *,approved_generation=(SELECT generation FROM gf.auth_state WHERE singleton) AS current FROM gf.mail_control WHERE singleton FOR UPDATE',
        )
      ).rows[0];
      if (!state.current) {
        await this.quarantine(c);
        await c.query(
          "UPDATE gf.mail_control SET paused=true,reason='restore_confirmation_required',lease_owner=NULL,lease_until=NULL WHERE singleton",
        );
      }
      const expired = (
        await c.query(
          "UPDATE gf.mail_outbox SET state='unknown',finished_at=clock_timestamp(),last_error='dispatch_lease_expired' WHERE state='dispatching' AND lease_until<clock_timestamp() RETURNING id",
        )
      ).rows.map((r) => r.id);
      if (expired.length) await this.markUncertain(c, expired);
      await c.query(
        "UPDATE gf.mail_outbox SET state='pending',lease_owner=NULL,lease_until=NULL WHERE state='leased' AND lease_until<clock_timestamp()",
      );
      return state.current;
    });
  }
  private async markUncertain(c: PoolClient, ids: string[]) {
    await c.query(
      "UPDATE gf.notification_delivery_state d SET uncertain=true FROM gf.mail_outbox_items i JOIN gf.mail_outbox o ON o.id=i.outbox_id WHERE o.id=ANY($1::uuid[]) AND d.user_id=o.user_id AND d.event_id=i.event_id AND d.channel='email' AND NOT d.uncertain",
      [ids],
    );
  }
  private async project() {
    await this.database.transaction(async (c) => {
      // Adopt only actually retained, still-active condition notices. This is
      // labelled current state, not historical activity replay or invented data.
      // The generation prefix also keeps a restore's new state separate.
      await c.query(`INSERT INTO gf.notification_events(source_kind,source_key,kind,scope,facts)
        SELECT 'notice','current:'||a.generation::text||':'||n.id::text,n.kind,'business',jsonb_build_object('noticeId',n.id::text,'key',n.key,'generation',n.generation::text,'title',n.title,'target',n.target,'currentState',true)
        FROM gf.notification_conditions nc JOIN gf.notifications n ON n.key=nc.key AND n.generation=nc.generation CROSS JOIN gf.auth_state a
        WHERE nc.active AND n.kind IN ('due','minimum','off','exhausted') AND NOT EXISTS(SELECT 1 FROM gf.notification_events e WHERE e.source_kind='notice' AND e.quarantined_at IS NULL AND e.writer_generation=a.generation AND e.kind=n.kind AND e.facts->>'key'=nc.key AND e.facts->>'generation'=nc.generation::text)
        ORDER BY n.id LIMIT 25 ON CONFLICT DO NOTHING`);
      await c.query(`WITH pending AS MATERIALIZED (
        SELECT * FROM gf.notification_events WHERE projected_at IS NULL AND quarantined_at IS NULL AND writer_generation=(SELECT generation FROM gf.auth_state WHERE singleton) ORDER BY id LIMIT 25 FOR UPDATE SKIP LOCKED
      ), projected AS (
        INSERT INTO gf.notifications(key,generation,kind,severity,title,target,source_event_id)
        SELECT 'event:'||id::text,1,kind,'info',left(coalesce(facts->>'title',CASE WHEN kind='stockChanged' THEN 'Bestand geändert: '||coalesce(facts->>'name','Produkt') ELSE 'Einkauf abgeschlossen' END),200),
        CASE WHEN facts ? 'productId' THEN jsonb_build_object('productId',facts->>'productId') ELSE '{}'::jsonb END,id
        FROM pending WHERE source_kind='command' AND EXISTS(SELECT 1 FROM gf.users u JOIN gf.user_preferences up ON up.user_id=u.id WHERE u.active AND up.value->>pending.kind='true') ON CONFLICT DO NOTHING RETURNING source_event_id
      ) UPDATE gf.notification_events e SET projected_at=clock_timestamp() FROM pending p WHERE e.id=p.id`);
    });
  }
  private async schedule() {
    // Personal fanout happens here, never in the inventory transaction.
    const users = await this.database.read(
      `SELECT p.user_id FROM gf.mail_preferences p JOIN gf.users u ON u.id=p.user_id LEFT JOIN gf.user_preferences up ON up.user_id=p.user_id CROSS JOIN gf.household_preferences h LEFT JOIN gf.mail_schedule s ON s.user_id=p.user_id WHERE u.active AND p.enabled AND p.confirmed_at IS NOT NULL AND p.confirmed_address=u.email AND p.confirmed_revision=p.revision AND p.confirmed_lead_days=coalesce((up.value->>'leadDays')::integer,(h.value->>'leadDays')::integer,3) AND p.confirmed_generation=(SELECT generation FROM gf.auth_state WHERE singleton) AND (s.user_id IS NULL OR s.next_due<=$1 OR s.revision<>p.revision) ORDER BY s.next_due NULLS FIRST,p.user_id LIMIT 25`,
      [new Date(this.now())],
    );
    for (const user of users) {
      if (this.stopped || this.options.blocked?.()) return;
      await this.database.transaction(async (c) => {
        const locked = await c.query(
          'SELECT id FROM gf.users WHERE id=$1 FOR SHARE SKIP LOCKED',
          [user.user_id],
        );
        if (!locked.rowCount) return;
        const p = await this.preferencesRow(c, user.user_id);
        if (!p.enabled || !confirmed(p, p.generation)) return;
        const control = (
          await c.query(
            'SELECT *,approved_generation=(SELECT generation FROM gf.auth_state WHERE singleton) AS current FROM gf.mail_control WHERE singleton FOR UPDATE',
          )
        ).rows[0];
        const config = (
          await c.query('SELECT * FROM gf.smtp_config WHERE singleton')
        ).rows[0];
        if (
          !control.current ||
          (control.paused && control.reason !== 'queue_capacity') ||
          !config.enabled
        )
          return;
        const count = (
          await c.query(
            "SELECT count(*)::integer AS n FROM gf.mail_outbox WHERE state IN ('pending','leased','dispatching','retry_wait')",
          )
        ).rows[0].n;
        if (count >= 5000) {
          await c.query(
            "UPDATE gf.mail_control SET paused=true,reason='queue_capacity' WHERE singleton",
          );
          return;
        }
        if (control.paused && control.reason === 'queue_capacity')
          await c.query(
            "UPDATE gf.mail_control SET paused=false,reason='active' WHERE singleton",
          );
        const schedule = (
          await c.query(
            'SELECT * FROM gf.mail_schedule WHERE user_id=$1 FOR UPDATE',
            [user.user_id],
          )
        ).rows[0];
        const next = nextMailSlot(
          {
            frequency: p.frequency,
            time: p.local_time,
            timezone: p.timezone,
            weekday: p.weekday,
          },
          this.now(),
        );
        if (!schedule || String(schedule.revision) !== String(p.revision)) {
          await c.query(
            'INSERT INTO gf.mail_schedule(user_id,revision,next_due,last_slot) VALUES($1,$2,$3,$4) ON CONFLICT(user_id) DO UPDATE SET revision=excluded.revision,next_due=excluded.next_due,last_slot=excluded.last_slot',
            [user.user_id, p.revision, next.instant, next.slot],
          );
          return;
        }
        if (new Date(schedule.next_due).getTime() > this.now()) return;
        // Discrete activities: consent cutoff and seven-day catchup. Active conditions
        // may be repeated in later calendar digests, but not within one logical slot.
        const events = (
          await c.query(
            `SELECT e.* FROM gf.notification_events e WHERE e.quarantined_at IS NULL AND e.writer_generation=$2 AND (e.scope='business' OR $3='admin') AND $4::jsonb->>e.kind='true'
        AND NOT EXISTS(SELECT 1 FROM gf.notification_delivery_state d WHERE d.user_id=$1 AND d.event_id=e.id AND d.channel='email' AND d.uncertain)
        AND (e.source_kind<>'notice' OR e.kind NOT IN ('due','minimum','off','exhausted') OR EXISTS(SELECT 1 FROM gf.notification_conditions nc WHERE nc.key=e.facts->>'key' AND nc.active AND nc.generation::text=e.facts->>'generation'))
        AND (e.kind<>'due' OR EXISTS(SELECT 1 FROM gf.stock_batches b JOIN gf.notification_conditions nc ON nc.key=e.facts->>'key' AND nc.generation::text=e.facts->>'generation' WHERE b.id=(e.facts->'target'->>'batchId')::bigint AND b.remaining>0 AND nc.fingerprint LIKE b.due_date::text||':'||b.date_kind||':%' AND b.due_date<=$8::date+$10::int)) AND (
          (e.occurred_at>=$5 AND e.occurred_at>=$6 AND NOT EXISTS(SELECT 1 FROM gf.notification_delivery_state d WHERE d.user_id=$1 AND d.event_id=e.id AND d.channel='email'))
          OR ($9<>'immediate' AND e.source_kind='notice' AND e.kind IN ('due','minimum','off','exhausted') AND NOT EXISTS(SELECT 1 FROM gf.notification_delivery_state d WHERE d.user_id=$1 AND d.event_id=e.id AND d.channel='email' AND d.logical_slot=$7))
        ) ORDER BY e.occurred_at,e.id LIMIT 101`,
            [
              user.user_id,
              p.generation,
              p.role,
              JSON.stringify(p.events),
              p.confirmed_at,
              new Date(this.now() - 7 * 86400000),
              schedule.last_slot,
              this.database.planningDay(),
              p.frequency,
              p.effective_lead_days,
            ],
          )
        ).rows;
        const newWindow =
          events.length &&
          (
            await c.query(
              "INSERT INTO gf.mail_windows(user_id,job_kind,logical_slot) VALUES($1,'digest',$2) ON CONFLICT DO NOTHING RETURNING logical_slot",
              [user.user_id, schedule.last_slot],
            )
          ).rowCount;
        if (newWindow) {
          const selected: typeof events = [];
          const id = randomUUID();
          let text = 'Deine GrocyFlow-Zusammenfassung\n\n';
          for (const e of events.slice(0, 100)) {
            const line =
              title(e.kind, e.facts) +
              (e.kind === 'stockChanged'
                ? ' · ' +
                  (String(e.facts.delta).startsWith('-') ? '' : '+') +
                  exactQuantity(e.facts.delta) +
                  ' ' +
                  compactUnit(e.facts.unit)
                : '') +
              '\n';
            // Base64 transfer encoding below bounds the wire size as well as
            // UTF-8 text, even for long international product/unit labels.
            if (Buffer.byteLength(text + line, 'utf8') > 40000) break;
            text += line;
            selected.push(e);
          }
          if (events.length > selected.length)
            text +=
              '\nMindestens ' +
              (events.length - selected.length) +
              ' weitere Aktivitäten sind in GrocyFlow verfügbar.';
          text += '\n\nVollständige Details nach Anmeldung in GrocyFlow.\n';
          if (this.appOrigin) text += this.appOrigin + '/\n';
          const inserted = await c.query(
            `INSERT INTO gf.mail_outbox(id,user_id,job_kind,logical_slot,recipient,preference_revision,config_version,message_id,subject,body) VALUES($1,$2,'digest',$3,$4,$5,$6,$7,'GrocyFlow: persönliche Zusammenfassung',$8) ON CONFLICT(user_id,job_kind,logical_slot) DO NOTHING RETURNING id`,
            [
              id,
              user.user_id,
              schedule.last_slot,
              p.email,
              p.revision,
              config.version,
              '<' + id + '@grocyflow.invalid>',
              text,
            ],
          );
          if (inserted.rowCount) {
            const ids = selected.map((e) => e.id);
            await c.query(
              "INSERT INTO gf.notification_delivery_state(user_id,event_id,channel,consent_revision,logical_slot,outbox_id) SELECT $1,id,'email',$3,$4,$5 FROM unnest($2::bigint[]) AS id ON CONFLICT(user_id,event_id,channel) DO UPDATE SET logical_slot=excluded.logical_slot,outbox_id=excluded.outbox_id",
              [user.user_id, ids, p.revision, schedule.last_slot, id],
            );
            await c.query(
              'INSERT INTO gf.mail_outbox_items(outbox_id,event_id) SELECT $1,id FROM unnest($2::bigint[]) AS id',
              [id, ids],
            );
          }
        }
        await c.query(
          'UPDATE gf.mail_schedule SET next_due=$2,last_slot=$3 WHERE user_id=$1',
          [user.user_id, next.instant, next.slot],
        );
      });
    }
  }
  private async pump() {
    if (this.verifying) return;
    const candidate = (
      await this.database.read(
        "SELECT id,user_id FROM gf.mail_outbox WHERE state IN ('pending','retry_wait') AND next_due<=clock_timestamp() ORDER BY next_due,id LIMIT 1",
      )
    )[0];
    if (!candidate) return;
    const owner = randomUUID();
    const claim = await this.database.transaction(async (c) => {
      if (
        !(
          await c.query(
            'SELECT id FROM gf.users WHERE id=$1 FOR SHARE SKIP LOCKED',
            [candidate.user_id],
          )
        ).rowCount
      )
        return;
      const p = await this.preferencesRow(c, candidate.user_id);
      const control = (
        await c.query(
          'SELECT *,lease_until>clock_timestamp() AS lease_active,approved_generation=(SELECT generation FROM gf.auth_state WHERE singleton) AS current FROM gf.mail_control WHERE singleton FOR UPDATE SKIP LOCKED',
        )
      ).rows[0];
      if (!control || !control.current || control.lease_active) return;
      const job = (
        await c.query(
          'SELECT * FROM gf.mail_outbox WHERE id=$1 FOR UPDATE SKIP LOCKED',
          [candidate.id],
        )
      ).rows[0];
      if (!job || !['pending', 'retry_wait'].includes(job.state)) return;
      // Wait for a prior window's in-flight result. In particular a lease
      // crossing its deadline between barrier and claim must not bypass unknown.
      if (
        (
          await c.query(
            "SELECT 1 FROM gf.mail_outbox_items i JOIN gf.mail_outbox_items prior ON prior.event_id=i.event_id JOIN gf.mail_outbox o ON o.id=prior.outbox_id WHERE i.outbox_id=$1 AND o.id<>$1 AND o.user_id=$2 AND o.state='dispatching' LIMIT 1",
            [job.id, job.user_id],
          )
        ).rowCount
      )
        return;
      const uncertainty = (
        await c.query(
          "SELECT 1 FROM gf.mail_outbox_items i JOIN gf.notification_delivery_state d ON d.event_id=i.event_id AND d.user_id=$2 AND d.channel='email' WHERE i.outbox_id=$1 AND d.uncertain LIMIT 1",
          [job.id, job.user_id],
        )
      ).rowCount;
      if (uncertainty) {
        await c.query(
          "UPDATE gf.mail_outbox SET state='suppressed',finished_at=clock_timestamp(),last_error='uncertain_source' WHERE id=$1",
          [job.id],
        );
        await c.query(
          "DELETE FROM gf.notification_delivery_state WHERE outbox_id=$1 AND channel='email' AND NOT uncertain",
          [job.id],
        );
        return;
      }
      const config = (
        await c.query('SELECT * FROM gf.smtp_config WHERE singleton')
      ).rows[0] as SmtpConfiguration & { enabled: boolean };
      if (
        !confirmed(p, p.generation) ||
        String(job.preference_revision) !== String(p.revision) ||
        job.recipient !== p.email ||
        job.writer_generation !== p.generation ||
        (job.job_kind === 'test' && p.role !== 'admin') ||
        (job.job_kind === 'digest' && !p.enabled)
      ) {
        await c.query(
          "UPDATE gf.mail_outbox SET state='suppressed',finished_at=clock_timestamp(),last_error='consent_invalid' WHERE id=$1",
          [job.id],
        );
        return;
      }
      if (
        String(job.config_version) !== String(config.version) ||
        ((!config.enabled ||
          (control.paused && control.reason !== 'queue_capacity')) &&
          job.job_kind !== 'test')
      )
        return;
      if (
        job.attempts >= 5 ||
        this.now() - new Date(job.created_at).getTime() > 86400000
      ) {
        await c.query(
          "UPDATE gf.mail_outbox SET state='failed',finished_at=clock_timestamp(),last_error='attempt_limit' WHERE id=$1",
          [job.id],
        );
        return;
      }
      await c.query(
        "UPDATE gf.mail_outbox SET state='leased',lease_owner=$2,lease_until=clock_timestamp()+interval '60 seconds' WHERE id=$1",
        [job.id, owner],
      );
      await c.query(
        "UPDATE gf.mail_control SET lease_owner=$1,lease_until=clock_timestamp()+interval '60 seconds' WHERE singleton",
        [owner],
      );
      return { job, config };
    });
    if (!claim) return;
    let transport: Awaited<ReturnType<typeof smtpTransport>>;
    try {
      transport = await smtpTransport(
        claim.config,
        this.options.keyPath,
        this.options.ca,
      );
    } catch {
      await this.database.transaction(async (c) => {
        await c.query(
          'SELECT singleton FROM gf.mail_control WHERE singleton FOR UPDATE',
        );
        await c.query(
          "UPDATE gf.mail_outbox SET state='pending',lease_owner=NULL,lease_until=NULL WHERE id=$1 AND lease_owner=$2 AND state='leased'",
          [candidate.id, owner],
        );
        await c.query(
          "UPDATE gf.mail_control SET paused=true,reason='mail_key_or_configuration',lease_owner=NULL,lease_until=NULL WHERE singleton AND lease_owner=$1",
          [owner],
        );
      });
      return;
    }
    this.activeTransport = transport;
    try {
      const started = await this.database.transaction(async (c) => {
        await c.query('SELECT id FROM gf.users WHERE id=$1 FOR SHARE', [
          candidate.user_id,
        ]);
        const p = await this.preferencesRow(c, candidate.user_id);
        const state = (
          await c.query(
            'SELECT o.*,m.paused,m.reason AS pause_reason,m.approved_generation,a.generation,s.enabled,s.version AS current_version FROM gf.mail_outbox o CROSS JOIN gf.mail_control m CROSS JOIN gf.auth_state a CROSS JOIN gf.smtp_config s WHERE o.id=$1 AND o.lease_owner=$2 AND m.lease_owner=$2 AND o.lease_until>clock_timestamp() FOR UPDATE OF m,o',
            [candidate.id, owner],
          )
        ).rows[0];
        if (
          !state ||
          this.stopped ||
          this.options.blocked?.() ||
          !confirmed(p, p.generation) ||
          String(state.preference_revision) !== String(p.revision) ||
          state.recipient !== p.email ||
          state.writer_generation !== p.generation ||
          state.approved_generation !== p.generation ||
          String(state.config_version) !== String(state.current_version) ||
          (state.job_kind === 'digest' &&
            (!p.enabled ||
              (state.paused && state.pause_reason !== 'queue_capacity') ||
              !state.enabled)) ||
          (state.job_kind === 'test' && p.role !== 'admin')
        )
          return false;
        return !!(
          await c.query(
            "UPDATE gf.mail_outbox SET state='dispatching',attempts=attempts+1,attempt_id=$3 WHERE id=$1 AND lease_owner=$2 AND state='leased' RETURNING id",
            [candidate.id, owner, randomUUID()],
          )
        ).rowCount;
      });
      if (!started) return;
      let outcome: { state: string; code: string | null; pause: boolean } = {
        state: 'accepted',
        code: null,
        pause: false,
      };
      try {
        const result = await this.deadline(
          transport.sendMail({
            from: {
              name: claim.config.sender_name,
              address: claim.config.sender_address,
            },
            to: { address: claim.job.recipient, name: '' },
            messageId: claim.job.message_id,
            subject: claim.job.subject,
            text: claim.job.body,
            textEncoding: 'base64',
            disableFileAccess: true,
            disableUrlAccess: true,
          }),
          () => transport.close(),
        );
        if (result.accepted.length !== 1)
          outcome = {
            state: 'failed',
            code: 'smtp_recipient_rejected',
            pause: false,
          };
      } catch (e) {
        outcome = classifySmtpFailure(e);
      }
      await this.database.transaction(async (c) => {
        await c.query(
          'SELECT singleton FROM gf.mail_control WHERE singleton FOR UPDATE',
        );
        const attempts = claim.job.attempts + 1;
        const terminal = outcome.state !== 'retry_wait' || attempts >= 5;
        await c.query(
          `UPDATE gf.mail_outbox SET state=$3,next_due=$4,last_error=$5,finished_at=CASE WHEN $6 THEN clock_timestamp() ELSE NULL END,lease_owner=NULL,lease_until=NULL WHERE id=$1 AND lease_owner=$2 AND state='dispatching'`,
          [
            candidate.id,
            owner,
            outcome.state === 'retry_wait' && attempts >= 5
              ? 'failed'
              : outcome.state,
            new Date(this.now() + retryDelaysMs[Math.min(attempts, 4)]),
            outcome.code,
            terminal,
          ],
        );
        if (outcome.state === 'unknown')
          await this.markUncertain(c, [candidate.id]);
        await c.query(
          'UPDATE gf.mail_control SET lease_owner=NULL,lease_until=NULL,paused=CASE WHEN $2 THEN true ELSE paused END,reason=CASE WHEN $2 THEN $3 ELSE reason END WHERE singleton AND lease_owner=$1',
          [owner, outcome.pause, outcome.code],
        );
      });
    } finally {
      transport.close();
      this.activeTransport = undefined;
    }
  }
  private async prune() {
    await this.database.transaction(async (c) => {
      await c.query(
        "UPDATE gf.mail_outbox SET state='failed',finished_at=clock_timestamp(),last_error='age_limit',body=NULL WHERE id IN (SELECT id FROM gf.mail_outbox WHERE state IN ('pending','retry_wait','leased') AND created_at<clock_timestamp()-interval '7 days' AND (lease_until IS NULL OR lease_until<clock_timestamp()) ORDER BY created_at LIMIT 1000 FOR UPDATE SKIP LOCKED)",
      );
      await c.query(
        "UPDATE gf.mail_outbox SET body=NULL WHERE id IN (SELECT id FROM gf.mail_outbox WHERE state IN ('accepted','failed','unknown','suppressed','quarantined') AND finished_at<clock_timestamp()-interval '7 days' AND body IS NOT NULL LIMIT 1000)",
      );
      const old = (
        await c.query(
          "SELECT id FROM gf.mail_outbox WHERE state IN ('accepted','failed','unknown','suppressed','quarantined') AND finished_at<clock_timestamp()-interval '30 days' ORDER BY finished_at LIMIT 1000 FOR UPDATE SKIP LOCKED",
        )
      ).rows.map((r) => r.id);
      if (old.length) {
        await c.query(
          'UPDATE gf.notification_delivery_state SET outbox_id=NULL WHERE outbox_id=ANY($1::uuid[])',
          [old],
        );
        await c.query('DELETE FROM gf.mail_outbox WHERE id=ANY($1::uuid[])', [
          old,
        ]);
      }
      // Dedupe lives longer than message metadata; source facts have no FK to
      // the independent 90-day/500-row In-App cache or permanent M3 journal.
      const events = (
        await c.query(
          "SELECT id FROM gf.notification_events e WHERE occurred_at<clock_timestamp()-interval '90 days' AND (projected_at IS NOT NULL OR quarantined_at IS NOT NULL) AND NOT EXISTS(SELECT 1 FROM gf.mail_outbox_items i WHERE i.event_id=e.id) AND NOT EXISTS(SELECT 1 FROM gf.notification_conditions nc WHERE e.quarantined_at IS NULL AND e.writer_generation=(SELECT generation FROM gf.auth_state WHERE singleton) AND nc.active AND nc.key=e.facts->>'key' AND nc.generation::text=e.facts->>'generation') ORDER BY id LIMIT 1000 FOR UPDATE SKIP LOCKED",
        )
      ).rows.map((r) => r.id);
      if (events.length) {
        await c.query(
          'DELETE FROM gf.notification_delivery_state WHERE event_id=ANY($1::bigint[])',
          [events],
        );
        await c.query(
          'DELETE FROM gf.notification_events WHERE id=ANY($1::bigint[])',
          [events],
        );
      }
      await c.query(
        "DELETE FROM gf.mail_windows WHERE (user_id,job_kind,logical_slot) IN (SELECT user_id,job_kind,logical_slot FROM gf.mail_windows WHERE created_at<clock_timestamp()-interval '90 days' LIMIT 1000)",
      );
    });
  }
  async tick(waitForSmtp = true) {
    if (this.running || this.stopped || this.options.blocked?.()) return;
    this.running = true;
    try {
      await this.barrier();
      await this.project();
      await this.schedule();
      await this.prune();
    } finally {
      this.running = false;
    }
    if (!this.stopped && !this.options.blocked?.() && !this.sending) {
      this.sending = this.pump().finally(() => {
        this.sending = undefined;
      });
      void this.sending.catch(() => {
        try {
          this.options.onFailure?.();
        } catch {
          /* Logging cannot change delivery state. */
        }
      });
    }
    if (waitForSmtp) await this.sending;
  }
  stop() {
    this.stopped = true;
    this.activeTransport?.close();
  }
  async shutdown() {
    this.stop();
    await this.drain();
  }
  async drain() {
    await this.sending?.catch(() => {});
  }
}
