import { activityPlanningContext } from './activity-context.ts';
import { personalDefaults, validatePersonal } from '../personal-settings.ts';
import { currentActor } from './auth-context.ts';
import catalog from '../../../data/catalog-v1.json' with { type: 'json' };
import { Database } from './database/database.ts';
import { CommandExecutor, type Envelope } from './inventory/commands.ts';
import { InventoryError, object, id, uuid } from './inventory/contract.ts';
import { Quantity as Q } from '../standalone/quantity.ts';
import { aggregates, sync, reconcileCalendar } from './shopping/domain.ts';
import { householdDay } from '../household-day.ts';
const icons = new Set(['fallback', ...catalog.types.map((t) => t.icon)]);
const verifiedTags = new Set(catalog.types.flatMap((t) => t.offTags));
const text = (v: unknown, max = 200) => {
  if (
    typeof v !== 'string' ||
    !v.trim() ||
    v.length > max ||
    /[\p{Cc}\p{Cf}<>]/u.test(v)
  )
    throw new InventoryError('invalid');
  return v.trim();
};
const strings = (v: unknown) => {
  if (!Array.isArray(v) || v.length > 30) throw new InventoryError('invalid');
  return [...new Set(v.map((x) => text(x, 120)))];
};
export const normalizeName = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('de')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
export function localMatches(
  name: string,
  tags: string[],
  dimension: string,
  types: Array<{
    id: string;
    name: string;
    version: string;
    dimension: string;
    aliases: string[];
    off_tags: string[];
    excludes: string[];
  }>,
) {
  const words = ' ' + normalizeName(name) + ' ';
  const taxonomy: Record<string, { ancestors: string[] }> = catalog.offTaxonomy;
  const candidates = types.flatMap((t) => {
    if (
      t.dimension !== dimension ||
      dimension === 'count' ||
      t.excludes.some(
        (x) => tags.includes(x) || words.includes(normalizeName(x)),
      )
    )
      return [];
    const aliases = [t.name, ...t.aliases].map(normalizeName).filter(Boolean);
    const matches = aliases.filter((a) => words.includes(' ' + a + ' '));
    const exact = aliases.includes(normalizeName(name));
    const matched = t.off_tags.filter((x) => tags.includes(x));
    if (!matches.length && !matched.length) return [];
    const depth = matched.length
      ? Math.max(...matched.map((x) => taxonomy[x]?.ancestors.length ?? 0))
      : 0;
    return [
      {
        typeId: t.id,
        version: t.version,
        name: t.name,
        tags: matched,
        exact,
        score:
          (matched.length ? 100000 + depth * 100 : 0) +
          (exact ? 1000 : 0) +
          (matches.length ? Math.max(...matches.map((x) => x.length)) : 0),
        reason: matched.length
          ? 'Geprüfte OFF-Kategorie und passende Einheit; bitte bestätigen'
          : 'Passender lokaler Name oder Synonym und passende Einheit; bitte bestätigen',
      },
    ];
  });
  // A specific taxonomy child takes precedence over its broad ancestors. Shared
  // IDs and unrelated branches remain ambiguous, regardless of category depth.
  const specific = candidates.filter(
    (t) =>
      !t.tags.length ||
      !candidates.some(
        (other) =>
          other !== t &&
          other.tags.some((child) =>
            t.tags.every((parent) =>
              taxonomy[child]?.ancestors.includes(parent),
            ),
          ),
      ),
  );
  return specific
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'de'))
    .slice(0, 12)
    .map((t, _, all) => ({
      typeId: t.typeId,
      version: t.version,
      name: t.name,
      score: t.score,
      reason: t.reason,
      ambiguous: all.some(
        (other) =>
          other.typeId !== t.typeId &&
          (other.score === t.score ||
            (other.exact && (!t.exact || !other.tags.length)) ||
            (t.tags.length &&
              other.tags.length &&
              !t.tags.some((tag) =>
                other.tags.some(
                  (o) =>
                    taxonomy[tag]?.ancestors.includes(o) ||
                    taxonomy[o]?.ancestors.includes(tag),
                ),
              ) &&
              !(t.exact && !other.exact))),
      ),
    }));
}
export class Experience {
  private completedDay?: string;
  private dayCheck?: Promise<void>;
  async ensurePlanningDay() {
    const day = this.database.planningDay();
    if (this.completedDay === day) return;
    if (!this.dayCheck)
      this.dayCheck = this.check()
        .then(() => {
          this.completedDay = day;
        })
        .finally(() => {
          this.dayCheck = undefined;
        });
    await this.dayCheck;
    if (this.database.planningDay() !== day) await this.ensurePlanningDay();
  }
  readonly database: Database;
  readonly timezone: string;
  private readonly afterSnapshot?: () => Promise<void>;
  constructor(
    database: Database,
    timezone = database.timezone,
    options: { afterSnapshot?: () => Promise<void> } = {},
  ) {
    this.database = database;
    this.timezone = timezone;
    this.afterSnapshot = options.afterSnapshot;
  }
  async master() {
    return this.database.transaction(async (client) => {
      const categories = (
        await client.query(
          'SELECT id::text,display_name AS name,position,version::text FROM gf.categories WHERE app_group AND archived_at IS NULL ORDER BY position,id',
        )
      ).rows;
      const types = (
        await client.query(
          'SELECT t.id::text,t.name,t.version::text,t.unit_id::text,u.name AS unit,u.code,u.dimension,t.minimum::text,t.category_id::text,t.icon,t.aliases,t.off_tags,t.excludes,t.catalog_key,count(p.id)::text AS product_count FROM gf.product_types t JOIN gf.quantity_units u ON u.id=t.unit_id LEFT JOIN gf.products p ON p.type_id=t.id WHERE t.archived_at IS NULL GROUP BY t.id,u.id ORDER BY t.name,t.id',
        )
      ).rows;
      const rules = (
        await client.query(
          'SELECT id::text,type_id::text,category_id::text,conditions,confirmed,enabled,version::text FROM gf.type_suggestion_rules ORDER BY id',
        )
      ).rows;
      const conflicts = (
        await client.query(
          'SELECT key,conflict_ids::text[] AS ids FROM gf.catalog_seed_decisions WHERE type_id IS NULL ORDER BY key',
        )
      ).rows;
      return { categories, types, rules, conflicts };
    }, true);
  }
  async preferences() {
    if (this.database.schemaVersion < 7) return this.householdPreferences();
    const actor = currentActor();
    if (!actor) throw Error('Authentication required');
    const row = (
      await this.database.read(
        'SELECT version::text,value FROM gf.user_preferences WHERE user_id=$1',
        [actor.userId],
      )
    )[0];
    const defaults = personalDefaults(this.timezone);
    const legacy = await this.householdPreferences();
    const value = {
      ...legacy.value,
      ...defaults,
      ...row?.value,
      delivery: { ...defaults.delivery, ...row?.value?.delivery },
    };
    if (actor.role !== 'admin') {
      value.backupSuccess = false;
      value.backupFailure = false;
    }
    return { version: row?.version ?? '0', value };
  }
  async householdPreferences() {
    return (
      await this.database.read(
        'SELECT version::text,value FROM gf.household_preferences WHERE singleton',
      )
    )[0] as {
      version: string;
      value: {
        due: boolean;
        leadDays: number;
        off: boolean;
        minimum: boolean;
        backupSuccess: boolean;
        backupFailure: boolean;
        toasts: 'all' | 'relevant' | 'bell';
        shoppingView: 'tiles' | 'list';
      };
    };
  }
  async notifications() {
    if (this.database.schemaVersion >= 7) {
      const actor = currentActor();
      if (!actor) throw Error('Authentication required');
      const prefs = (await this.preferences()).value;
      return this.database.read(
        `SELECT n.id::text,n.kind,n.severity,n.title,n.target,n.created_at::text,r.seen_at::text,n.occurrences,coalesce(c.active,false) AND (n.kind<>'due' OR coalesce((b.remaining>0 AND c.fingerprint LIKE b.due_date::text||':'||b.date_kind||':%'),false)) AS active FROM gf.notifications n LEFT JOIN gf.notification_user_state r ON r.notification_id=n.id AND r.user_id=$1 LEFT JOIN gf.notification_conditions c ON c.key=n.key AND c.generation=n.generation LEFT JOIN gf.stock_batches b ON n.kind='due' AND b.id=CASE WHEN n.target->>'batchId' ~ '^[1-9][0-9]{0,18}$' AND (length(n.target->>'batchId')<19 OR (n.target->>'batchId') COLLATE "C"<='9223372036854775807') THEN (n.target->>'batchId')::bigint ELSE NULL END WHERE ($2::boolean OR n.kind NOT IN ('backupSuccess','backupFailure')) AND coalesce(($3::jsonb->>n.kind)::boolean,false) AND (n.kind<>'due' OR b.due_date <= $4::date+($3::jsonb->>'leadDays')::int) ORDER BY n.created_at DESC,n.id DESC LIMIT 500`,
        [
          actor.userId,
          actor.role === 'admin',
          JSON.stringify(prefs),
          this.database.planningDay(),
        ],
      );
    }
    return await this.database.read(
      `SELECT n.id::text,n.kind,n.severity,n.title,n.target,n.created_at::text,n.seen_at::text,n.occurrences,coalesce(c.active,false) AND (n.kind<>'due' OR coalesce((b.remaining>0 AND c.fingerprint LIKE b.due_date::text||':'||b.date_kind||':%'),false)) AS active FROM gf.notifications n LEFT JOIN gf.notification_conditions c ON c.key=n.key AND c.generation=n.generation LEFT JOIN gf.stock_batches b ON n.kind='due' AND b.id=CASE WHEN n.target->>'batchId' ~ '^[1-9][0-9]{0,18}$' AND (length(n.target->>'batchId')<19 OR (n.target->>'batchId') COLLATE "C"<='9223372036854775807') THEN (n.target->>'batchId')::bigint ELSE NULL END WHERE ($1::boolean OR n.kind NOT IN ('backupSuccess','backupFailure')) ORDER BY n.created_at DESC,n.id DESC LIMIT 500`,
      [
        this.database.schemaVersion < 6 ||
          !currentActor() ||
          currentActor()?.role === 'admin',
      ],
    );
  }
  async execute(raw: unknown) {
    object(raw, ['protocol', 'commandId', 'epoch', 'action', 'payload']);
    if (
      raw.protocol !== 1 ||
      ![
        'master.type',
        'master.category',
        'master.rule',
        'preferences.set',
        'profile.preferences',
        'notifications.read',
      ].includes(String(raw.action))
    )
      throw new InventoryError('invalid');
    const action = String(raw.action);
    const p = raw.payload as Record<string, unknown>;
    const allowed: Record<string, string[]> = {
      'master.type': [
        'id',
        'version',
        'name',
        'unitId',
        'minimum',
        'categoryId',
        'icon',
        'aliases',
        'offTags',
        'excludes',
        'archive',
      ],
      'master.category': ['id', 'version', 'name', 'position', 'archive'],
      'master.rule': ['id', 'version', 'enabled'],
      'preferences.set': ['version', 'value'],
      'profile.preferences': ['version', 'value'],
      'notifications.read': ['ids', 'all'],
    };
    object(p, allowed[action]);
    const payload: Record<string, unknown> = {};
    if (p.id !== undefined) {
      payload.id = id(p.id);
      payload.version = id(p.version);
    }
    if (action === 'master.type') {
      payload.name = text(p.name);
      payload.unitId = id(p.unitId);
      payload.categoryId = p.categoryId === null ? null : id(p.categoryId);
      if (typeof p.icon !== 'string' || !icons.has(p.icon))
        throw new InventoryError('invalid');
      payload.icon = p.icon;
      try {
        payload.minimum = Q.decimal(text(p.minimum, 80))
          .nonnegative()
          .toDecimal();
      } catch {
        throw new InventoryError(
          'invalid',
          'Mindestbestand: Bitte eine Menge ab 0 eingeben.',
        );
      }
      for (const [key, value] of [
        ['aliases', p.aliases],
        ['offTags', p.offTags],
        ['excludes', p.excludes],
      ] as const)
        if (value !== undefined) {
          const a = strings(value);
          if (key === 'offTags' && a.some((v) => !verifiedTags.has(v)))
            throw new InventoryError('invalid');
          payload[key] = a;
        }
    }
    if (action === 'master.category') {
      payload.name = text(p.name);
      if (
        !Number.isInteger(p.position) ||
        Number(p.position) < 0 ||
        Number(p.position) > 10000
      )
        throw new InventoryError('invalid');
      payload.position = p.position;
    }
    if (p.archive !== undefined) {
      if (typeof p.archive !== 'boolean') throw new InventoryError('invalid');
      payload.archive = p.archive;
    }
    if (action === 'master.rule') {
      if (!payload.id || typeof p.enabled !== 'boolean')
        throw new InventoryError('invalid');
      payload.enabled = p.enabled;
    }
    if (action === 'preferences.set' || action === 'profile.preferences') {
      payload.version =
        action === 'profile.preferences' && p.version === '0'
          ? '0'
          : id(p.version);
      object(p.value, [
        ...(action === 'profile.preferences'
          ? [
              'theme',
              'sound',
              'vibration',
              'sort',
              'exhausted',
              'shoppingCompleted',
              'stockChanged',
              'delivery',
            ]
          : []),
        'due',
        'leadDays',
        'off',
        'minimum',
        'backupSuccess',
        'backupFailure',
        'toasts',
        'shoppingView',
      ]);
      const v = p.value;
      for (const k of [
        'due',
        'off',
        'minimum',
        'backupSuccess',
        'backupFailure',
      ])
        if (typeof v[k] !== 'boolean') throw new InventoryError('invalid');
      if (
        !Number.isInteger(v.leadDays) ||
        Number(v.leadDays) < 0 ||
        Number(v.leadDays) > 30 ||
        !['all', 'relevant', 'bell'].includes(String(v.toasts)) ||
        !['tiles', 'list'].includes(String(v.shoppingView))
      )
        throw new InventoryError('invalid');
      if (action === 'profile.preferences') {
        if (this.database.schemaVersion < 7)
          throw new InventoryError('invalid');
        if (
          currentActor()?.role !== 'admin' &&
          (v.backupSuccess || v.backupFailure)
        )
          throw new InventoryError('invalid');
        try {
          validatePersonal(v);
        } catch {
          throw new InventoryError('invalid');
        }
      }
      payload.value = v;
    }
    if (action === 'notifications.read') {
      if (p.all === true) payload.all = true;
      else {
        if (!Array.isArray(p.ids) || p.ids.length > 500)
          throw new InventoryError('invalid');
        payload.ids = [...new Set(p.ids.map(id))];
      }
    }
    const command: Envelope = {
      protocol: 1,
      commandId: uuid(raw.commandId),
      epoch: uuid(raw.epoch),
      action,
      payload,
    };
    return new CommandExecutor(this.database).execute(command, async (s) => {
      let result: unknown;
      if (action === 'profile.preferences') {
        const r =
          payload.version === '0'
            ? await s.query(
                'INSERT INTO gf.user_preferences(user_id,value) VALUES($1,$2::jsonb) ON CONFLICT DO NOTHING RETURNING version::text',
                [currentActor()!.userId, JSON.stringify(payload.value)],
              )
            : await s.query(
                'UPDATE gf.user_preferences SET value=$2::jsonb,version=version+1 WHERE user_id=$1 AND version=$3 RETURNING version::text',
                [
                  currentActor()!.userId,
                  JSON.stringify(payload.value),
                  payload.version,
                ],
              );
        if (!r.length) throw new InventoryError('conflict');
        result = r[0];
      } else if (action === 'preferences.set') {
        const r = await s.query(
          'UPDATE gf.household_preferences SET value=$1::jsonb,version=version+1 WHERE singleton AND version=$2 RETURNING version::text',
          [JSON.stringify(payload.value), payload.version],
        );
        if (!r.length) throw new InventoryError('conflict');
        result = r[0];
      } else if (action === 'notifications.read') {
        if (this.database.schemaVersion >= 7)
          await s.query(
            "INSERT INTO gf.notification_user_state(user_id,notification_id) SELECT $1,id FROM gf.notifications WHERE ($2::boolean OR id=ANY($3::bigint[])) AND ($4::boolean OR kind NOT IN ('backupSuccess','backupFailure')) ON CONFLICT DO NOTHING",
            [
              currentActor()!.userId,
              payload.all === true,
              payload.ids ?? [],
              currentActor()!.role === 'admin',
            ],
          );
        else
          await s.query(
            'UPDATE gf.notifications SET seen_at=coalesce(seen_at,now()) WHERE ($1::boolean OR id=ANY($2::bigint[]))',
            [payload.all === true, payload.ids ?? []],
          );
        result = { read: true };
      } else if (action === 'master.rule') {
        if (
          !(
            await s.query(
              'SELECT t.id FROM gf.product_types t JOIN gf.type_suggestion_rules r ON r.type_id=t.id WHERE r.id=$1 AND (NOT $2::boolean OR t.archived_at IS NULL) FOR UPDATE OF t',
              [payload.id, payload.enabled],
            )
          ).length
        )
          throw new InventoryError('conflict');
        const r = await s.query(
          'UPDATE gf.type_suggestion_rules SET enabled=$1,version=version+1 WHERE id=$2 AND version=$3 AND confirmed RETURNING id::text',
          [payload.enabled, payload.id, payload.version],
        );
        if (!r.length) throw new InventoryError('conflict');
        result = r[0];
      } else if (action === 'master.category') {
        if (payload.id) {
          await s.query('SELECT id FROM gf.categories WHERE id=$1 FOR UPDATE', [
            payload.id,
          ]);
          if (
            payload.archive &&
            (
              await s.query(
                'SELECT 1 FROM gf.product_types WHERE category_id=$1 AND archived_at IS NULL UNION ALL SELECT 1 FROM gf.type_suggestion_rules WHERE category_id=$1 LIMIT 1',
                [payload.id],
              )
            ).length
          )
            throw new InventoryError('conflict');
          const r = await s.query(
            'UPDATE gf.categories SET display_name=$1,position=$2,archived_at=CASE WHEN $3 THEN now() ELSE NULL END,version=version+1 WHERE id=$4 AND version=$5 AND app_group RETURNING id::text',
            [
              payload.name,
              payload.position,
              payload.archive === true,
              payload.id,
              payload.version,
            ],
          );
          if (!r.length) throw new InventoryError('conflict');
          result = r[0];
        } else
          result = (
            await s.query(
              "INSERT INTO gf.categories(provider,external_tag,labels,app_group,display_name,position) VALUES('local',$1,jsonb_build_object('de',$2::text),true,$2,$3) RETURNING id::text",
              [
                'grocyflow:custom:' + command.commandId,
                payload.name,
                payload.position,
              ],
            )
          )[0];
      } else {
        if (
          payload.categoryId &&
          !(
            await s.query(
              'SELECT id FROM gf.categories WHERE id=$1 AND app_group AND archived_at IS NULL FOR SHARE',
              [payload.categoryId],
            )
          ).length
        )
          throw new InventoryError('conflict');
        if (payload.id) {
          const old = (
            await s.query(
              'SELECT id::text,unit_id::text,version::text FROM gf.product_types WHERE id=$1 AND archived_at IS NULL FOR UPDATE',
              [payload.id],
            )
          )[0];
          if (!old || old.version !== payload.version)
            throw new InventoryError('conflict');
          const refs = await s.query(
            'SELECT 1 FROM gf.products WHERE type_id=$1 UNION ALL SELECT 1 FROM gf.shopping_entries WHERE type_id=$1 UNION ALL SELECT 1 FROM gf.type_suggestion_rules WHERE type_id=$1 AND enabled LIMIT 1',
            [payload.id],
          );
          if (
            refs.length &&
            (payload.archive || payload.unitId !== old.unit_id)
          )
            throw new InventoryError('conflict');
          await s.query(
            'UPDATE gf.product_types SET name=$1,unit_id=$2,minimum=$3,category_id=$4,icon=$5,aliases=coalesce($6::text[],aliases),off_tags=coalesce($7::text[],off_tags),excludes=coalesce($8::text[],excludes),archived_at=CASE WHEN $9 THEN now() ELSE NULL END,version=version+1 WHERE id=$10',
            [
              payload.name,
              payload.unitId,
              payload.minimum,
              payload.categoryId,
              payload.icon,
              payload.aliases ?? null,
              payload.offTags ?? null,
              payload.excludes ?? null,
              payload.archive === true,
              payload.id,
            ],
          );
          result = { id: payload.id };
        } else
          result = (
            await s.query(
              'INSERT INTO gf.product_types(name,unit_id,minimum,category_id,icon,aliases,off_tags,excludes) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id::text',
              [
                payload.name,
                payload.unitId,
                payload.minimum,
                payload.categoryId,
                payload.icon,
                payload.aliases ?? [],
                payload.offTags ?? [],
                payload.excludes ?? [],
              ],
            )
          )[0];
        if (!payload.archive) await sync(s, (result as { id: string }).id);
      }
      return { ...command, result };
    });
  }
  async notice(
    key: string,
    kind: string,
    severity: string,
    title: string,
    target: Record<string, string>,
    active: boolean,
    fingerprint: string,
  ) {
    await this.database.transaction(async (client) => {
      await client.query(
        'SELECT gf.record_notice($1,$2,$3,$4,$5::jsonb,$6,$7)',
        [
          key,
          kind,
          severity,
          title,
          JSON.stringify(target),
          active,
          fingerprint,
        ],
      );
    });
  }
  async imageStatus(
    productId: string,
    state: 'unknown' | 'missing' | 'stored' | 'failed',
    errorClass: string | null = null,
  ) {
    await this.database.transaction(async (client) => {
      await client.query(
        'INSERT INTO gf.product_image_status(product_id,state,error_class) VALUES($1,$2,$3) ON CONFLICT(product_id) DO UPDATE SET state=excluded.state,error_class=excluded.error_class,updated_at=now()',
        [productId, state, errorClass],
      );
    });
  }
  async check(now?: number) {
    const settings = await this.householdPreferences();
    return this.database.transaction(async (client) => {
      if (this.database.schemaVersion >= 8)
        await activityPlanningContext(client);
      await client.query('SELECT pg_advisory_xact_lock(470050,1)');
      // Use the stock engine's type-row lock order. Otherwise a periodic check
      // could overwrite a purchase's cleared shortage with an older aggregate.
      // Zero-minimum catalog templates need neither locks nor aggregate work.
      const minimumTypes = (
        await client.query(
          'SELECT id::text FROM gf.product_types WHERE archived_at IS NULL AND minimum>0 ORDER BY id FOR UPDATE',
        )
      ).rows.map((t) => t.id);
      const today =
        now === undefined
          ? this.database.planningDay()
          : householdDay(now, this.timezone);
      const batches = (
        await client.query(
          "SELECT b.id::text,b.product_id::text,b.due_date::text,b.date_kind,p.name FROM gf.stock_batches b JOIN gf.products p ON p.id=b.product_id WHERE b.remaining>0 AND b.due_date IS NOT NULL AND b.due_date<>'2999-12-31' AND b.date_kind IN ('best_before','use_by')",
        )
      ).rows;
      const events: Array<{
        key: string;
        kind: string;
        severity: string;
        title: string;
        target: Record<string, string>;
        active: boolean;
        fp: string;
      }> = batches.map((b) => {
        const days =
          (Date.parse(b.due_date + 'T00:00:00Z') -
            Date.parse(today + 'T00:00:00Z')) /
          86400000;
        const reached = days <= 0;
        const state =
          days <=
          (this.database.schemaVersion >= 7 ? 30 : settings.value.leadDays);
        const dateName = b.date_kind === 'use_by' ? 'Verbrauchsdatum' : 'MHD';
        return {
          key: 'due:' + b.id,
          kind: 'due',
          severity: reached ? 'warning' : 'info',
          title:
            `${b.name}: ${dateName} ${reached ? 'erreicht oder überschritten' : 'naht'} (${b.due_date})`.slice(
              0,
              200,
            ),
          target: { productId: b.product_id, batchId: b.id },
          active: state,
          fp:
            b.due_date +
            ':' +
            b.date_kind +
            ':' +
            (reached ? 'reached' : 'soon'),
        };
      });
      const states = minimumTypes.length
        ? await aggregates(
            {
              client,
              schemaVersion: 5,
              planningDay: today,
              query: async (sql, values = []) =>
                (await client.query(sql, values)).rows,
            },
            minimumTypes,
          )
        : [];
      // Test-only interleaving hook, never supplied by API/environment input.
      await this.afterSnapshot?.();
      await reconcileCalendar(
        {
          client,
          schemaVersion: 5,
          planningDay: today,
          query: async (sql, values = []) =>
            (await client.query(sql, values)).rows,
        },
        states,
      );
      if (this.database.schemaVersion < 7 && !settings.value.minimum)
        await client.query(
          "UPDATE gf.notification_conditions SET active=false,updated_at=now() WHERE key LIKE 'minimum:%' AND active",
        );
      for (const t of states)
        events.push({
          key: 'minimum:' + t.id,
          kind: 'minimum',
          severity: 'warning',
          title: `${t.name}: Mindestbestand unterschritten`.slice(0, 200),
          target: { typeId: t.id, view: 'shopping' },
          active:
            t.automatic !== null && Q.fromJSON(t.automatic).numerator > 0n,
          fp: JSON.stringify(t.minimum) + ':' + t.unit.id,
        });
      await client.query(
        "UPDATE gf.notification_conditions SET active=false,updated_at=now() WHERE key LIKE 'due:%' AND active AND NOT(key=ANY($1::text[]))",
        [events.filter((e) => e.active).map((e) => e.key)],
      );
      if (events.length)
        await client.query(
          'SELECT gf.record_notice(x.key,x.kind,x.severity,x.title,x.target,x.active,x.fp) FROM jsonb_to_recordset($1::jsonb) AS x(key text,kind text,severity text,title text,target jsonb,active boolean,fp text)',
          [JSON.stringify(events)],
        );
      await client.query(
        "DELETE FROM gf.notifications WHERE created_at<now()-interval '90 days' OR id IN (SELECT id FROM gf.notifications ORDER BY created_at DESC,id DESC OFFSET 500)",
      );
      await client.query(
        "DELETE FROM gf.notification_conditions WHERE NOT active AND updated_at<now()-interval '90 days'",
      );
    });
  }
}
