import { Activity } from '#lib/server/activity.js';
import { Users, AccountError } from '#lib/server/users.js';
import { json, error, type RequestHandler } from '@sveltejs/kit';
import {
  standalone,
  stockView,
  referenceStatus,
  restorePending,
} from '#lib/server/standalone.js';
import { InventoryError } from '#lib/server/inventory/contract.js';
import { OutcomeUnknown } from '#lib/server/inventory/commands.js';
import { backupDiagnostics } from '#lib/server/backup-diagnostics.js';
import { log } from '#lib/server/logging.js';
import { buildMetadata } from '#lib/server/build-metadata.js';
import { ImageFailure } from '#lib/server/catalog/images.js';
async function optionalLookup(code: string, productId?: string) {
  const s = standalone(),
    started = performance.now(),
    proposal = await s.catalog.stage(code, (off_result, status) =>
      log(
        off_result === 'found' || off_result === 'not_found' ? 'info' : 'warn',
        'catalog.optional',
        {
          off_result,
          status,
          stage: productId ? 'refresh' : 'lookup',
          product_id: productId,
          barcode: code,
          upstream: 'open_food_facts',
          duration_ms: performance.now() - started,
        },
      ),
    );
  if (proposal.warning) {
    await s.experience
      .notice(
        'off:lookup:' + code,
        'off',
        'warning',
        'OFF-Daten derzeit nicht verfügbar; manuelle Angaben bleiben möglich',
        productId ? { productId } : { barcode: code },
        true,
        'unavailable',
      )
      .catch(() => {});
  } else
    await s.experience
      .notice(
        'off:lookup:' + code,
        'off',
        'warning',
        'OFF-Daten wieder verfügbar',
        productId ? { productId } : { barcode: code },
        false,
        'unavailable',
      )
      .catch(() => {});
  return proposal;
}
async function body(request: Request) {
  const declared = request.headers.get('content-length');
  if (declared && (!/^\d+$/.test(declared) || BigInt(declared) > 32768n))
    error(413, 'Anfrage zu groß');
  const reader = request.body?.getReader();
  if (!reader) error(400, 'Leere Anfrage');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 32768) {
        error(413, 'Anfrage zu groß');
      }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (e) {
    if (e && typeof e === 'object' && 'status' in e) throw e;
    error(400, 'Ungültige Anfrage');
  } finally {
    reader.releaseLock();
  }
}
export const GET: RequestHandler = async ({ params, url }) => {
  try {
    const s = standalone();
    if (
      !restorePending() &&
      ['stock', 'shopping', 'types'].includes(params.action!)
    )
      await s.experience.ensurePlanningDay();
    switch (params.action) {
      case 'smtp':
        return json(await s.mail.admin());
      case 'mail-profile':
        return json(await s.mail.profile());
      case 'history':
        return json(await new Activity(s.database).list(url.searchParams));
      case 'account':
        return json(await new Users(s.database).profile());
      case 'sessions':
        return json(
          await new Users(s.database).sessions(
            url.searchParams.get('userId') ?? undefined,
          ),
        );
      case 'users':
        return json(await new Users(s.database).list());
      case 'units':
        return json(
          await s.database.read(
            'SELECT id::text,name FROM gf.quantity_units ORDER BY name,id',
          ),
        );
      case 'master':
        return json(await s.experience.master());
      case 'preferences':
        return json(await s.experience.preferences());
      case 'notifications':
        return json(await s.experience.notifications());
      case 'about':
        return json({
          ...buildMetadata,
          schemaVersion: (
            await s.database.read(
              'SELECT version FROM gf.schema_contract WHERE singleton',
            )
          )[0].version,
        });
      case 'diagnostics':
        return json({ backup: await backupDiagnostics() });
      case 'stock': {
        const ids = url.searchParams.get('ids')?.split(',');
        if (ids && ids.length > 100) error(400);
        return json(await stockView(ids));
      }
      case 'shopping':
        return json(await s.shopping.list());
      case 'types':
        return json(await s.shopping.types());
      case 'lookup': {
        const code = url.searchParams.get('barcode') ?? '';
        const known = await s.stock.lookup(code);
        return json(
          known ? { known } : { proposal: await optionalLookup(code) },
        );
      }
      default:
        error(404);
    }
  } catch (e) {
    if (e instanceof AccountError)
      return json({ message: e.message }, { status: e.status });
    if (e && typeof e === 'object' && 'status' in e) throw e;
    error(503, 'Daten derzeit nicht verfügbar. Bitte erneut prüfen.');
  }
};
export const POST: RequestHandler = async ({ request, params }) => {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json')
    error(415, 'JSON erforderlich');
  const input = await body(request);
  try {
    const s = standalone();
    switch (params.action) {
      case 'smtp':
        return json(await s.mail.saveConfig(input));
      case 'smtp-verify':
        return json(await s.mail.verify());
      case 'smtp-test':
        return json(await s.mail.test(input));
      case 'mail-control':
        return json(await s.mail.control(input));
      case 'mail-profile':
        return json(await s.mail.saveProfile(input));
      case 'mail-confirm':
        return json(await s.mail.confirmProfile(input));
      case 'account':
        return json(await new Users(s.database).execute(input));
      case 'users':
        return json(await new Users(s.database).execute(input, true));
      case 'command': {
        const started = performance.now();
        const result =
          /^(master\.|preferences\.|profile\.|notifications\.)/.test(
            String(input?.action),
          )
            ? await s.experience.execute(input)
            : input?.action === 'catalog.profile' &&
                input.payload?.bindBarcode !== undefined
              ? await s.stock.bindBarcode(input)
              : input?.action?.startsWith('inventory.')
                ? await s.stock.execute(input)
                : input?.action?.startsWith('catalog.') ||
                    input?.action === 'batch.date'
                  ? await s.catalog.execute(input, (off_result, status) =>
                      log(
                        off_result === 'found' ? 'info' : 'warn',
                        'catalog.optional',
                        {
                          stage: 'image',
                          product_id: input.payload.productId,
                          off_result,
                          status,
                          upstream: 'open_food_facts',
                          duration_ms: performance.now() - started,
                        },
                      ),
                    )
                  : await s.shopping.execute(input);
        if (input?.action === 'catalog.image')
          void s.experience
            .imageStatus(String(input.payload.productId), 'stored')
            .then(() =>
              s.experience.notice(
                'off:image:' + input.payload.productId,
                'off',
                'warning',
                'Produktbild wieder verfügbar',
                { productId: input.payload.productId },
                false,
                'download',
              ),
            )
            .catch(() => {});
        return json({ status: 'confirmed', receipt: result });
      }
      case 'receipt':
        return json(await referenceStatus(input));
      case 'cancel':
        return json(await referenceStatus(input, true));
      case 'refresh': {
        const rows = await s.database.read(
          'SELECT code FROM gf.barcodes WHERE product_id=$1 AND archived_at IS NULL ORDER BY id LIMIT 1',
          [String(input.productId ?? '')],
        );
        if (!rows.length) error(404);
        return json(
          await optionalLookup(rows[0].code, String(input.productId)),
        );
      }
      default:
        error(404);
    }
  } catch (e) {
    if (e instanceof AccountError)
      return json({ message: e.message }, { status: e.status });
    if (
      !(e instanceof OutcomeUnknown) &&
      (!(e instanceof InventoryError) || e.code === 'not_found') &&
      input?.action === 'catalog.image' &&
      typeof input.payload?.productId === 'string' &&
      /^[1-9][0-9]{0,18}$/.test(input.payload.productId)
    ) {
      const state =
        e instanceof InventoryError && e.code === 'not_found'
          ? 'missing'
          : 'failed';
      const failureClass =
        state === 'missing'
          ? 'missing'
          : e instanceof ImageFailure
            ? e.failureClass
            : 'storage';
      log('warn', 'catalog.optional', {
        product_id: input.payload.productId,
        stage: 'image',
        failure_class: failureClass,
      });
      await standalone()
        .experience.imageStatus(
          input.payload.productId,
          state,
          state === 'failed' ? failureClass : null,
        )
        .then(async () => {
          if (state === 'failed')
            await standalone().experience.notice(
              'off:image:' + input.payload.productId,
              'off',
              'warning',
              'Produktbild konnte nicht geladen werden',
              { productId: input.payload.productId },
              true,
              failureClass,
            );
        })
        .catch(() => {});
    }
    if (e instanceof OutcomeUnknown)
      return json(
        {
          status: 'unknown',
          message: 'Buchungsstatus noch offen. Vorgang wird abgeglichen.',
        },
        { status: 202 },
      );
    if (e instanceof InventoryError && e.code === 'stale_epoch')
      return json(
        {
          status: 'stale_epoch',
          message:
            'Wiederhergestellter Stand: alten Vorgang prüfen und ausdrücklich verwerfen; niemals erneut buchen.',
        },
        { status: 409 },
      );
    if (e instanceof InventoryError)
      return json(
        {
          status: 'rejected',
          message:
            e.code === 'conflict'
              ? 'Daten wurden geändert. Bitte aktualisieren und Eingaben prüfen.'
              : e.code === 'insufficient'
                ? 'Nicht genügend Bestand in Mini-Lädchen.'
                : e.code === 'invalid' &&
                    /^(Kategorie|Mindestbestand):/.test(e.message)
                  ? e.message
                  : 'Angaben oder Umrechnung sind nicht gültig.',
        },
        { status: 409 },
      );
    if (e && typeof e === 'object' && 'status' in e) throw e;
    return json(
      {
        status: 'rejected',
        message:
          'Vorgang konnte nicht abgeschlossen werden. Bitte Daten prüfen.',
      },
      { status: 503 },
    );
  }
};
