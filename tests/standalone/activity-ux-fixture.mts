import pg from 'pg';
import { Identity, passwordHash } from '../../src/lib/server/identity.ts';
import { withActor, type Actor } from '../../src/lib/server/auth-context.ts';
import { InventoryEngine } from '../../src/lib/server/inventory/engine.ts';
import { ShoppingEngine } from '../../src/lib/server/shopping/engine.ts';
import { Catalog } from '../../src/lib/server/catalog/catalog.ts';
import { ImageStore } from '../../src/lib/server/catalog/images.ts';
import type { Database } from '../../src/lib/server/database/database.ts';
import { randomUUID } from 'node:crypto';

export async function seedActivityUx(database: Database, images: string) {
  if (process.env.GF_PG_DISPOSABLE !== '1')
    throw Error('Disposable fixture only');
  const c = new pg.Client({
    connectionString: process.env.GF_TEST_MIGRATION_URL,
  });
  await c.connect();
  try {
    await c.query('SET ROLE gf_migration');
    for (const [name, display] of [
      ['nora', 'Nora Test'],
      ['milo', 'Milo Test'],
      ['lea', 'Lea Test'],
      [
        'long',
        'Synthetischer Langnamen-Test mit besonders ausführlichem Anzeigenamen für kleine Bildschirme',
      ],
    ])
      await c.query(
        "INSERT INTO gf.users(username,display_name,role,password_hash,must_change_password)VALUES($1,$2,'user',$3,false) ON CONFLICT(username) DO NOTHING",
        [
          'ux.' + name,
          display,
          await passwordHash('Synthetic UX fixture password'),
        ],
      );
    const identity = new Identity(database);
    const actors: Actor[] = [];
    for (const name of ['nora', 'milo', 'lea', 'long']) {
      const login = await identity.login(
        'ux.' + name,
        'Synthetic UX fixture password',
        '127.0.0.9',
        true,
      );
      const actor = await identity.session(login.token!);
      if (!actor) throw Error('Missing fixture actor');
      actors.push(actor);
    }
    const stock = new InventoryEngine(database),
      epoch = await stock.epoch();
    const command = (action: string, payload: unknown) => ({
      protocol: 1 as const,
      commandId: randomUUID(),
      epoch,
      action,
      payload,
    });
    const shopping = new ShoppingEngine(database);
    const entries: Array<{ entryId: string; version: string }> = [];
    for (let i = 1; i <= 55; i++) {
      const added = await withActor(actors[2], () =>
        shopping.execute(
          command('shopping.text', {
            text: `Vorratsposten ${String(i).padStart(2, '0')}`,
          }),
        ),
      );
      const entryId = (added.result as { id: string }).id;
      const checked = await withActor(actors[2], () =>
        shopping.execute(
          command('shopping.check', { entryId, version: '1', done: true }),
        ),
      );
      entries.push({
        entryId,
        version: (checked.result as { version: string }).version,
      });
    }
    await withActor(actors[2], () =>
      shopping.execute(command('shopping.finish', { entries })),
    );
    await withActor(actors[3], () =>
      shopping.execute(
        command('shopping.text', {
          text: 'Langnamen-Test mit ausführlicher synthetischer Produktbeschreibung für schmale Smartphoneansichten',
        }),
      ),
    );
    const unit = (
      await database.read(
        "SELECT id::text FROM gf.quantity_units WHERE code='g'",
      )
    )[0].id;
    const location = (
      await database.read('SELECT id::text FROM gf.locations LIMIT 1')
    )[0].id;
    const purchase = async (barcode: string, name: string, amount: string) => {
      const known = await stock.lookup(barcode);
      return withActor(actors[0], () =>
        stock.execute(
          command('inventory.purchase', {
            barcode,
            ...(known
              ? { barcodeVersion: known.barcodeVersion }
              : {
                  draft: {
                    name,
                    stockUnitId: unit,
                    packageUnitId: unit,
                    packageAmount: amount,
                    locationId: location,
                    ownerConfirmed: true,
                  },
                }),
            due: { date: null, kind: 'unknown' },
          }),
        ),
      );
    };
    await purchase('2900000000014', 'Haferflocken', '500');
    await purchase('2900000000021', 'Reis', '125.25');
    await purchase('2900000000038', 'Tomatensauce mild', '350');
    let product = await stock.lookup('2900000000038');
    if (product!.name !== 'Tomatensauce mild') {
      await withActor(actors[2], () =>
        new Catalog(database, new ImageStore(images)).execute(
          command('catalog.profile', {
            productId: product!.productId,
            version: product!.productVersion,
            overrides: { name: 'Tomatensauce mild' },
          }),
        ),
      );
      product = await stock.lookup('2900000000038');
    }
    await withActor(actors[2], () =>
      new Catalog(database, new ImageStore(images)).execute(
        command('catalog.profile', {
          productId: product!.productId,
          version: product!.productVersion,
          overrides: { name: 'Tomatensauce' },
        }),
      ),
    );
    await withActor(actors[2], () =>
      new ShoppingEngine(database).execute(
        command('shopping.text', { text: 'Vollmilch' }),
      ),
    );
    await withActor(actors[1], () =>
      stock.execute(
        command('inventory.consume', {
          target: {
            kind: 'barcode',
            barcode: '2900000000021',
            barcodeVersion: '1',
          },
        }),
      ),
    );
    await withActor(actors[0], () =>
      stock.execute(
        command('inventory.purchase', {
          barcode: '2900000000014',
          barcodeVersion: '1',
          due: { date: null, kind: 'unknown' },
        }),
      ),
    );
    await c.query('DELETE FROM gf.login_rate_limits');
  } finally {
    await c.end();
  }
}
