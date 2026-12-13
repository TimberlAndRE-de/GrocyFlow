import { json, error, type RequestHandler } from '@sveltejs/kit';
import {
  standalone,
  stockView,
  referenceStatus,
} from '#lib/server/standalone.js';
import { InventoryError } from '#lib/server/inventory/contract.js';
import { OutcomeUnknown } from '#lib/server/inventory/commands.js';
import { backupDiagnostics } from '#lib/server/backup-diagnostics.js';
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
    switch (params.action) {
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
          known ? { known } : { proposal: await s.catalog.stage(code) },
        );
      }
      default:
        error(404);
    }
  } catch (e) {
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
      case 'command': {
        const result = input?.action?.startsWith('inventory.')
          ? await s.stock.execute(input)
          : input?.action?.startsWith('catalog.') ||
              input?.action === 'batch.date'
            ? await s.catalog.execute(input)
            : await s.shopping.execute(input);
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
        return json(await s.catalog.stage(rows[0].code));
      }
      default:
        error(404);
    }
  } catch (e) {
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
