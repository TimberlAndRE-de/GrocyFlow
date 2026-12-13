/** Real PostgreSQL 18, synthetic data only. Must target the isolated test runner. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { migrate } from '../../scripts/db-migrate.mts';
import {
  Database,
  CommitUnknown,
} from '../../src/lib/server/database/database.ts';
import { SCHEMA_SHA256 } from '../../src/lib/server/database/schema.ts';
import { Quantity } from '../../src/lib/standalone/quantity.ts';
if (
  process.env.GF_PG_DISPOSABLE !== '1' ||
  !process.env.GF_TEST_ADMIN_URL ||
  !process.env.GF_TEST_RUNTIME_URL
)
  throw new Error('Disposable test URLs required');
const adminURL = process.env.GF_TEST_ADMIN_URL;
const migrationURL = process.env.GF_TEST_MIGRATION_URL!;
const admin = new pg.Client({ connectionString: adminURL });
await admin.connect();
let checks = 0;
async function check(name: string, work: () => Promise<void>) {
  await work();
  checks++;
  console.log(`ok ${checks} - ${name}`);
}
const db = new Database(process.env.GF_TEST_RUNTIME_URL, 2, {
  schemaVersion: 1,
});
try {
  await check('fresh schema not ready', async () =>
    assert.equal(await db.ready(), false),
  );
  const sql = (
    await readFile(
      new URL('../../db/migrations/001_foundation.sql', import.meta.url),
      'utf8',
    )
  ).replace(/\r\n/g, '\n');
  assert.equal(createHash('sha256').update(sql).digest('hex'), SCHEMA_SHA256);
  await check('explicit migration and repeat are safe', async () => {
    assert.equal((await migrate(migrationURL, 1)).length, 1);
    assert.equal((await migrate(migrationURL, 1)).length, 0);
    assert.equal(await db.ready(), true);
  });
  await check('only system data seeded', async () => {
    for (const name of [
      'products',
      'stock_batches',
      'inventory_movements',
      'shopping_entries',
      'idempotency_records',
    ])
      assert.equal(
        (await admin.query(`SELECT count(*)::text AS n FROM gf.${name}`))
          .rows[0].n,
        '0',
      );
    assert.equal(
      (await admin.query('SELECT name FROM gf.locations')).rows[0].name,
      'Mini-Lädchen',
    );
  });
  await check(
    'runtime refuses privileged credentials; backup cannot mutate or migrate',
    async () => {
      const unsafe = new Database(adminURL, 4, { schemaVersion: 1 });
      try {
        assert.equal(await unsafe.ready(), false);
      } finally {
        await unsafe.close();
      }
      const backup = new pg.Client({
        connectionString: process.env.GF_TEST_BACKUP_URL,
      });
      await backup.connect();
      try {
        assert.equal(
          (await backup.query('SELECT count(*)::text AS n FROM gf.locations'))
            .rows[0].n,
          '1',
        );
        await assert.rejects(
          backup.query("INSERT INTO gf.locations(name) VALUES('forbidden')"),
        );
        await assert.rejects(backup.query('SET ROLE gf_migration'));
      } finally {
        await backup.end();
      }
      await assert.rejects(migrate(process.env.GF_TEST_RUNTIME_URL!));
    },
  );
  await check('all foreign keys have nonpartial leading indexes', async () => {
    const missing = await admin.query(
      "SELECT c.conname FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE c.contype='f' AND n.nspname='gf' AND NOT EXISTS(SELECT 1 FROM pg_index i WHERE i.indrelid=c.conrelid AND i.indisvalid AND i.indpred IS NULL AND (i.indkey::text || ' ') LIKE (array_to_string(c.conkey,' ') || ' %'))",
    );
    assert.equal(missing.rowCount, 0);
  });
  await check(
    'readiness and reads never modify application tuples',
    async () => {
      const before = await admin.query(
        'SELECT xmin::text,* FROM gf.command_epoch',
      );
      for (let i = 0; i < 3; i++) assert.equal(await db.ready(), true);
      assert.deepEqual(
        (await admin.query('SELECT xmin::text,* FROM gf.command_epoch')).rows,
        before.rows,
      );
      await assert.rejects(
        db.read(
          "INSERT INTO gf.locations(name) VALUES('forbidden read') RETURNING id",
        ),
      );
    },
  );
  await check(
    'runtime cannot administer, bypass roles or erase audit',
    async () => {
      for (const statement of [
        'CREATE TABLE gf.evil(id int)',
        'CREATE TABLE public.evil(id int)',
        'UPDATE gf.command_epoch SET epoch=gen_random_uuid()',
        'DELETE FROM gf.idempotency_records',
        'UPDATE gf.schema_contract SET version=2',
        'DELETE FROM gf.inventory_movements',
        'UPDATE gf.product_images SET credit=credit',
        'SET ROLE gf_migration',
      ])
        await assert.rejects(db.transaction((c) => c.query(statement)));
    },
  );
  let productId: string;
  await check(
    'duplicate product/type names; barcode identity preserves zeros',
    async () => {
      const result = await db.transaction(async (c) => {
        const unit = (
          await c.query("SELECT id::text FROM gf.quantity_units WHERE code='g'")
        ).rows[0].id;
        const loc = (await c.query('SELECT id::text FROM gf.locations LIMIT 1'))
          .rows[0].id;
        const types = await c.query(
          'INSERT INTO gf.product_types(name,unit_id) VALUES($1,$2),($1,$2) RETURNING id::text,minimum::text',
          ['Synthetic type', unit],
        );
        assert.equal(types.rows.length, 2);
        assert.equal(types.rows[0].minimum, '0');
        const products = await c.query(
          'INSERT INTO gf.products(name,stock_unit_id,purchase_unit_id,consume_unit_id,default_location_id) VALUES($1,$2,$2,$2,$3),($1,$2,$2,$2,$3) RETURNING id::text,state',
          ['Synthetic product', unit, loc],
        );
        assert.equal(products.rows.length, 2);
        assert.equal(products.rows[0].state, 'draft');
        await c.query(
          'INSERT INTO gf.barcodes(code,product_id,unit_id,package_amount) VALUES($1,$2,$3,$4)',
          ['0000123456789', products.rows[0].id, unit, '750'],
        );
        return products.rows[0].id;
      });
      productId = result;
      assert.equal(
        (await db.read('SELECT code FROM gf.barcodes'))[0].code,
        '0000123456789',
      );
      await assert.rejects(
        db.transaction((c) =>
          c.query(
            'INSERT INTO gf.barcodes(code,product_id,unit_id,package_amount) SELECT code,product_id,unit_id,package_amount FROM gf.barcodes',
          ),
        ),
      );
      await assert.rejects(
        db.transaction((c) =>
          c.query(
            "INSERT INTO gf.barcodes(code,product_id,unit_id,package_amount) VALUES('missing',999999,999999,1)",
          ),
        ),
      );
    },
  );
  await check('parameterized SQL and transaction rollback', async () => {
    const hostile = "name'); DROP TABLE gf.products; --";
    await assert.rejects(
      db.transaction(async (c) => {
        await c.query('INSERT INTO gf.locations(name) VALUES($1)', [hostile]);
        throw new Error('abort');
      }),
    );
    assert.equal(
      (
        await db.read(
          'SELECT count(*)::text AS n FROM gf.locations WHERE name=$1',
          [hostile],
        )
      )[0].n,
      '0',
    );
  });
  await check('numeric/bigint/date and exact JSON round trips', async () => {
    const rows = await db.read(
      "SELECT 9007199254740993::bigint AS id, 0.000000000000000000000000000001::numeric AS tiny, DATE '2028-02-29' AS date, jsonb_build_object('amount',333.000000000000000000001::numeric::text) AS exact",
    );
    assert.equal(rows[0].id, '9007199254740993');
    assert.equal(rows[0].tiny, '0.000000000000000000000000000001');
    assert.equal(rows[0].date, '2028-02-29');
    assert.equal(rows[0].exact.amount, '333.000000000000000000001');
    const third = new Quantity(1n, 3n);
    const round = await db.read(
      'SELECT $1::gf.exact_integer::text AS numerator,$2::gf.exact_integer::text AS denominator',
      [third.toJSON().numerator, third.toJSON().denominator],
    );
    assert.deepEqual(
      Quantity.fromJSON(
        round[0] as { numerator: string; denominator: string },
      ).toJSON(),
      third.toJSON(),
    );
  });
  await check('domain bounds reject rounding/nonfinite/overflow', async () => {
    for (const value of [
      'NaN',
      'Infinity',
      '-Infinity',
      '1000000000001',
      '0.0000000000000000000000000000001',
    ])
      await assert.rejects(db.read('SELECT $1::gf.quantity', [value]));
    await assert.rejects(db.read('SELECT $1::gf.nonnegative', ['-1']));
    for (const value of ['1.5', 'NaN', '1e60'])
      await assert.rejects(db.read('SELECT $1::gf.exact_integer', [value]));
  });
  await check(
    'nullable dates, sentinel refusal, negative stock and product-unit FK',
    async () => {
      await db.transaction(async (c) => {
        await c.query(
          'INSERT INTO gf.stock_batches(product_id,unit_id,location_id,remaining) SELECT id,stock_unit_id,default_location_id,0 FROM gf.products WHERE id=$1',
          [productId],
        );
      });
      for (const value of ['-1', 'NaN'])
        await assert.rejects(
          db.transaction((c) =>
            c.query('UPDATE gf.stock_batches SET remaining=$1', [value]),
          ),
        );
      await assert.rejects(
        db.transaction((c) =>
          c.query("UPDATE gf.stock_batches SET due_date='2999-12-31'"),
        ),
      );
      await assert.rejects(
        db.transaction((c) =>
          c.query('UPDATE gf.stock_batches SET unit_id=999999'),
        ),
      );
    },
  );
  await check(
    'rational demand canonical constraints and free-text separation',
    async () => {
      await admin.query('INSERT INTO gf.shopping_lists DEFAULT VALUES');
      await admin.query(
        "INSERT INTO gf.shopping_entries(list_id,kind,type_id) SELECT l.id,'type',t.id FROM gf.shopping_lists l CROSS JOIN gf.product_types t LIMIT 1",
      );
      await admin.query(
        'INSERT INTO gf.manual_shopping_demand(entry_id,numerator,denominator) SELECT id,1,3 FROM gf.shopping_entries',
      );
      for (const statement of [
        'UPDATE gf.manual_shopping_demand SET denominator=0',
        'UPDATE gf.manual_shopping_demand SET numerator=2,denominator=6',
        'UPDATE gf.manual_shopping_demand SET package_requests=-1',
      ])
        await assert.rejects(db.transaction((c) => c.query(statement)));
    },
  );
  await check('schema version/checksum/new migration refusal', async () => {
    await admin.query('UPDATE gf.schema_contract SET version=2');
    assert.equal(await db.ready(), false);
    await assert.rejects(migrate(migrationURL, 1));
    await assert.rejects(db.read('SELECT 1'));
    await admin.query('UPDATE gf.schema_contract SET version=1');
    await admin.query(
      "UPDATE gf.schema_contract SET migration_sha256=repeat('0',64)",
    );
    assert.equal(await db.ready(), false);
    await admin.query('UPDATE gf.schema_contract SET migration_sha256=$1', [
      SCHEMA_SHA256,
    ]);
    await admin.query(
      "INSERT INTO gf.schema_migrations(name,run_on) VALUES('future',now())",
    );
    assert.equal(await db.ready(), false);
    await admin.query("DELETE FROM gf.schema_migrations WHERE name='future'");
    assert.equal(await db.ready(), true);
  });
  await check(
    'category DAG, explicit conversion pair and referenced type unit constraints',
    async () => {
      const cats = await admin.query(
        "INSERT INTO gf.categories(provider,external_tag,labels) VALUES('local','synthetic-a','{}'),('local','synthetic-b','{}') RETURNING id::text",
      );
      const [a, b] = cats.rows.map((r) => r.id);
      await admin.query(
        "INSERT INTO gf.category_edges(parent_id,child_id,taxonomy_revision) VALUES($1,$2,'test')",
        [a, b],
      );
      await assert.rejects(
        admin.query(
          "INSERT INTO gf.category_edges(parent_id,child_id,taxonomy_revision) VALUES($1,$2,'test')",
          [b, a],
        ),
      );
      const type = (
        await admin.query(
          'SELECT id::text FROM gf.product_types ORDER BY id LIMIT 1',
        )
      ).rows[0].id;
      await admin.query('UPDATE gf.products SET type_id=$1 WHERE id=$2', [
        type,
        productId,
      ]);
      await assert.rejects(
        db.transaction((c) =>
          c.query(
            "UPDATE gf.product_types SET unit_id=(SELECT id FROM gf.quantity_units WHERE code='kg') WHERE id=$1",
            [type],
          ),
        ),
      );
      const units = await admin.query(
        "SELECT id::text FROM gf.quantity_units WHERE code IN ('g','kg') ORDER BY id",
      );
      await db.transaction((c) =>
        c.query(
          "INSERT INTO gf.quantity_conversions(product_id,from_unit_id,to_unit_id,numerator,denominator,evidence) VALUES($1,$2,$3,1,1000,'{}')",
          [productId, units.rows[0].id, units.rows[1].id],
        ),
      );
      await assert.rejects(
        db.transaction((c) =>
          c.query(
            'UPDATE gf.quantity_conversions SET numerator=2,denominator=2000',
          ),
        ),
      );
      await assert.rejects(
        db.transaction((c) =>
          c.query('UPDATE gf.quantity_conversions SET denominator=0'),
        ),
      );
    },
  );
  await check(
    'server-confirmed deferred COMMIT rejection rolls back without ambiguous status',
    async () => {
      await assert.rejects(
        db.transaction((c) =>
          c.query(
            "INSERT INTO gf.inventory_operations(kind,command_id) VALUES('purchase','00000000-0000-4000-8000-000000000001')",
          ),
        ),
        (error: unknown) =>
          error instanceof pg.DatabaseError && error.code === '23503',
      );
      assert.equal(
        (
          await db.read(
            'SELECT count(*)::text AS n FROM gf.inventory_operations',
          )
        )[0].n,
        '0',
      );
    },
  );
  await check(
    'epoch rotation preserves receipts and requires an active epoch',
    async () => {
      await admin.query(
        "INSERT INTO gf.idempotency_records(command_id,epoch,action,request_sha256,receipt) SELECT gen_random_uuid(),epoch,'synthetic',repeat('a',64),'{}' FROM gf.command_epoch WHERE active",
      );
      await admin.query('BEGIN');
      await admin.query('UPDATE gf.command_epoch SET active=false');
      await admin.query(
        'INSERT INTO gf.command_epoch(epoch) VALUES(gen_random_uuid())',
      );
      await admin.query('COMMIT');
      assert.equal(await db.ready(), true);
      assert.equal(
        (
          await admin.query(
            'SELECT count(*)::text AS n FROM gf.idempotency_records',
          )
        ).rows[0].n,
        '1',
      );
      await admin.query('UPDATE gf.command_epoch SET active=false');
      assert.equal(await db.ready(), false);
      await admin.query(
        'UPDATE gf.command_epoch SET active=true WHERE epoch=(SELECT epoch FROM gf.command_epoch ORDER BY epoch LIMIT 1)',
      );
      assert.equal(await db.ready(), true);
    },
  );
  await check(
    'lost COMMIT response reports ambiguity and never retries',
    async () => {
      let runs = 0;
      await assert.rejects(
        db.transaction(async (c) => {
          runs++;
          await c.query(
            "INSERT INTO gf.locations(name) VALUES('Synthetic lost acknowledgement')",
          );
          c.query = new Proxy(c.query, {
            apply(target, thisArg, args) {
              const result = Reflect.apply(target, thisArg, args);
              return args[0] === 'COMMIT'
                ? result.then(() => {
                    throw new Error('injected lost response');
                  })
                : result;
            },
          });
        }),
        CommitUnknown,
      );
      assert.equal(runs, 1);
      assert.equal(
        (
          await db.read(
            "SELECT count(*)::text AS n FROM gf.locations WHERE name='Synthetic lost acknowledgement'",
          )
        )[0].n,
        '1',
      );
    },
  );
  await check('durability configuration refusal', async () => {
    const url = new URL(process.env.GF_TEST_RUNTIME_URL!);
    url.searchParams.set('options', '-c synchronous_commit=off');
    const unsafe = new Database(url.toString(), 4, { schemaVersion: 1 });
    try {
      assert.equal(await unsafe.ready(), false);
    } finally {
      await unsafe.close();
    }
  });
  await check(
    'bounded pool, concurrent clients and graceful close',
    async () => {
      await Promise.all(
        Array.from({ length: 8 }, () => db.read('SELECT pg_sleep(0.01)')),
      );
      assert.ok(db.pool.totalCount <= 2);
      let signal!: () => void;
      const started = new Promise<void>((resolve) => {
        signal = resolve;
      });
      const pending = db.transaction(async (c) => {
        signal();
        await c.query('SELECT pg_sleep(0.1)');
      });
      await started;
      const closed = db.close();
      await pending;
      await closed;
      await db.close();
      assert.equal(await db.ready(), false);
      await assert.rejects(db.read('SELECT 1'));
    },
  );
  console.log(`${checks} real PostgreSQL integration checks passed`);
} finally {
  await db.close();
  await admin.end();
}
