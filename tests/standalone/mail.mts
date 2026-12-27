import assert from 'node:assert/strict';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { SMTPServer } from 'smtp-server';
import { migrate } from '../../scripts/db-migrate.mts';
import { Database } from '../../src/lib/server/database/database.ts';
import { provisionAdmin, Identity } from '../../src/lib/server/identity.ts';
import { withActor, lockActor } from '../../src/lib/server/auth-context.ts';
import { InventoryEngine } from '../../src/lib/server/inventory/engine.ts';
import { ShoppingEngine } from '../../src/lib/server/shopping/engine.ts';
import { Mail } from '../../src/lib/server/mail.ts';
import { createMailKey } from '../../src/lib/server/mail-key.ts';
import { AccountError } from '../../src/lib/server/users.ts';

if (process.env.GF_PG_DISPOSABLE !== '1')
  throw Error('Synthetic disposable database required');
const migrationUrl = process.env.GF_TEST_MIGRATION_URL!,
  runtimeUrl = process.env.GF_TEST_RUNTIME_URL!;
const owner = new pg.Client({ connectionString: migrationUrl });
await owner.connect();
await owner.query('SET ROLE gf_migration');
const temp = await mkdtemp(join(tmpdir(), 'grocyflow-mail-'));
let checks = 0;
async function check(name: string, work: () => Promise<void>) {
  await work();
  console.log(`ok mail ${++checks} - ${name}`);
}
await migrate(migrationUrl, 8);
await provisionAdmin(owner, {
  username: 'mail.admin',
  displayName: 'Synthetic Admin',
  password: 'Synthetic mail password',
});
await owner.query(
  "UPDATE gf.users SET must_change_password=false,temporary_expires_at=NULL,email='admin@example.invalid'",
);
await owner.query(
  "SELECT gf.record_notice('off:synthetic-adoption','off','warning','Synthetic retained current hint','{}',true,'unavailable')",
);
await owner.query(
  'INSERT INTO gf.user_preferences(user_id,value) SELECT id,\'{"delivery":{"emailOptIn":true,"frequency":"daily","time":"08:00","timezone":"Europe/Berlin","weekday":1}}\'::jsonb FROM gf.users ON CONFLICT(user_id) DO UPDATE SET value=excluded.value',
);
// Prepared In-App choices are valid; the unrelated future mail flag is not.
await owner.query(
  'UPDATE gf.user_preferences SET value=value||\'{"stockChanged":true}\'::jsonb',
);
const before = (
  await owner.query('SELECT migration_sha256 FROM gf.schema_contract')
).rows[0].migration_sha256;
await migrate(migrationUrl, 9);
const db = new Database(runtimeUrl, 4, { schemaVersion: 9 });
try {
  await check(
    '8 -> 9 explicit migration, contract, idempotency and no historical mail',
    async () => {
      assert.ok(await db.ready());
      assert.notEqual(
        before,
        (await db.read('SELECT migration_sha256 FROM gf.schema_contract'))[0]
          .migration_sha256,
      );
      assert.equal((await migrate(migrationUrl, 9)).length, 0);
      assert.equal(
        (
          await db.read(
            'SELECT count(*)::text AS n FROM gf.notification_events',
          )
        )[0].n,
        '0',
      );
    },
  );
  const login = await new Identity(db).login(
    'mail.admin',
    'Synthetic mail password',
    'synthetic',
    true,
  );
  assert.equal(login.status, 200);
  const actor = (await new Identity(db).session(login.token))!;
  const as = <T,>(fn: () => T) => withActor(actor, fn);
  const keyPath = join(temp, 'smtp-key.json');
  await createMailKey(keyPath);
  let now = Date.now();
  const mail = new Mail(db, { keyPath, now: () => now });
  await check('M2 flags do not imply confirmed mail consent', async () => {
    const p = await as(() => mail.profile());
    assert.equal(p.enabled, false);
    assert.equal(p.confirmed, false);
    assert.equal(p.time, '08:00');
  });
  await check(
    'personal consent revision and recipient must match',
    async () => {
      let p = await as(() => mail.profile());
      await as(() =>
        mail.saveProfile({
          ...p,
          address: undefined,
          confirmed: undefined,
          confirmedAt: undefined,
        }),
      ).then(
        () => assert.fail('strict DTO expected'),
        () => {},
      );
      await as(() =>
        mail.saveProfile({
          revision: p.revision,
          enabled: true,
          events: { stockChanged: true, exhausted: true },
          frequency: 'immediate',
          time: '08:00',
          timezone: 'Europe/Berlin',
          weekday: 1,
        }),
      );
      p = await as(() => mail.profile());
      assert.equal(p.confirmed, false);
      await assert.rejects(
        as(() =>
          mail.confirmProfile({
            revision: p.revision,
            address: 'other@example.invalid',
            confirm: true,
          }),
        ),
      );
      await as(() =>
        mail.confirmProfile({
          revision: p.revision,
          address: p.address,
          confirm: true,
        }),
      );
      assert.equal((await as(() => mail.profile())).confirmed, true);
    },
  );
  await check(
    'SMTP save encrypts, never activates and never returns password',
    async () => {
      await as(() =>
        mail.saveConfig({
          version: '1',
          host: 'localhost',
          port: 587,
          tls_mode: 'starttls',
          relay: false,
          username: 'synthetic',
          sender_name: 'GrocyFlow',
          sender_address: 'sender@example.invalid',
          password: 'Synthetic SMTP password',
          clearPassword: false,
        }),
      );
      const dto = await as(() => mail.admin());
      assert.equal(dto.config.enabled, false);
      assert.equal(dto.config.passwordConfigured, true);
      assert.ok(!JSON.stringify(dto).includes('Synthetic SMTP password'));
      assert.ok(!JSON.stringify(dto).includes('ciphertext'));
      const cipher = (
        await db.read('SELECT password_cipher FROM gf.smtp_config')
      )[0].password_cipher;
      assert.ok(cipher.ciphertext);
      assert.ok(!JSON.stringify(cipher).includes('Synthetic SMTP password'));
    },
  );
  const stock = new InventoryEngine(db),
    epoch = await stock.epoch();
  const unit = (
    await db.read("SELECT id::text FROM gf.quantity_units WHERE code='g'")
  )[0].id;
  const location = (
    await db.read('SELECT id::text FROM gf.locations LIMIT 1')
  )[0].id;
  const cmd = (action: string, payload: unknown) => ({
    protocol: 1 as const,
    commandId: randomUUID(),
    epoch,
    action,
    payload,
  });
  const purchase = cmd('inventory.purchase', {
    barcode: '0000000000017',
    draft: {
      name: 'Synthetic mail apple',
      stockUnitId: unit,
      packageUnitId: unit,
      packageAmount: '125.25',
      locationId: location,
      ownerConfirmed: true,
    },
    due: { date: null, kind: 'unknown' },
  });
  await check(
    'committed purchase yields one exact fact; replay creates none',
    async () => {
      await as(() => stock.execute(purchase));
      await as(() => stock.execute(purchase));
      const events = await db.read(
        "SELECT * FROM gf.notification_events WHERE source_kind='command'",
      );
      assert.equal(events.length, 1);
      assert.equal(events[0].facts.after, '125.25');
      assert.equal(events[0].facts.delta, '125.25');
    },
  );
  await check(
    'rollback removes all transactional facts and business work',
    async () => {
      const c = cmd('inventory.purchase', {
        barcode: '0000000000017',
        barcodeVersion: '1',
        due: { date: null, kind: 'unknown' },
      });
      const before = (await db.read('SELECT amount FROM gf.stock_totals'))[0]
        .amount;
      const faulty = new InventoryEngine(db, {
        fault: (point) => {
          if (point === 'before_receipt') throw Error('synthetic rollback');
        },
      });
      await assert.rejects(as(() => faulty.execute(c)));
      assert.equal(
        (
          await db.read(
            'SELECT id FROM gf.notification_events WHERE source_key LIKE $1',
            [c.commandId + ':%'],
          )
        ).length,
        0,
      );
      assert.equal(
        (await db.read('SELECT amount FROM gf.stock_totals'))[0].amount,
        before,
      );
      assert.equal(
        (
          await db.read(
            'SELECT id FROM gf.activity_groups WHERE command_id=$1',
            [c.commandId],
          )
        ).length,
        0,
      );
    },
  );
  await check(
    'asynchronous projection preserves facts while SMTP disabled',
    async () => {
      await mail.tick();
      assert.equal(
        (
          await db.read(
            "SELECT count(*)::text AS n FROM gf.notifications WHERE kind='stockChanged'",
          )
        )[0].n,
        '1',
      );
      assert.equal(
        (await db.read('SELECT count(*)::text AS n FROM gf.mail_outbox'))[0].n,
        '0',
      );
    },
  );
  // Certificates and credentials are synthetic and live only in this disposable
  await check(
    'disabled noisy In-App channel does not flood the shared cache or disable independent email consent',
    async () => {
      await owner.query(
        'UPDATE gf.user_preferences SET value=value||\'{"stockChanged":false}\'::jsonb WHERE user_id=$1',
        [actor.userId],
      );
      await as(() =>
        stock.execute(
          cmd('inventory.purchase', {
            barcode: '0000000000017',
            barcodeVersion: '1',
            due: { date: null, kind: 'unknown' },
          }),
        ),
      );
      await mail.tick();
      assert.equal(
        (
          await db.read(
            "SELECT count(*)::text AS n FROM gf.notifications WHERE kind='stockChanged'",
          )
        )[0].n,
        '1',
      );
      assert.equal((await as(() => mail.profile())).confirmed, true);
      await owner.query(
        'UPDATE gf.user_preferences SET value=value||\'{"stockChanged":true}\'::jsonb WHERE user_id=$1',
        [actor.userId],
      );
    },
  );
  await check(
    'retained active pre-M4 notice is labelled current state without duplicating In-App history',
    async () => {
      await mail.tick();
      await mail.tick();
      const facts = await db.read(
        "SELECT facts FROM gf.notification_events WHERE facts->>'key'='off:synthetic-adoption'",
      );
      assert.equal(facts.length, 1);
      assert.equal(facts[0].facts.currentState, true);
      assert.equal(
        (
          await db.read(
            "SELECT count(*)::text AS n FROM gf.notifications WHERE key='off:synthetic-adoption'",
          )
        )[0].n,
        '1',
      );
    },
  );
  await check(
    'receipt lookup and pre-work cancellation create no notification facts',
    async () => {
      const count = (
        await db.read('SELECT count(*)::text AS n FROM gf.notification_events')
      )[0].n;
      assert.ok(await as(() => stock.reconcile(purchase)));
      const canceled = cmd('inventory.purchase', {
        barcode: '0000000000017',
        barcodeVersion: '1',
        due: { date: null, kind: 'unknown' },
      });
      await as(() =>
        db.transaction(async (c) => {
          await lockActor(c, canceled.action);
          await c.query(
            'INSERT INTO gf.command_cancellations(command_id,epoch,action) VALUES($1,$2,$3)',
            [canceled.commandId, canceled.epoch, canceled.action],
          );
        }),
      );
      await assert.rejects(as(() => stock.execute(canceled)));
      assert.equal(await as(() => stock.reconcile(canceled)), null);
      assert.equal(
        (
          await db.read(
            'SELECT count(*)::text AS n FROM gf.notification_events',
          )
        )[0].n,
        count,
      );
    },
  );
  await check(
    'shopping finish emits one complete group reference without changing stock',
    async () => {
      const shopping = new ShoppingEngine(db),
        entries: { entryId: string; version: string }[] = [];
      const before = (await db.read('SELECT amount FROM gf.stock_totals'))[0]
        .amount;
      for (let i = 0; i < 5; i++) {
        const added = await as(() =>
          shopping.execute(
            cmd('shopping.text', { text: 'Synthetic completed item ' + i }),
          ),
        );
        const checked = await as(() =>
          shopping.execute(
            cmd('shopping.check', {
              entryId: String(added.result.id),
              version: String(added.result.version),
              done: true,
            }),
          ),
        );
        entries.push({
          entryId: String(added.result.id),
          version: String(checked.result.version),
        });
      }
      const finish = cmd('shopping.finish', { entries });
      await as(() => shopping.execute(finish));
      await as(() => shopping.execute(finish));
      const event = await db.read(
        "SELECT * FROM gf.notification_events WHERE source_kind='command' AND source_key=$1 AND kind='shoppingCompleted'",
        [finish.commandId],
      );
      assert.equal(event.length, 1);
      const changes = await db.read(
        'SELECT * FROM gf.activity_changes WHERE group_id=$1',
        [event[0].facts.historyGroupId],
      );
      assert.ok(changes.length >= 5);
      for (const entry of entries)
        assert.ok(changes.some((c) => c.object_id === entry.entryId));
      assert.equal(
        (await db.read('SELECT amount FROM gf.stock_totals'))[0].amount,
        before,
      );
    },
  );
  await check(
    'pending-row projection does not lose a lower ID that commits late',
    async () => {
      const low = randomUUID(),
        high = randomUUID();
      await owner.query('BEGIN');
      try {
        await owner.query(
          "INSERT INTO gf.notification_events(source_kind,source_key,kind,scope,facts) VALUES('command',$1,'shoppingCompleted','business','{\"title\":\"Synthetic late source\"}')",
          [low],
        );
        await db.transaction((c) =>
          c.query(
            "INSERT INTO gf.notification_events(source_kind,source_key,kind,scope,facts) VALUES('command',$1,'shoppingCompleted','business','{\"title\":\"Synthetic early source\"}')",
            [high],
          ),
        );
        await mail.tick();
        assert.ok(
          (
            await db.read(
              'SELECT projected_at FROM gf.notification_events WHERE source_key=$1',
              [high],
            )
          )[0].projected_at,
        );
        await owner.query('COMMIT');
      } catch (e) {
        await owner.query('ROLLBACK');
        throw e;
      }
      await mail.tick();
      assert.ok(
        (
          await db.read(
            'SELECT projected_at FROM gf.notification_events WHERE source_key=$1',
            [low],
          )
        )[0].projected_at,
      );
    },
  );
  // Certificates and credentials are synthetic and live only in this disposable
  // container/temp directory. Every network destination below is loopback.
  const container = process.env.GF_TEST_CONTAINER!;
  function localDocker(args: string[]) {
    const result = spawnSync('docker', ['exec', container, ...args], {
      encoding: 'utf8',
    });
    if (result.status !== 0)
      throw Error('Synthetic certificate operation failed');
    return result.stdout;
  }
  localDocker([
    'openssl',
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-days',
    '2',
    '-subj',
    '/CN=localhost',
    '-addext',
    'subjectAltName=DNS:localhost,IP:127.0.0.1',
    '-keyout',
    '/tmp/m4-smtp-key.pem',
    '-out',
    '/tmp/m4-smtp-cert.pem',
  ]);
  const cert = localDocker(['cat', '/tmp/m4-smtp-cert.pem']),
    key = localDocker(['cat', '/tmp/m4-smtp-key.pem']);
  const messages: string[] = [];
  let mode: 'accept' | 'temporary' | 'permanent' | 'ambiguous' | 'hold' =
    'accept';
  let holdStarted: (() => void) | undefined;
  let holdRelease: (() => void) | undefined;
  const sink = new SMTPServer({
    key,
    cert,
    authOptional: true,
    logger: false,
    onData(stream, _session, callback) {
      let text = '';
      stream.on('data', (chunk) => {
        text += String(chunk);
      });
      stream.on('end', () => {
        messages.push(text);
        if (mode === 'accept') callback();
        else if (mode === 'ambiguous')
          for (const connection of sink.connections) connection.close();
        else if (mode === 'hold') {
          holdRelease = () => callback();
          holdStarted?.();
        } else
          callback(
            Object.assign(Error('Synthetic negative reply'), {
              responseCode: mode === 'temporary' ? 451 : 550,
            }),
          );
      });
    },
  });
  sink.on('error', () => {});
  await new Promise<void>((resolve) => sink.listen(0, '127.0.0.1', resolve));
  const address = sink.server.address();
  assert.ok(address && typeof address !== 'string');
  const localMail = new Mail(db, { keyPath, ca: cert, now: () => now });
  try {
    await check(
      'STARTTLS verifies local certificate without sending, save still paused',
      async () => {
        const config = (await as(() => mail.admin())).config;
        await as(() =>
          mail.saveConfig({
            version: config.version,
            host: 'localhost',
            port: address.port,
            tls_mode: 'starttls',
            relay: true,
            username: '',
            sender_name: 'Synthetic GrocyFlow',
            sender_address: 'sender@example.invalid',
            password: '',
            clearPassword: true,
          }),
        );
        const result = await as(() => localMail.verify());
        assert.equal(result.ok, true);
        assert.equal(messages.length, 0);
        assert.equal((await as(() => localMail.admin())).config.enabled, false);
      },
    );
    await check(
      'untrusted certificate fails closed; no message transmitted',
      async () => {
        const untrusted = new Mail(db, { keyPath, now: () => now });
        assert.equal((await as(() => untrusted.verify())).ok, false);
        assert.equal(messages.length, 0);
        assert.equal((await as(() => localMail.verify())).ok, true);
      },
    );
    await check(
      'foreign household key is rejected even for a relay without an encrypted password',
      async () => {
        const path = join(temp, 'foreign-household-key.json');
        await createMailKey(path);
        const foreign = new Mail(db, { keyPath: path, ca: cert });
        assert.equal((await as(() => foreign.admin())).keyReady, false);
        const config = (await as(() => localMail.admin())).config;
        await assert.rejects(
          as(() =>
            foreign.control({ action: 'enable', version: config.version }),
          ),
        );
        assert.equal((await as(() => foreign.verify())).ok, false);
        assert.equal(messages.length, 0);
        assert.equal((await as(() => localMail.verify())).ok, true);
      },
    );
    await check(
      'explicit own-address test is idempotent and SMTP accepted is distinct from delivery',
      async () => {
        const requestId = randomUUID();
        const first = await as(() => localMail.test({ requestId }));
        assert.equal(
          (await as(() => localMail.test({ requestId }))).id,
          first.id,
        );
        assert.equal(
          (
            await as(() =>
              localMail.test({ requestId: requestId.toUpperCase() }),
            )
          ).id,
          first.id,
        );
        await localMail.tick();
        assert.equal(messages.length, 1);
        assert.match(messages[0], /To: admin@example.invalid/);
        assert.doesNotMatch(messages[0], /^Cc:|^Bcc:/m);
        const state = (
          await db.read(
            'SELECT state,attempts FROM gf.mail_outbox WHERE id=$1',
            [first.id],
          )
        )[0];
        assert.equal(state.state, 'accepted');
        assert.equal(state.attempts, 1);
        await assert.rejects(
          as(() => localMail.test({ requestId: randomUUID() })),
        );
        await localMail.tick();
        assert.equal(messages.length, 1);
      },
    );
    await check(
      'daily/immediate scheduling creates no empty mail and catches new discrete facts once',
      async () => {
        const config = (await as(() => localMail.admin())).config;
        await as(() =>
          localMail.control({ action: 'enable', version: config.version }),
        );
        await localMail.tick();
        await as(() =>
          stock.execute(
            cmd('inventory.purchase', {
              barcode: '0000000000017',
              barcodeVersion: '1',
              due: { date: null, kind: 'unknown' },
            }),
          ),
        );
        now += 120000;
        await localMail.tick();
        assert.equal(messages.length, 2);
        await localMail.tick();
        assert.equal(messages.length, 2);
        now += 120000;
        await localMail.tick();
        assert.equal(messages.length, 2);
      },
    );
    await check(
      'explicit temporary DATA rejection is safely retried with same Message-ID',
      async () => {
        await as(() =>
          stock.execute(
            cmd('inventory.purchase', {
              barcode: '0000000000017',
              barcodeVersion: '1',
              due: { date: null, kind: 'unknown' },
            }),
          ),
        );
        mode = 'temporary';
        now += 120000;
        await localMail.tick();
        const retry = (
          await db.read("SELECT * FROM gf.mail_outbox WHERE state='retry_wait'")
        )[0];
        assert.ok(retry);
        assert.equal(retry.attempts, 1);
        // Test clock determines calendar slots; persistent next_due uses the same clock.
        await owner.query(
          "UPDATE gf.mail_outbox SET next_due=clock_timestamp()-interval '1 second' WHERE id=$1",
          [retry.id],
        );
        mode = 'accept';
        await localMail.tick();
        assert.equal(
          (
            await db.read('SELECT state FROM gf.mail_outbox WHERE id=$1', [
              retry.id,
            ])
          )[0].state,
          'accepted',
        );
        assert.match(
          messages.at(-1)!,
          new RegExp(retry.message_id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
        );
      },
    );
    const newActivity = () =>
      as(() =>
        stock.execute(
          cmd('inventory.purchase', {
            barcode: '0000000000017',
            barcodeVersion: '1',
            due: { date: null, kind: 'unknown' },
          }),
        ),
      );
    await check(
      'logical windows and activity dedupe outlive purged message bodies/metadata',
      async () => {
        const old = (
          await db.read(
            "SELECT * FROM gf.mail_outbox WHERE job_kind='digest' AND state='accepted' ORDER BY created_at LIMIT 1",
          )
        )[0];
        assert.ok(old);
        await owner.query(
          "UPDATE gf.mail_outbox SET finished_at=clock_timestamp()-interval '31 days' WHERE id=$1",
          [old.id],
        );
        await localMail.tick();
        assert.equal(
          (await db.read('SELECT id FROM gf.mail_outbox WHERE id=$1', [old.id]))
            .length,
          0,
        );
        assert.equal(
          (
            await db.read(
              "SELECT logical_slot FROM gf.mail_windows WHERE user_id=$1 AND job_kind='digest' AND logical_slot=$2",
              [actor.userId, old.logical_slot],
            )
          ).length,
          1,
        );
        await newActivity();
        await owner.query(
          'UPDATE gf.mail_schedule SET next_due=$2,last_slot=$3 WHERE user_id=$1',
          [actor.userId, new Date(now - 1), old.logical_slot],
        );
        const count = messages.length;
        await localMail.tick();
        assert.equal(messages.length, count);
      },
    );
    await check(
      'socket closes after DATA: unknown persists and is never automatically resent',
      async () => {
        await newActivity();
        mode = 'ambiguous';
        now += 120000;
        await localMail.tick();
        const unknown = (
          await db.read("SELECT * FROM gf.mail_outbox WHERE state='unknown'")
        )[0];
        assert.ok(unknown);
        assert.equal(unknown.attempts, 1);
        const before = messages.length;
        mode = 'accept';
        await localMail.tick();
        await localMail.tick();
        assert.equal(messages.length, before);
      },
    );
    await check(
      'safe temporary SMTP retries are capped at five attempts',
      async () => {
        await newActivity();
        const messagesBefore = messages.length;
        mode = 'temporary';
        now += 120000;
        await localMail.tick();
        const retry = (
          await db.read("SELECT * FROM gf.mail_outbox WHERE state='retry_wait'")
        )[0];
        assert.ok(retry);
        for (let i = 0; i < 5; i++) {
          await owner.query(
            "UPDATE gf.mail_outbox SET next_due=clock_timestamp()-interval '1 second' WHERE id=$1",
            [retry.id],
          );
          await localMail.tick();
        }
        const final = (
          await db.read(
            'SELECT attempts,state FROM gf.mail_outbox WHERE id=$1',
            [retry.id],
          )
        )[0];
        assert.equal(final.attempts, 5);
        assert.equal(final.state, 'failed');
        assert.equal(
          messages.length - messagesBefore,
          5,
          'No hidden SMTP retries inside the library',
        );
        mode = 'accept';
      },
    );
    await check(
      'two pumps share a global lease; booking commits while SMTP DATA waits',
      async () => {
        await newActivity();
        mode = 'hold';
        now += 120000;
        const started = new Promise<void>((resolve) => {
          holdStarted = resolve;
        });
        const sending = localMail.tick();
        try {
          await Promise.race([
            started,
            new Promise<never>((_, reject) => {
              const timeout = setTimeout(
                () => reject(Error('SMTP hold did not start')),
                5000,
              );
              timeout.unref();
            }),
          ]);
          const before = messages.length;
          await assert.rejects(
            as(() => localMail.verify()),
            (error) => error instanceof AccountError && error.status === 429,
          );
          await owner.query(
            "INSERT INTO gf.mail_outbox(user_id,job_kind,logical_slot,recipient,preference_revision,config_version,message_id,subject,body) SELECT p.user_id,'digest',$2,p.confirmed_address,p.revision,s.version,$3,'Synthetic concurrent job','Synthetic' FROM gf.mail_preferences p CROSS JOIN gf.smtp_config s WHERE p.user_id=$1",
            [actor.userId, randomUUID(), randomUUID()],
          );
          await Promise.all([
            newActivity(),
            new Mail(db, { keyPath, ca: cert, now: () => now }).tick(),
          ]);
          assert.equal(messages.length, before);
          const locks = (
            await owner.query(
              "SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name='grocyflow-standalone' AND state='idle in transaction'",
            )
          ).rows[0].n;
          assert.equal(locks, 0);
          assert.equal(
            db.pool.idleCount,
            db.pool.totalCount,
            'SMTP does not retain a checked-out DB connection',
          );
        } finally {
          mode = 'accept';
          holdRelease?.();
          await sending;
          holdStarted = undefined;
          holdRelease = undefined;
        }
      },
    );
    await check(
      'one empty batch is not physical exhaustion across all batches and locations',
      async () => {
        const product = (
          await db.read(
            "SELECT product_id::text FROM gf.barcodes WHERE code='0000000000017'",
          )
        )[0].product_id;
        const other = (
          await owner.query(
            "INSERT INTO gf.locations(name) VALUES('Synthetic second location') RETURNING id::text",
          )
        ).rows[0].id;
        await as(() =>
          stock.execute(
            cmd('inventory.purchase', {
              barcode: '0000000000017',
              barcodeVersion: '1',
              locationId: other,
              due: { date: null, kind: 'unknown' },
            }),
          ),
        );
        await as(() =>
          stock.execute(
            cmd('inventory.consume', {
              target: {
                kind: 'product',
                productId: product,
                amount: '125.25',
                unitId: unit,
              },
            }),
          ),
        );
        assert.equal(
          (
            await db.read(
              "SELECT count(*)::text AS n FROM gf.notification_events WHERE kind='exhausted'",
            )
          )[0].n,
          '0',
        );
        const total = (
          await db.read(
            'SELECT amount FROM gf.stock_totals WHERE product_id=$1',
            [product],
          )
        )[0].amount;
        await as(() =>
          stock.execute(
            cmd('inventory.consume', {
              target: {
                kind: 'product',
                productId: product,
                amount: total,
                unitId: unit,
              },
            }),
          ),
        );
        const exhausted = await db.read(
          "SELECT * FROM gf.notification_events WHERE kind='exhausted'",
        );
        assert.equal(exhausted.length, 1);
        assert.equal(exhausted[0].facts.target.after, '0.00');
        assert.equal(exhausted[0].facts.target.before, total);
        await newActivity();
        assert.equal(
          (
            await db.read(
              'SELECT active FROM gf.notification_conditions WHERE key=$1',
              ['exhausted:' + product],
            )
          )[0].active,
          false,
        );
      },
    );
    await check(
      'missing key pauses mail without delaying or losing a stock booking',
      async () => {
        await newActivity();
        now += 120000;
        const count = messages.length;
        const missing = new Mail(db, {
          keyPath: join(temp, 'missing-key.json'),
          ca: cert,
          now: () => now,
        });
        await missing.tick();
        assert.equal(messages.length, count);
        assert.equal(
          (await db.read('SELECT reason FROM gf.mail_control'))[0].reason,
          'mail_key_or_configuration',
        );
        await newActivity();
        assert.ok(await db.ready());
        const config = (await as(() => localMail.admin())).config;
        await as(() =>
          localMail.control({ action: 'enable', version: config.version }),
        );
        await localMail.tick();
        assert.equal(messages.length, count + 1);
      },
    );
    await check(
      'shutdown during DATA releases SMTP, persists unknown and leaves stock available',
      async () => {
        await newActivity();
        now += 120000;
        mode = 'hold';
        const held = new Promise<void>((resolve) => {
          holdStarted = resolve;
        });
        const stopping = new Mail(db, { keyPath, ca: cert, now: () => now });
        const sending = stopping.tick();
        try {
          await Promise.race([
            held,
            new Promise<never>((_, reject) => {
              const timeout = setTimeout(
                () => reject(Error('SMTP shutdown hold did not start')),
                5000,
              );
              timeout.unref();
            }),
          ]);
          const job = (
            await db.read(
              "SELECT id FROM gf.mail_outbox WHERE state='dispatching'",
            )
          )[0];
          assert.ok(job);
          const start = performance.now();
          await stopping.shutdown();
          await sending;
          assert.ok(performance.now() - start < 35000);
          assert.equal(
            (
              await db.read('SELECT state FROM gf.mail_outbox WHERE id=$1', [
                job.id,
              ])
            )[0].state,
            'unknown',
          );
          assert.ok(await db.ready());
        } finally {
          mode = 'accept';
          holdStarted = undefined;
          holdRelease = undefined;
          stopping.stop();
          await sending;
        }
        await localMail.tick();
      },
    );
    await check(
      'maximum-length product names never invalidate an exhaustion booking',
      async () => {
        const name = 'L'.repeat(200);
        const added = await as(() =>
          stock.execute(
            cmd('inventory.purchase', {
              barcode: 'synthetic-long-name',
              draft: {
                name,
                stockUnitId: unit,
                packageUnitId: unit,
                packageAmount: '1',
                locationId: location,
                ownerConfirmed: true,
              },
              due: { date: null, kind: 'unknown' },
            }),
          ),
        );
        await as(() =>
          stock.execute(
            cmd('inventory.consume', {
              target: {
                kind: 'product',
                productId: added.productId,
                amount: '1',
                unitId: unit,
              },
            }),
          ),
        );
        const notice = (
          await db.read(
            'SELECT title,target FROM gf.notifications WHERE key=$1',
            ['exhausted:' + added.productId],
          )
        )[0];
        assert.ok(notice);
        assert.ok(notice.title.length <= 200);
        assert.equal(notice.target.name, name);
      },
    );
    await check(
      'digest caps preserve exact decimals, bound UTF-8/MIME and identify remaining activities',
      async () => {
        const exact = '0.' + '0'.repeat(29) + '1';
        const facts = Array.from({ length: 103 }, () => ({
          key: randomUUID(),
          facts: {
            name: '測'.repeat(200),
            unit: '単'.repeat(200),
            delta: exact,
          },
        }));
        await db.transaction((c) =>
          c.query(
            "INSERT INTO gf.notification_events(source_kind,source_key,kind,scope,facts) SELECT 'command',key,'stockChanged','business',facts FROM jsonb_to_recordset($1::jsonb) AS x(key text,facts jsonb)",
            [JSON.stringify(facts)],
          ),
        );
        now += 120000;
        await localMail.tick();
        const digest = (
          await db.read(
            "SELECT id,body FROM gf.mail_outbox WHERE state='accepted' AND job_kind='digest' ORDER BY created_at DESC LIMIT 1",
          )
        )[0];
        assert.ok(digest.body.includes(exact.replace('.', ',')));
        assert.match(digest.body, /Mindestens [0-9]+ weitere/);
        assert.ok(Buffer.byteLength(digest.body, 'utf8') <= 40960);
        assert.ok(Buffer.byteLength(messages.at(-1)!, 'utf8') <= 65536);
        assert.ok(
          Number(
            (
              await db.read(
                'SELECT count(*)::text AS n FROM gf.mail_outbox_items WHERE outbox_id=$1',
                [digest.id],
              )
            )[0].n,
          ) <= 100,
        );
      },
    );
    await check(
      'unknown active-condition mail is not resent in a later digest or after metadata cleanup',
      async () => {
        let p = await as(() => localMail.profile());
        await as(() =>
          localMail.saveProfile({
            revision: p.revision,
            enabled: true,
            events: { minimum: true },
            frequency: 'daily',
            time: '08:00',
            timezone: 'Europe/Berlin',
            weekday: 1,
          }),
        );
        p = await as(() => localMail.profile());
        await as(() =>
          localMail.confirmProfile({
            revision: p.revision,
            address: p.address,
            confirm: true,
          }),
        );
        await localMail.tick();
        await db.transaction((c) =>
          c.query(
            "SELECT gf.record_notice('minimum:synthetic-unknown','minimum','warning','Synthetic current minimum','{}',true,'low')",
          ),
        );
        await owner.query(
          'UPDATE gf.mail_schedule SET next_due=$2,last_slot=$3 WHERE user_id=$1',
          [actor.userId, new Date(now - 1), 'synthetic-unknown-condition'],
        );
        mode = 'ambiguous';
        await localMail.tick();
        mode = 'accept';
        const event = (
          await db.read(
            "SELECT id FROM gf.notification_events WHERE facts->>'key'='minimum:synthetic-unknown'",
          )
        )[0];
        assert.ok(event);
        const delivery = (
          await db.read(
            "SELECT uncertain,outbox_id FROM gf.notification_delivery_state WHERE user_id=$1 AND event_id=$2 AND channel='email'",
            [actor.userId, event.id],
          )
        )[0];
        assert.equal(delivery.uncertain, true);
        const count = messages.length;
        now += 86400000;
        await owner.query(
          'UPDATE gf.mail_schedule SET next_due=$2,last_slot=$3 WHERE user_id=$1',
          [actor.userId, new Date(now - 1), 'synthetic-following-day'],
        );
        await localMail.tick();
        assert.equal(messages.length, count);
        await owner.query(
          "UPDATE gf.mail_outbox SET finished_at=clock_timestamp()-interval '31 days' WHERE id=$1",
          [delivery.outbox_id],
        );
        await localMail.tick();
        assert.equal(
          (
            await db.read('SELECT id FROM gf.mail_outbox WHERE id=$1', [
              delivery.outbox_id,
            ])
          ).length,
          0,
        );
        await owner.query(
          'UPDATE gf.mail_schedule SET next_due=$2,last_slot=$3 WHERE user_id=$1',
          [actor.userId, new Date(now - 1), 'synthetic-after-metadata'],
        );
        await localMail.tick();
        assert.equal(messages.length, count);
        assert.equal(
          (
            await db.read(
              "SELECT uncertain FROM gf.notification_delivery_state WHERE user_id=$1 AND event_id=$2 AND channel='email'",
              [actor.userId, event.id],
            )
          )[0].uncertain,
          true,
        );
      },
    );
    await check(
      'implicit TLS and username/App-password authentication work with a generic local provider',
      async () => {
        const implicit = new SMTPServer({
          key,
          cert,
          secure: true,
          logger: false,
          onAuth(auth, _session, callback) {
            if (
              auth.username === 'synthetic@example.invalid' &&
              auth.password === 'Synthetic App password'
            )
              callback(null, { user: 'synthetic' });
            else
              callback(
                Object.assign(Error('Synthetic authentication rejected'), {
                  responseCode: 535,
                }),
              );
          },
        });
        implicit.on('error', () => {});
        await new Promise<void>((resolve) =>
          implicit.listen(0, '127.0.0.1', resolve),
        );
        try {
          const address = implicit.server.address();
          assert.ok(address && typeof address !== 'string');
          const config = (await as(() => localMail.admin())).config;
          await as(() =>
            localMail.saveConfig({
              version: config.version,
              host: 'localhost',
              port: address.port,
              tls_mode: 'implicit',
              relay: false,
              username: 'synthetic@example.invalid',
              sender_name: 'Synthetic GrocyFlow',
              sender_address: 'sender@example.invalid',
              password: 'Wrong synthetic password',
              clearPassword: false,
            }),
          );
          assert.equal((await as(() => localMail.verify())).ok, false);
          const changed = (await as(() => localMail.admin())).config;
          await as(() =>
            localMail.saveConfig({
              version: changed.version,
              host: 'localhost',
              port: address.port,
              tls_mode: 'implicit',
              relay: false,
              username: 'synthetic@example.invalid',
              sender_name: 'Synthetic GrocyFlow',
              sender_address: 'sender@example.invalid',
              password: 'Synthetic App password',
              clearPassword: false,
            }),
          );
          assert.equal((await as(() => localMail.verify())).ok, true);
          assert.equal(
            (await as(() => localMail.admin())).config.enabled,
            false,
          );
        } finally {
          await new Promise<void>((resolve) => implicit.close(() => resolve()));
        }
      },
    );
  } finally {
    await new Promise<void>((resolve) => sink.close(() => resolve()));
  }
  await check(
    'expired unsent leases requeue safely, expired dispatch becomes unknown with durable uncertainty',
    async () => {
      const p = await as(() => mail.profile()),
        config = (await as(() => mail.admin())).config;
      const safe = randomUUID(),
        ambiguous = randomUUID();
      for (const [id, state, attempts] of [
        [safe, 'leased', 0],
        [ambiguous, 'dispatching', 1],
      ] as const)
        await owner.query(
          "INSERT INTO gf.mail_outbox(id,user_id,job_kind,logical_slot,recipient,preference_revision,config_version,message_id,state,attempts,lease_owner,lease_until,subject,body) VALUES($1::uuid,$2,'digest',$1::text,$3,$4,$5,$6,$7,$8,$9,clock_timestamp()-interval '1 second','Synthetic lease','Synthetic')",
          [
            id,
            actor.userId,
            p.address,
            p.revision,
            config.version,
            randomUUID(),
            state,
            attempts,
            randomUUID(),
          ],
        );
      const event = (
        await db.read(
          "SELECT id FROM gf.notification_events WHERE source_kind='command' AND kind='stockChanged' ORDER BY id DESC LIMIT 1",
        )
      )[0];
      await owner.query(
        'INSERT INTO gf.mail_outbox_items(outbox_id,event_id) VALUES($1,$2)',
        [ambiguous, event.id],
      );
      await owner.query(
        "INSERT INTO gf.notification_delivery_state(user_id,event_id,channel,consent_revision,logical_slot,outbox_id) VALUES($1,$2,'email',$3,$4::text,$4::uuid) ON CONFLICT(user_id,event_id,channel) DO UPDATE SET outbox_id=excluded.outbox_id",
        [actor.userId, event.id, p.revision, ambiguous],
      );
      await mail.tick();
      const rows = await db.read(
        'SELECT id,state,attempts FROM gf.mail_outbox WHERE id=ANY($1::uuid[])',
        [[safe, ambiguous]],
      );
      assert.equal(rows.find((r) => r.id === safe)?.state, 'pending');
      assert.equal(rows.find((r) => r.id === safe)?.attempts, 0);
      assert.equal(rows.find((r) => r.id === ambiguous)?.state, 'unknown');
      assert.equal(rows.find((r) => r.id === ambiguous)?.attempts, 1);
      assert.equal(
        (
          await db.read(
            "SELECT uncertain FROM gf.notification_delivery_state WHERE user_id=$1 AND event_id=$2 AND channel='email'",
            [actor.userId, event.id],
          )
        )[0].uncertain,
        true,
      );
    },
  );
  await check(
    'date lead changes permanently revoke consent; cosmetic settings and unrelated household defaults do not',
    async () => {
      assert.equal((await as(() => mail.profile())).confirmed, true);
      await owner.query(
        'UPDATE gf.user_preferences SET value=value||\'{"theme":"dark"}\'::jsonb WHERE user_id=$1',
        [actor.userId],
      );
      assert.equal((await as(() => mail.profile())).confirmed, true);
      await owner.query(
        'UPDATE gf.user_preferences SET value=value||\'{"leadDays":7}\'::jsonb WHERE user_id=$1',
        [actor.userId],
      );
      assert.equal((await as(() => mail.profile())).confirmed, false);
      await owner.query(
        'UPDATE gf.user_preferences SET value=value||\'{"leadDays":3}\'::jsonb WHERE user_id=$1',
        [actor.userId],
      );
      assert.equal((await as(() => mail.profile())).confirmed, false);
      let p = await as(() => mail.profile());
      await as(() =>
        mail.confirmProfile({
          revision: p.revision,
          address: p.address,
          confirm: true,
        }),
      );
      await owner.query(
        'UPDATE gf.household_preferences SET value=value||\'{"leadDays":7}\'::jsonb WHERE singleton',
      );
      assert.equal((await as(() => mail.profile())).confirmed, true);
      await owner.query(
        'UPDATE gf.household_preferences SET value=value||\'{"leadDays":3}\'::jsonb WHERE singleton',
      );
      await owner.query(
        "UPDATE gf.user_preferences SET value=value-'leadDays' WHERE user_id=$1",
        [actor.userId],
      );
      assert.equal((await as(() => mail.profile())).confirmed, true);
      await owner.query(
        'UPDATE gf.household_preferences SET value=value||\'{"leadDays":7}\'::jsonb WHERE singleton',
      );
      assert.equal((await as(() => mail.profile())).confirmed, false);
      await owner.query(
        'UPDATE gf.household_preferences SET value=value||\'{"leadDays":3}\'::jsonb WHERE singleton',
      );
      assert.equal((await as(() => mail.profile())).confirmed, false);
      p = await as(() => mail.profile());
      await as(() =>
        mail.confirmProfile({
          revision: p.revision,
          address: p.address,
          confirm: true,
        }),
      );
      assert.equal((await as(() => mail.profile())).confirmed, true);
    },
  );
  await check(
    'profile address change atomically invalidates consent',
    async () => {
      await owner.query(
        "UPDATE gf.users SET email='new@example.invalid' WHERE id=$1",
        [actor.userId],
      );
      assert.equal((await as(() => mail.profile())).confirmed, false);
    },
  );
  await check(
    'restore generation quarantines old jobs, preserves accepted and unknown',
    async () => {
      for (const state of ['pending', 'dispatching', 'accepted', 'unknown'])
        await owner.query(
          "INSERT INTO gf.mail_outbox(user_id,job_kind,logical_slot,recipient,preference_revision,config_version,message_id,state) VALUES($1,'digest',$2,'synthetic@example.invalid',1,1,$3,$4)",
          [actor.userId, state, randomUUID(), state],
        );
      await owner.query(
        'UPDATE gf.auth_state SET generation=gen_random_uuid()',
      );
      await mail.tick();
      const states = (
        await db.read(
          "SELECT state FROM gf.mail_outbox WHERE logical_slot IN ('pending','dispatching','accepted','unknown') ORDER BY state",
        )
      ).map((r) => r.state);
      assert.deepEqual(states, [
        'accepted',
        'quarantined',
        'quarantined',
        'unknown',
      ]);
      const c = (await db.read('SELECT paused,reason FROM gf.mail_control'))[0];
      assert.equal(c.paused, true);
      assert.equal(c.reason, 'restore_confirmation_required');
      assert.ok(await db.ready());
    },
  );
  console.log(`${checks} M4 PG18 mail checks passed`);
} finally {
  await db.close();
  await owner.end();
  await rm(temp, { recursive: true, force: true });
}
