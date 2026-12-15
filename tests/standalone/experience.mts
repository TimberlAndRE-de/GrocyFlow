import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { migrate } from '../../scripts/db-migrate.mts';
import { Database } from '../../src/lib/server/database/database.ts';
import { InventoryEngine } from '../../src/lib/server/inventory/engine.ts';
import { Experience, localMatches } from '../../src/lib/server/experience.ts';
import catalog from '../../data/catalog-v1.json' with { type: 'json' };
import { Catalog } from '../../src/lib/server/catalog/catalog.ts';
import { ImageStore } from '../../src/lib/server/catalog/images.ts';
import { ShoppingEngine } from '../../src/lib/server/shopping/engine.ts';
import { tmpdir } from 'node:os';
if (
  process.env.GF_PG_DISPOSABLE !== '1' ||
  !process.env.GF_TEST_RUNTIME_URL ||
  !process.env.GF_TEST_MIGRATION_URL ||
  !process.env.GF_TEST_ADMIN_URL
)
  throw Error('Isolated fixture required');
const admin = new pg.Client({
  connectionString: process.env.GF_TEST_ADMIN_URL,
});
await admin.connect();
// Owner-created homonyms with different units/minimums must never be merged.
await admin.query(
  "INSERT INTO gf.product_types(name,unit_id,minimum,version) SELECT 'Mayonnaise',id,7,9 FROM gf.quantity_units WHERE code='ml'",
);
await admin.query(
  "INSERT INTO gf.product_types(name,unit_id,minimum,version) SELECT 'Mayonnaise',id,13,4 FROM gf.quantity_units WHERE code='g'",
);
const preserved = [
  'products',
  'barcodes',
  'stock_batches',
  'inventory_movements',
  'inventory_operations',
  'idempotency_records',
  'manual_shopping_demand',
  'shopping_entries',
  'product_external_snapshots',
];
const snapshot = async () => {
  const result: Record<string, unknown> = {};
  for (const table of preserved)
    result[table] = (
      await admin.query(
        `SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) AS data FROM gf.${table} t`,
      )
    ).rows[0].data;
  return result;
};
const before = await snapshot(),
  oldTypes = (await admin.query('SELECT * FROM gf.product_types ORDER BY id'))
    .rows;
await migrate(process.env.GF_TEST_MIGRATION_URL, 5);
const database = new Database(process.env.GF_TEST_RUNTIME_URL, 4, {
    schemaVersion: 5,
  }),
  experience = new Experience(database),
  stock = new InventoryEngine(database);
const epoch = await stock.epoch();
const command = (action: string, payload: unknown) => ({
  protocol: 1,
  commandId: randomUUID(),
  epoch,
  action,
  payload,
});
let checks = 0;
async function check(name: string, work: () => Promise<void>) {
  await work();
  console.log(`ok M5 experience ${++checks} - ${name}`);
}
try {
  await check(
    'catalog homonyms preserve both owners and expose an explicit conflict',
    async () => {
      const master = await experience.master();
      const same = master.types.filter((t) => t.name === 'Mayonnaise');
      assert.equal(same.length, 2);
      assert.ok(same.every((t) => t.catalog_key === null));
      const conflict = master.conflicts.find(
        (c) => c.key === 'gf-v1-mayonnaise',
      );
      assert.equal(conflict?.ids.length, 2);
    },
  );
  await check(
    'upgrade preserves quantities, history, receipts and existing shopping rows',
    async () => assert.deepEqual(await snapshot(), before),
  );
  await check(
    'upgrade preserves every old type id, unit, minimum, version and assignment',
    async () => {
      for (const old of oldTypes) {
        const now = (
          await admin.query('SELECT * FROM gf.product_types WHERE id=$1', [
            old.id,
          ])
        ).rows[0];
        for (const k of Object.keys(old)) assert.deepEqual(now[k], old[k]);
      }
    },
  );
  await check(
    'explicit seed produces real types and all catalog decisions',
    async () => {
      const master = await experience.master();
      assert.ok(master.types.length >= catalog.types.length);
      assert.equal(master.categories.length, 16);
      assert.equal(
        (
          await admin.query(
            'SELECT count(*)::int AS n FROM gf.catalog_seed_decisions',
          )
        ).rows[0].n,
        catalog.types.length,
      );
      for (const t of master.types.filter((t) => t.catalog_key))
        assert.equal(t.minimum, '0');
    },
  );
  await check(
    'repeat migration is idempotent and does not duplicate catalog or history',
    async () => {
      const master = await experience.master();
      await migrate(process.env.GF_TEST_MIGRATION_URL!, 5);
      assert.deepEqual(await experience.master(), master);
      assert.deepEqual(await snapshot(), before);
    },
  );
  await check(
    'schema mismatch fails readiness instead of applying an implicit migration',
    async () => {
      const old = new Database(process.env.GF_TEST_RUNTIME_URL!);
      try {
        assert.equal(await old.ready(), false);
      } finally {
        await old.close();
      }
    },
  );
  let prefs = await experience.preferences();
  await check(
    'preference changes use version CAS and durable receipts',
    async () => {
      const cmd = command('preferences.set', {
        version: prefs.version,
        value: { ...prefs.value, minimum: true },
      });
      const first = await experience.execute(cmd);
      assert.deepEqual(await experience.execute(cmd), first);
      assert.equal(
        (await experience.preferences()).version,
        String(BigInt(prefs.version) + 1n),
      );
      await assert.rejects(
        experience.execute(
          command('preferences.set', {
            version: prefs.version,
            value: prefs.value,
          }),
        ),
      );
      prefs = await experience.preferences();
    },
  );
  await check(
    'concurrent household preference updates have one winner',
    async () => {
      const commands = [true, false].map((due) =>
        command('preferences.set', {
          version: prefs.version,
          value: { ...prefs.value, due },
        }),
      );
      const result = await Promise.allSettled(
        commands.map((c) => experience.execute(c)),
      );
      assert.equal(result.filter((r) => r.status === 'fulfilled').length, 1);
      prefs = await experience.preferences();
      await experience.execute(
        command('preferences.set', {
          version: prefs.version,
          value: { ...prefs.value, due: true },
        }),
      );
      prefs = await experience.preferences();
    },
  );
  await check(
    'arbitrary or oversized settings and icon IDs are rejected',
    async () => {
      await assert.rejects(
        experience.execute(
          command('preferences.set', {
            version: prefs.version,
            value: { ...prefs.value, leadDays: 31 },
          }),
        ),
      );
      const t = (await experience.master()).types.find((t) => t.catalog_key)!;
      await assert.rejects(
        experience.execute(
          command('master.type', {
            id: t.id,
            version: t.version,
            name: t.name,
            unitId: t.unit_id,
            minimum: '0',
            categoryId: t.category_id,
            icon: '../../private',
            aliases: [],
          }),
        ),
      );
    },
  );
  await check(
    'concurrent identical notices create one shared history entry',
    async () => {
      await Promise.all(
        Array.from({ length: 10 }, () =>
          experience.notice(
            'off:synthetic',
            'off',
            'warning',
            'Synthetic optional metadata error',
            { view: 'stock' },
            true,
            'unavailable',
          ),
        ),
      );
      assert.equal(
        (await experience.notifications()).filter(
          (n) => n.title === 'Synthetic optional metadata error',
        ).length,
        1,
      );
    },
  );
  await check(
    'condition resolution and recurrence produce a new event without deleting history',
    async () => {
      await experience.notice(
        'off:synthetic',
        'off',
        'warning',
        'Synthetic optional metadata error',
        {},
        false,
        'unavailable',
      );
      await experience.notice(
        'off:synthetic',
        'off',
        'warning',
        'Synthetic optional metadata error',
        {},
        true,
        'unavailable',
      );
      const notices = (await experience.notifications()).filter(
        (n) => n.title === 'Synthetic optional metadata error',
      );
      assert.equal(notices.length, 2);
      assert.equal(notices.filter((n) => n.active).length, 1);
    },
  );
  await check(
    'read acknowledgements survive a fresh server object and preserve inventory',
    async () => {
      const id = (await experience.notifications())[0].id;
      await experience.execute(command('notifications.read', { ids: [id] }));
      assert.ok(
        (await new Experience(database).notifications()).find(
          (n) => n.id === id,
        )?.seen_at,
      );
      assert.deepEqual(await snapshot(), {
        ...before,
        idempotency_records: (await snapshot()).idempotency_records,
      });
    },
  );
  await check(
    'disabled event types do not create history entries',
    async () => {
      await experience.notice(
        'backup:test',
        'backupSuccess',
        'success',
        'Unverified test',
        {},
        true,
        'test',
      );
      assert.ok(
        !(await experience.notifications()).some(
          (n) => n.title === 'Unverified test',
        ),
      );
    },
  );
  const product = (
    await admin.query(
      'SELECT p.id::text,p.name FROM gf.products p WHERE EXISTS(SELECT 1 FROM gf.stock_batches b WHERE b.product_id=p.id AND b.remaining>0) ORDER BY p.id LIMIT 1',
    )
  ).rows[0];
  const batch = (
    await admin.query(
      'SELECT id::text FROM gf.stock_batches WHERE product_id=$1 AND remaining>0 ORDER BY id LIMIT 1',
      [product.id],
    )
  ).rows[0];
  await check(
    'server-side Berlin due dates work without a browser',
    async () => {
      await admin.query(
        "UPDATE gf.stock_batches SET due_date='2026-12-15',date_kind='use_by' WHERE id=$1",
        [batch.id],
      );
      await experience.check(Date.parse('2026-12-14T12:00:00Z'));
      const n = (await experience.notifications()).find(
        (n) => n.target.batchId === batch.id,
      );
      assert.ok(n?.title.includes('Verbrauchsdatum'));
      assert.ok(n?.active);
    },
  );
  await check('daily checks coalesce unchanged conditions', async () => {
    const before = (await experience.notifications()).filter(
      (n) => n.target.batchId === batch.id,
    ).length;
    await experience.check(Date.parse('2026-12-14T13:00:00Z'));
    assert.equal(
      (await experience.notifications()).filter(
        (n) => n.target.batchId === batch.id,
      ).length,
      before,
    );
  });
  await check(
    'reaching due date creates distinct event and changing date resolves old condition',
    async () => {
      await experience.check(Date.parse('2026-12-15T12:00:00Z'));
      assert.equal(
        (await experience.notifications()).filter(
          (n) => n.target.batchId === batch.id,
        ).length,
        2,
      );
      await admin.query(
        "UPDATE gf.stock_batches SET due_date='2027-12-15' WHERE id=$1",
        [batch.id],
      );
      await experience.check(Date.parse('2026-12-15T12:00:00Z'));
      assert.ok(
        (await experience.notifications())
          .filter((n) => n.target.batchId === batch.id)
          .every((n) => !n.active),
      );
    },
  );
  await check(
    'missing dates and far-future sentinel never produce due notices',
    async () => {
      await assert.rejects(
        admin.query(
          "UPDATE gf.stock_batches SET due_date='2999-12-31',date_kind='best_before' WHERE id=$1",
          [batch.id],
        ),
      );
      await admin.query(
        "UPDATE gf.stock_batches SET due_date=NULL,date_kind='unknown' WHERE id=$1",
        [batch.id],
      );
      const n = (await experience.notifications()).length;
      await experience.check(Date.parse('2026-12-15T12:00:00Z'));
      assert.equal((await experience.notifications()).length, n);
    },
  );
  await check(
    'in-use types reject archival and unsafe unit changes',
    async () => {
      const t = (await experience.master()).types.find(
        (t) => Number(t.product_count) > 0,
      )!;
      await assert.rejects(
        experience.execute(
          command('master.type', {
            id: t.id,
            version: t.version,
            name: t.name,
            unitId: t.unit_id,
            minimum: t.minimum,
            categoryId: t.category_id,
            icon: t.icon,
            archive: true,
          }),
        ),
      );
    },
  );
  await check(
    'custom category names and ordering are versioned and editable',
    async () => {
      const created = await experience.execute(
        command('master.category', {
          name: 'Synthetic category',
          position: 999,
        }),
      );
      assert.ok(created);
      const c = (await experience.master()).categories.find(
        (c) => c.name === 'Synthetic category',
      )!;
      await experience.execute(
        command('master.category', {
          id: c.id,
          version: c.version,
          name: 'Synthetic renamed',
          position: 998,
        }),
      );
      assert.ok(
        (await experience.master()).categories.some(
          (c) => c.name === 'Synthetic renamed',
        ),
      );
    },
  );
  await check('retention bounds shared history', async () => {
    await admin.query(
      "UPDATE gf.notifications SET created_at=now()-interval '91 days' WHERE key='off:synthetic'",
    );
    await experience.check();
    assert.ok(
      !(await experience.notifications()).some(
        (n) => n.title === 'Synthetic optional metadata error',
      ),
    );
  });
  await check(
    'enabled rules protect units and archived types cannot be reattached through old APIs',
    async () => {
      const unit = (
        await database.read(
          "SELECT id::text FROM gf.quantity_units WHERE code='g'",
        )
      )[0].id;
      await experience.execute(
        command('master.type', {
          name: 'Synthetic archive boundary',
          unitId: unit,
          minimum: '0',
          categoryId: null,
          icon: 'fallback',
        }),
      );
      const t = (await experience.master()).types.find(
        (t) => t.name === 'Synthetic archive boundary',
      )!;
      const service = new Catalog(database, new ImageStore(tmpdir()));
      await service.execute(
        command('catalog.rule', {
          typeId: t.id,
          categoryId: null,
          term: 'archiveboundary',
          exclude: [],
          confirmed: true,
        }),
      );
      const payload = {
        id: t.id,
        version: t.version,
        name: t.name,
        unitId: t.unit_id,
        minimum: t.minimum,
        categoryId: t.category_id,
        icon: t.icon,
      };
      await assert.rejects(
        experience.execute(
          command('master.type', { ...payload, archive: true }),
        ),
      );
      const otherUnit = (
        await database.read(
          "SELECT id::text FROM gf.quantity_units WHERE code='ml'",
        )
      )[0].id;
      await assert.rejects(
        experience.execute(
          command('master.type', { ...payload, unitId: otherUnit }),
        ),
      );
      const rule = (await experience.master()).rules.find(
        (r) => r.type_id === t.id,
      )!;
      await experience.execute(
        command('master.rule', {
          id: rule.id,
          version: rule.version,
          enabled: false,
        }),
      );
      await experience.execute(
        command('master.type', { ...payload, archive: true }),
      );
      const archived = (
        await admin.query(
          'SELECT version::text FROM gf.product_types WHERE id=$1',
          [t.id],
        )
      ).rows[0];
      const p = (
        await admin.query(
          'SELECT id::text,version::text FROM gf.products ORDER BY id LIMIT 1',
        )
      ).rows[0];
      await assert.rejects(
        new ShoppingEngine(database).execute(
          command('type.assign', {
            productId: p.id,
            productVersion: p.version,
            typeId: t.id,
            typeVersion: archived.version,
            ownerConfirmed: true,
          }),
        ),
      );
      await assert.rejects(
        service.execute(
          command('catalog.rule', {
            typeId: t.id,
            categoryId: null,
            term: 'archiveboundarynew',
            exclude: [],
            confirmed: true,
          }),
        ),
      );
      await assert.rejects(
        experience.execute(
          command('master.rule', {
            id: rule.id,
            version: String(BigInt(rule.version) + 1n),
            enabled: true,
          }),
        ),
      );
    },
  );
  await check(
    'catalog suggestions never invent mass-volume conversions',
    async () => {
      const master = await experience.master();
      assert.deepEqual(
        localMatches(
          'Senf',
          ['en:mustards'],
          'volume',
          master.types.filter((t) => t.name === 'Senf'),
        ),
        [],
      );
    },
  );
  await check(
    'periodic shortage snapshot cannot overwrite a concurrent confirmed purchase',
    async () => {
      const unit = (
        await database.read(
          "SELECT id::text FROM gf.quantity_units WHERE code='g'",
        )
      )[0].id;
      const location = (
        await database.read(
          "SELECT value#>>'{}' AS id FROM gf.application_settings WHERE key='scan_location_id'",
        )
      )[0].id;
      await experience.execute(
        command('master.type', {
          name: 'Synthetic notice race',
          unitId: unit,
          minimum: '100',
          categoryId: null,
          icon: 'fallback',
        }),
      );
      const t = (await experience.master()).types.find(
        (t) => t.name === 'Synthetic notice race',
      )!;
      let release = () => {},
        reached = () => {},
        didReach = false;
      const gate = new Promise<void>((r) => (release = r)),
        observed = new Promise<void>((r) => (reached = r));
      const checking = new Experience(database, 'Europe/Berlin', {
        afterSnapshot: async () => {
          didReach = true;
          reached();
          await gate;
        },
      }).check();
      try {
        await Promise.race([observed, checking]);
        assert.equal(didReach, true);
        let completed = false;
        const purchase = stock
          .execute(
            command('inventory.purchase', {
              barcode: 'synthetic-notice-race',
              draft: {
                name: 'Synthetic notice race product',
                stockUnitId: unit,
                packageUnitId: unit,
                packageAmount: '200',
                locationId: location,
                ownerConfirmed: true,
                type: { id: t.id, version: t.version },
              },
              due: { date: null, kind: 'unknown' },
            }),
          )
          .then(() => {
            completed = true;
          });
        await new Promise((r) => setTimeout(r, 40));
        assert.equal(completed, false);
        release();
        await Promise.all([checking, purchase]);
        assert.ok(
          (await experience.notifications())
            .filter((n) => n.target.typeId === t.id)
            .every((n) => !n.active),
        );
      } finally {
        release();
        await checking.catch(() => {});
      }
    },
  );
  console.log(`${checks} experience PostgreSQL checks passed`);
} finally {
  await database.close();
  await admin.end();
}
