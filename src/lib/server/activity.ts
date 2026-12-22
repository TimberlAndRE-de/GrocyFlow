import type { PoolClient } from 'pg';
import { Database } from './database/database.ts';
import { lockActor, currentActor } from './auth-context.ts';
import { AccountError } from './users.ts';
import { activityActions } from '../activity-types.ts';
import type { ActivityPage, ActivityChange } from '../activity-types.ts';
type Cursor = {
  snapshot: string;
  time: string;
  source: string;
  id: string;
  filter: string;
  generation: string;
};
const idPattern = /^[1-9][0-9]{0,18}$/;
// Only semantic projections leave the server. Internal IDs and raw snapshot JSON
// remain references, not presentation payloads.
function visible(
  value: Record<string, unknown> | null,
): Record<string, unknown> | null {
  if (!value) return null;
  return Object.fromEntries(
    Object.entries(value)
      .filter(
        ([k]) =>
          !k.endsWith('_id') && !['event', 'quantity_snapshot'].includes(k),
      )
      .map(([k, v]) => [k, compact(v)]),
  );
}
function compact(v: unknown, depth = 0): unknown {
  if (typeof v === 'string')
    return v.length > 512 ? v.slice(0, 512) + ' … (gekürzt)' : v;
  if (Array.isArray(v))
    return [
      ...v.slice(0, 10).map((x) => compact(x, depth + 1)),
      ...(v.length > 10 ? [`… ${v.length - 10} weitere Einträge`] : []),
    ];
  if (v && typeof v === 'object')
    return depth >= 4
      ? 'Strukturierte Angabe (gekürzt)'
      : Object.fromEntries(
          Object.entries(v)
            .slice(0, 20)
            .filter(([k]) => !k.endsWith('_id'))
            .map(([k, x]) => [k, compact(x, depth + 1)]),
        );
  return v;
}
export class Activity {
  readonly database: Database;
  constructor(database: Database) {
    this.database = database;
  }
  async list(
    params: URLSearchParams,
  ): Promise<ActivityPage | { changes: ActivityChange[] }> {
    if (this.database.schemaVersion < 8)
      throw new AccountError(503, 'Historie noch nicht verfügbar.');
    const allowed = [
      'scope',
      'actor',
      'action',
      'product',
      'q',
      'from',
      'until',
      'cursor',
      'limit',
      'detail',
      'source',
      'after',
    ];
    if ([...params.keys()].some((k) => !allowed.includes(k)))
      throw new AccountError(400, 'Ungültiger Filter.');
    const scope = params.get('scope') ?? 'business';
    if (!['business', 'admin'].includes(scope))
      throw new AccountError(400, 'Ungültiger Bereich.');
    if (scope === 'admin' && currentActor()?.role !== 'admin')
      throw new AccountError(403, 'Administrator erforderlich.');
    const limit = Number(params.get('limit') ?? 25);
    if (!Number.isInteger(limit) || limit < 1 || limit > 50)
      throw new AccountError(400, 'Ungültige Seitengröße.');
    const actor = params.get('actor') ?? '',
      action = params.get('action') ?? '',
      product = params.get('product') ?? '',
      q = (params.get('q') ?? '').trim().toLowerCase();
    if (
      (actor &&
        actor !== 'legacy' &&
        actor !== 'system' &&
        !/^[a-f0-9-]{36}$/.test(actor)) ||
      (action && !Object.hasOwn(activityActions, action)) ||
      (product && !idPattern.test(product)) ||
      q.length > 100 ||
      /[\\%_]/.test(q)
    )
      throw new AccountError(400, 'Ungültiger Filter.');
    const from = params.get('from') ?? '',
      until = params.get('until') ?? '';
    for (const d of [from, until])
      if (
        d &&
        (!/^\d{4}-\d{2}-\d{2}$/.test(d) ||
          isNaN(Date.parse(d)) ||
          new Date(d).toISOString().slice(0, 10) !== d)
      )
        throw new AccountError(400, 'Ungültiges Datum.');
    if (from && until && from > until)
      throw new AccountError(400, 'Zeitraum prüfen.');
    const filter = JSON.stringify([
      scope,
      actor,
      action,
      product,
      q,
      from,
      until,
    ]);
    let cursor: Cursor | undefined;
    if (params.get('cursor')) {
      try {
        const raw = params.get('cursor')!;
        if (raw.length > 8192) throw Error();
        cursor = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
        if (
          !cursor ||
          cursor.filter !== filter ||
          !/^\d+:\d+:[\d,]*$/.test(cursor.snapshot) ||
          cursor.snapshot.length > 4096 ||
          !idPattern.test(cursor.id) ||
          !['event', 'legacy'].includes(cursor.source) ||
          typeof cursor.time !== 'string' ||
          cursor.time.length > 60 ||
          isNaN(Date.parse(cursor.time))
        )
          throw Error();
      } catch {
        throw new AccountError(
          400,
          'Ungültiger Verlaufscursor. Bitte Filter neu laden.',
        );
      }
    }
    return this.database
      .transaction(async (c) => {
        try {
          await lockActor(
            c,
            scope === 'admin' ? 'diagnostics' : 'history.read',
          );
        } catch {
          throw new AccountError(
            403,
            'Sitzung oder Berechtigung nicht mehr g\u00fcltig.',
          );
        }
        const generation = (
          await c.query(
            'SELECT generation::text FROM gf.auth_state WHERE singleton',
          )
        ).rows[0].generation;
        if (cursor && cursor.generation !== generation)
          throw new AccountError(
            400,
            'Verlauf wurde wiederhergestellt. Bitte neu laden.',
          );
        if (params.has('detail')) {
          const detail = params.get('detail')!,
            source = params.get('source') ?? 'event',
            after = params.get('after') ?? '0';
          if (
            !idPattern.test(detail) ||
            !['event', 'legacy'].includes(source) ||
            (after !== '0' && !idPattern.test(after))
          )
            throw new AccountError(400, 'Ungültiger Eintrag.');
          if (
            !(
              await c.query(
                'SELECT 1 FROM gf.activity_feed WHERE id=$1 AND source=$2 AND scope=$3',
                [detail, source, scope],
              )
            ).rowCount
          )
            throw new AccountError(404, 'Eintrag nicht vorhanden.');
          return {
            changes: await this.changes(c, source, detail, limit, after),
          };
        }
        const snapshot =
          cursor?.snapshot ??
          (await c.query('SELECT pg_current_snapshot()::text AS value')).rows[0]
            .value;
        // Snapshot visibility excludes transactions still in flight on the first page.
        // It also prevents late commits from creating gaps or duplicates mid-pagination.
        const values: unknown[] = [
          scope,
          snapshot,
          actor && !['legacy', 'system'].includes(actor) ? actor : null,
          action,
          product || null,
          q,
          from || null,
          until || null,
          this.database.timezone,
          cursor?.time ?? null,
          cursor?.source ?? 'event',
          cursor?.id ?? '0',
          limit + 1,
          generation,
          actor === 'legacy' ? 'legacy' : actor === 'system' ? 'system' : '',
        ];
        const rows = (
          await c.query(
            `SELECT f.id::text,f.source,f.action,f.actor_name AS "actorName",f.actor_user_id::text AS "actorId",f.actor_kind AS "actorKind",to_char(f.occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "occurredAt" FROM gf.activity_feed f WHERE f.scope=$1 AND (f.writer_generation<>$14::uuid OR pg_visible_in_snapshot(f.writer_xid,$2::pg_snapshot)) AND ($3::uuid IS NULL AND $15='' OR $15='legacy' AND f.actor_kind='legacy' OR $15='system' AND f.actor_kind='system' OR f.actor_user_id=$3::uuid) AND ($4='' OR f.action=$4) AND ($7::date IS NULL OR f.occurred_at>=($7::date::timestamp AT TIME ZONE $9)) AND ($8::date IS NULL OR f.occurred_at<(($8::date+1)::timestamp AT TIME ZONE $9)) AND ($10::timestamptz IS NULL OR (f.occurred_at,f.source,f.id)<($10::timestamptz,$11,$12::bigint)) AND ($5::bigint IS NULL AND $6='' OR f.source='event' AND EXISTS(SELECT 1 FROM gf.activity_changes d WHERE d.group_id=f.id AND ($5::bigint IS NULL OR d.product_id=$5::bigint) AND ($6='' OR lower(d.object_name) LIKE $6||'%' ESCAPE '')) OR f.source='legacy' AND EXISTS(SELECT 1 FROM gf.inventory_movements m JOIN gf.activity_legacy_labels p ON p.product_id=m.product_id WHERE m.operation_id=f.id AND ($5::bigint IS NULL OR m.product_id=$5::bigint) AND ($6='' OR lower(p.name) LIKE $6||'%' ESCAPE ''))) ORDER BY f.occurred_at DESC,f.source DESC,f.id DESC LIMIT $13`,
            values,
          )
        ).rows;
        const more = rows.length > limit,
          items = rows.slice(0, limit);
        // A single batched detail query, independent of page size (no N+1).
        const groups = items
            .filter((r) => r.source === 'event')
            .map((r) => r.id),
          legacy = items.filter((r) => r.source === 'legacy').map((r) => r.id);
        const details = (
          await c.query(
            `SELECT * FROM (SELECT group_id::text,id::text,object_type AS "objectType",object_name AS "objectName",before_value AS before,after_value AS after,count(*) OVER(PARTITION BY group_id)::int AS count,row_number() OVER(PARTITION BY group_id ORDER BY CASE object_type WHEN 'inventory_movements' THEN 0 WHEN 'stock_batches' THEN 1 WHEN 'products' THEN 2 ELSE 3 END,id) AS position FROM gf.activity_changes WHERE group_id=ANY($1::bigint[])) ranked WHERE position<=3`,
            [groups],
          )
        ).rows;
        const old = (
          await c.query(
            `SELECT * FROM (SELECT m.operation_id::text AS group_id,m.id::text,'inventory_movements' AS "objectType",p.name||' (Bezeichnung bei Historienübernahme)' AS "objectName",NULL::jsonb AS before,jsonb_build_object('delta',m.delta::text,'unit',u.name,'location',l.name) AS after,count(*) OVER(PARTITION BY m.operation_id)::int AS count,row_number() OVER(PARTITION BY m.operation_id ORDER BY m.id) AS position FROM gf.inventory_movements m JOIN gf.activity_legacy_labels p ON p.product_id=m.product_id JOIN gf.quantity_units u ON u.id=m.unit_id JOIN gf.locations l ON l.id=m.location_id WHERE m.operation_id=ANY($1::bigint[])) ranked WHERE position<=3`,
            [legacy],
          )
        ).rows;
        for (const row of items) {
          const changes = (row.source === 'event' ? details : old).filter(
            (d) => d.group_id === row.id,
          );
          row.changeCount = changes[0]?.count ?? 0;
          row.changes = changes
            .filter((d) => BigInt(d.position) <= 3n)
            .map((d) => ({
              id: d.id,
              objectType: d.objectType,
              objectName: d.objectName,
              before: visible(d.before),
              after: visible(d.after),
            }));
        }
        const actors = (
          await c.query(
            `SELECT u.id::text,u.display_name AS name FROM gf.users u WHERE EXISTS(SELECT 1 FROM gf.activity_groups g WHERE g.scope=$1 AND g.actor_user_id=u.id) OR $1='business' AND EXISTS(SELECT 1 FROM gf.inventory_operations o WHERE o.actor_user_id=u.id) ORDER BY u.display_name,u.id LIMIT 200`,
            [scope],
          )
        ).rows;
        const last = items.at(-1);
        return {
          items,
          actors,
          cursor:
            more && last
              ? Buffer.from(
                  JSON.stringify({
                    snapshot,
                    generation,
                    time: last.occurredAt,
                    source: last.source,
                    id: last.id,
                    filter,
                  }),
                ).toString('base64url')
              : null,
        };
      })
      .catch((e: unknown) => {
        if ((e as { code?: string }).code === '22P02')
          throw new AccountError(400, 'Ung\u00fcltiger Filter oder Cursor.');
        throw e;
      });
  }
  private async changes(
    c: PoolClient,
    source: string,
    id: string,
    limit: number,
    after: string,
  ) {
    const rows =
      source === 'event'
        ? (
            await c.query(
              `SELECT id::text,object_type AS "objectType",object_name AS "objectName",before_value AS before,after_value AS after FROM gf.activity_changes WHERE group_id=$1 AND id>$2 ORDER BY id LIMIT $3`,
              [id, after, limit],
            )
          ).rows
        : (
            await c.query(
              `SELECT m.id::text,'inventory_movements' AS "objectType",p.name||' (Bezeichnung bei Historienübernahme)' AS "objectName",NULL::jsonb AS before,jsonb_build_object('delta',m.delta::text,'unit',u.name,'location',l.name) AS after FROM gf.inventory_movements m JOIN gf.activity_legacy_labels p ON p.product_id=m.product_id JOIN gf.quantity_units u ON u.id=m.unit_id JOIN gf.locations l ON l.id=m.location_id WHERE m.operation_id=$1 AND m.id>$2 ORDER BY m.id LIMIT $3`,
              [id, after, limit],
            )
          ).rows;
    return rows.map((d) => ({
      ...d,
      before: visible(d.before),
      after: visible(d.after),
    }));
  }
}
