// Maintenance tool. No stock or shopping-demand mutation is replayed here.
import { writeFile } from 'node:fs/promises';
const args = process.argv.slice(2);
const runtime =
  process.env.NODE_ENV === 'production'
    ? '../ops/journal.ts'
    : '../src/lib/server/journal.ts';
/** @type {typeof import('../src/lib/server/journal')} */
const { journal, recordRepair, JOURNAL_PREFIX, unseal } = await import(runtime);
const base = process.env.GROCY_URL,
  key = process.env.GROCY_API_KEY,
  secret = process.env.GROCYFLOW_METADATA_SECRET,
  list = process.env.GROCYFLOW_SHOPPING_LIST_ID;
if (
  !base ||
  !key ||
  !secret ||
  secret.length < 32 ||
  !list ||
  !/^\d+$/.test(list)
)
  throw Error('Local backend configuration missing.');
const url = new URL(base);
if (
  !['http:', 'https:'].includes(url.protocol) ||
  url.username ||
  url.password ||
  url.search ||
  url.hash
)
  throw Error('Invalid backend URL.');
/** @type {import('../src/lib/server/journal').IO} */
const io = async (path, method = 'GET', body) => {
  const r = await fetch(base.replace(/\/$/, '') + '/api/' + path, {
    method,
    headers: { 'GROCY-API-KEY': key, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  if (!r.ok)
    throw Error(
      'Backend maintenance request failed (' +
        r.status +
        '). Quiesce again before continuing.',
    );
  return r.status === 204 ? undefined : r.json();
};
const rows = /** @type {import('../src/lib/server/journal').NativeRow[]} */ (
  await io('objects/shopping_list?query%5B%5D=shopping_list_id%3D' + list)
);
if (args.includes('--audit')) {
  const state = journal(rows, secret, list);
  console.log(
    JSON.stringify({ pending: state.pending, operations: state.groups.size }),
  );
} else if (args.includes('--export-plan')) {
  const output = args[args.indexOf('--export-plan') + 1];
  if (!output) throw Error('Output file required.');
  const state = journal(rows, secret, list);
  await writeFile(
    output,
    JSON.stringify(
      [...state.groups]
        .filter(([op]) => state.pending.includes(op))
        .map(([op, items]) => ({
          operation: op,
          events: items.map((item) => ({
            rowId: item.row.id,
            event: item.event,
          })),
        })),
      null,
      2,
    ),
    { flag: 'wx', mode: 0o600 },
  );
  console.log('Private maintenance plan exported.');
} else if (args.includes('--resolve')) {
  for (const flag of [
    '--acknowledge-server-stopped',
    '--acknowledge-backend-quiesced',
    '--acknowledge-data-repaired',
  ])
    if (!args.includes(flag))
      throw Error('All maintenance acknowledgements are required.');
  const op = args[args.indexOf('--resolve') + 1];
  if (!op) throw Error('Operation ID required.');
  await recordRepair(io, secret, list, op);
  console.log(
    'Operator-verified repair recorded. Restart only after a clean audit.',
  );
} else if (args.includes('--archive-completed')) {
  for (const flag of [
    '--acknowledge-server-stopped',
    '--acknowledge-backend-quiesced',
    '--acknowledge-backup',
  ])
    if (!args.includes(flag))
      throw Error(
        'Archive requires a stopped server, quiescent backend and backup.',
      );
  /** @type {Map<string,{row:import('../src/lib/server/journal').NativeRow;event:import('../src/lib/server/journal').Event}[]>} */ const groups =
    new Map();
  for (const row of rows) {
    if (String(row.shopping_list_id) !== list)
      throw Error('Unexpected shopping list.');
    if (!row.note?.startsWith(JOURNAL_PREFIX)) continue;
    const event = /** @type {import('../src/lib/server/journal').Event} */ (
      unseal(row.note.slice(JOURNAL_PREFIX.length), secret)
    );
    if (event.v !== 3 || Number(row.amount) !== 0 || row.product_id != null)
      throw Error('Invalid journal row.');
    const group = groups.get(event.op) || [];
    group.push({ row, event });
    groups.set(event.op, group);
  }
  for (const group of groups.values()) {
    group.sort((a, b) => a.event.seq - b.event.seq);
    if (
      !group.at(-1) ||
      !['complete', 'reconciled'].includes(
        group[group.length - 1].event.phase,
      ) ||
      new Set(group.map((i) => i.event.seq)).size !== group.length
    )
      throw Error(
        'Unresolved or conflicting operations remain. No archive started.',
      );
  }
  let removed = 0;
  for (const group of groups.values())
    for (const item of group) {
      await io('objects/shopping_list/' + item.row.id, 'DELETE');
      removed++;
    }
  console.log(JSON.stringify({ archivedEvents: removed }));
} else
  throw Error(
    'Use --audit, --export-plan FILE, --resolve OP, or --archive-completed.',
  );
