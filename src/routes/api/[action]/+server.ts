import { batchPreview, batchConsume } from '#lib/server/batch.js';
import { planFor } from '#lib/server/conversion.js';
import { checkpoint } from '#lib/server/journal.js';
import { nonnegative } from '#lib/v03.js';
import { error, json, type RequestHandler } from '@sveltejs/kit';
import {
  mutate,
  shopping,
  shoppingAction,
  typeAction,
  publicShopping,
} from '#lib/server/shopping.js';
import { serialize, PendingMutation } from '#lib/server/journal.js';
import {
  purchase,
  confirmedConsume,
  packageMetadata,
  createPackagedProduct,
} from '#lib/server/purchase.js';
import { operations } from '#lib/server/operations.js';
import {
  barcode,
  entries,
  inventory,
  PartialCreationError,
} from '#lib/server/workflows.js';
import { GrocyError } from '#lib/server/grocy.js';
export const GET: RequestHandler = async ({ params, url, locals }) => {
  try {
    if (params.action === 'batch')
      return json(await batchPreview(url.searchParams.get('id') || ''));
    if (params.action === 'conversion')
      return json(
        await serialize(async () =>
          planFor(
            await shopping(),
            url.searchParams.get('id') || '',
            url.searchParams.get('unit') || '',
            { barcode: url.searchParams.get('barcode') || '' },
            true,
          ),
        ),
      );
    if (params.action === 'stock') return json(await inventory());
    if (params.action === 'operation')
      return json({ operation: operations.issue(locals.sessionId) });
    if (params.action === 'entries')
      return json(await entries(url.searchParams.get('id') ?? ''));
    if (params.action === 'shopping')
      return json(
        await serialize(async () => publicShopping(await shopping())),
      );
    if (params.action === 'lookup')
      return json(
        await packageMetadata(barcode(url.searchParams.get('barcode'))),
      );
  } catch (e) {
    return failure(e);
  }
  error(404);
};
export const POST: RequestHandler = async ({ params, request, locals }) => {
  if (
    !params.action ||
    ![
      'add',
      'consume',
      'create',
      'shopping',
      'types',
      'batch-consume',
      'stock-demand',
    ].includes(params.action)
  )
    error(404);
  if (!request.headers.get('content-type')?.startsWith('application/json'))
    error(415);
  try {
    const text = await request.text();
    if (text.length > 8192) error(413);
    const input = JSON.parse(text);
    if (!input || typeof input !== 'object' || Array.isArray(input)) error(400);
    operations.claim(input.operation, locals.sessionId);
    const action = params.action;
    return json(
      await mutate(
        input.operation,
        action,
        async () => {
          if (action === 'batch-consume') return batchConsume(input);
          if (action === 'stock-demand') {
            const s = await shopping();
            const child = s.products.find(
              (p) => String(p.id) === String(input.productId),
            );
            if (
              !child ||
              String(child.parent_product_id || '') !==
                String(input.previous || '')
            )
              throw Error('Produktzuordnung wurde ge?ndert. Bitte neu ?ffnen.');
            if (
              input.amount !== '' &&
              input.amount != null &&
              nonnegative(input.amount) === 0
            )
              throw Error(
                'Zus?tzliche Menge leer lassen oder positiv eingeben.',
              );
            await checkpoint({
              purpose: 'stock-shopping-request',
              productId: child.id,
              requestedParent: input.parentId,
              requestedName: input.name,
              requestedUnit: input.unit,
              manualAmount: input.amount,
            });
            let parentId = String(
              child.parent_product_id || input.parentId || '',
            );
            if (
              child.parent_product_id &&
              String(input.parentId) !== String(child.parent_product_id)
            )
              throw Error('Produkttyp wurde geaendert. Bitte neu oeffnen.');
            if (!child.parent_product_id) {
              if (parentId === '__new') {
                const created = await typeAction(
                  { ...input, action: 'createAssign', productId: child.id },
                  s,
                );
                parentId = created.id!;
              } else {
                if (!parentId) throw Error('Bitte einen Produkttyp w?hlen.');
                await typeAction(
                  { ...input, action: 'assign', id: child.id, parentId },
                  s,
                );
              }
            }
            await shoppingAction({
              action: 'manual',
              parentId,
              amount: input.amount,
            });
            return { message: 'Zur Einkaufsliste hinzugef?gt.' };
          }
          if (action === 'consume')
            return confirmedConsume(barcode(input.barcode));
          if (action === 'add') return purchase(input);
          if (action === 'create') return createPackagedProduct(input);
          if (action === 'types') return typeAction(input);
          const checked = await shoppingAction(input);
          return { message: 'Einkaufsliste aktualisiert.', checked };
        },
        input,
      ),
    );
  } catch (e) {
    return failure(e);
  }
};
function failure(e: unknown) {
  if (e instanceof PendingMutation)
    return json(
      { message: e.message, uncertain: true, stockConfirmed: e.confirmedStock },
      { status: 409 },
    );
  if (e instanceof PartialCreationError)
    return json(
      {
        message: e.message,
        productId: e.productId,
        stage: e.stage,
        uncertain: true,
      },
      { status: 409 },
    );
  if (e instanceof GrocyError)
    return json(
      {
        message: e.ambiguous
          ? e.message
          : 'Grocy hat die Anfrage abgelehnt oder ist nicht erreichbar. Bestand prüfen.',
        uncertain: e.ambiguous,
      },
      { status: e.status === 400 ? 400 : 502 },
    );
  return json(
    { message: e instanceof Error ? e.message : 'Anfrage fehlgeschlagen.' },
    { status: 400 },
  );
}
