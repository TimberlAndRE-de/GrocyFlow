import { currentActor } from '../auth-context.ts';
import { localMatches } from '../experience.ts';
import { sync } from '../shopping/domain.ts';
import { randomUUID, createHash } from 'node:crypto';
import { Database } from '../database/database.ts';
import {
  CommandExecutor,
  type Session,
  type Observer,
} from '../inventory/commands.ts';
import {
  InventoryError,
  id,
  uuid,
  object,
  barcode,
  requestHash,
  type Command,
  type Receipt,
} from '../inventory/contract.ts';
import { label } from '../shopping/contract.ts';
import { type OffReport, OffClient, type OffEvidence } from './off.ts';
import { suggestedCategories } from '../../catalog-categories.ts';
import { ImageStore, type StoredImage } from './images.ts';
type Prepared = {
  evidence: OffEvidence | null;
  code: string;
  expires: number;
  actor?: string;
};
export class Catalog {
  private database: Database;
  private off: OffClient;
  readonly images: ImageStore;
  private prepared = new Map<string, Prepared>();
  private observe?: Observer;
  constructor(
    database: Database,
    images: ImageStore,
    off = new OffClient(),
    observe?: Observer,
  ) {
    this.database = database;
    this.images = images;
    this.off = off;
    this.observe = observe;
  }
  async stage(code: string, report?: OffReport) {
    barcode(code);
    const start = performance.now();
    let evidence: OffEvidence | null = null,
      warning = '';
    try {
      evidence = await this.off.lookup(code, report);
    } catch {
      warning = 'OFF ist nicht verfügbar. Angaben bitte manuell ergänzen.';
    }
    for (const [key, p] of this.prepared)
      if (p.expires < Date.now()) this.prepared.delete(key);
    if (this.prepared.size >= 500) throw new InventoryError('limit');
    const token = randomUUID();
    this.prepared.set(token, {
      evidence,
      code,
      expires: Date.now() + 900000,
      actor: currentActor()?.userId,
    });
    const offMs = performance.now() - start;
    const units = await this.database.read(
      'SELECT id::text,code FROM gf.quantity_units',
    );
    const unitId = evidence?.package.unit
      ? units.find((u) => u.code === evidence.package.unit)?.id
      : null;
    const confirmed =
      evidence && unitId ? await this.suggestions(evidence, unitId) : [];
    const local =
      this.database.schemaVersion >= 5 && evidence && unitId
        ? await this.localSuggestions(evidence, unitId)
        : [];
    const suggestions = [
      ...confirmed,
      ...local.filter((l) => !confirmed.some((c) => c.typeId === l.typeId)),
    ];
    return {
      token,
      name:
        evidence?.profile.name.state === 'value'
          ? String(evidence.profile.name.value)
          : '',
      packageAmount: evidence?.package.amount ?? '',
      unitId: unitId ?? '',
      reason: evidence?.package.reason ?? 'Produktdaten fehlen.',
      categories: evidence?.profile.categories ?? [],
      categorySuggestions: suggestedCategories(
        evidence?.profile.categories ?? [],
      ),
      suggestions,
      selectedTypeId:
        confirmed.length === 1
          ? confirmed[0].typeId
          : local.length &&
              !local[0].ambiguous &&
              (local.length === 1 || local[0].score > local[1].score)
            ? local[0].typeId
            : null,
      automatic: !!(
        evidence?.profile.name.state === 'value' &&
        evidence.package.amount &&
        evidence.profile.categories.length &&
        confirmed.length === 1
      ),
      warning,
      source: evidence?.source ?? null,
      offMs,
    };
  }
  private get(token: string, code?: string) {
    const p = this.prepared.get(token);
    if (
      !p ||
      (this.database.schemaVersion >= 6 &&
        p.actor !== currentActor()?.userId) ||
      p.expires < Date.now() ||
      (code && p.code !== code)
    )
      throw new InventoryError('conflict');
    return p;
  }
  async enrich(s: Session, receipt: Receipt, command: Command) {
    if (
      command.action === 'inventory.consume' ||
      !command.payload.enrichmentToken
    )
      return;
    const p = this.get(
      command.payload.enrichmentToken,
      command.payload.barcode,
    );
    await this.store(
      s,
      receipt.productId,
      p.evidence,
      command.payload.draft?.ownerCategories,
      command.payload.draft?.name,
    );
  }
  private async store(
    s: Session,
    productId: string,
    evidence: OffEvidence | null,
    categories?: string[],
    ownerName?: string,
  ) {
    let snapshotId: string | null = null;
    if (evidence) {
      const rows = await s.query(
        "INSERT INTO gf.product_external_snapshots(product_id,provider,code,api_version,retrieved_at,response,sha256,source,license) VALUES($1,'off',$2,'3.6',$3,$4::jsonb,$5,$6,'ODbL-1.0 / DbCL-1.0') RETURNING id::text",
        [
          productId,
          evidence.code,
          evidence.retrievedAt,
          evidence.raw,
          createHash('sha256').update(evidence.raw).digest('hex'),
          evidence.source,
        ],
      );
      snapshotId = rows[0].id;
    }
    const profile = evidence
      ? {
          ...evidence.profile,
          imageSource: evidence.image,
          source: evidence.source,
        }
      : {};
    await s.query(
      'INSERT INTO gf.product_profile(product_id,metadata,provenance,overrides) VALUES($1,$2::jsonb,$3::jsonb,$4::jsonb) ON CONFLICT(product_id) DO UPDATE SET metadata=CASE WHEN $5 THEN excluded.metadata ELSE gf.product_profile.metadata END,provenance=CASE WHEN $5 THEN excluded.provenance ELSE gf.product_profile.provenance END,version=gf.product_profile.version+1',
      [
        productId,
        JSON.stringify(profile),
        JSON.stringify({ provider: 'off', snapshotId, api: '3.6' }),
        JSON.stringify(ownerName ? { name: ownerName } : {}),
        !!evidence,
      ],
    );
    const owned = (
      await s.query(
        'SELECT overrides FROM gf.product_profile WHERE product_id=$1',
        [productId],
      )
    )[0]?.overrides?.categories;
    const ownerCategories =
      categories ?? (Array.isArray(owned) ? owned : undefined);
    if (evidence)
      await s.query(
        "UPDATE gf.product_categories SET excluded=true WHERE product_id=$1 AND origin='off'",
        [productId],
      );
    await this.categoryLinks(
      s,
      productId,
      evidence?.profile.categories ?? [],
      'off',
      snapshotId,
      !!ownerCategories,
    );
    if (ownerCategories) {
      await s.query(
        "UPDATE gf.product_profile SET overrides=overrides||jsonb_build_object('categories',$2::jsonb) WHERE product_id=$1",
        [productId, JSON.stringify(ownerCategories)],
      );
      await s.query(
        'UPDATE gf.product_categories SET excluded=true WHERE product_id=$1',
        [productId],
      );
      await this.categoryLinks(s, productId, ownerCategories, 'manual');
    }
  }
  private async categoryLinks(
    s: Session,
    productId: string,
    tags: string[],
    origin: 'off' | 'manual',
    snapshotId: string | null = null,
    excluded = false,
  ) {
    if (!tags.length) return;
    await s.query(
      `WITH categories AS (
      INSERT INTO gf.categories(provider,external_tag,labels,taxonomy_revision)
      SELECT $1,tag,jsonb_build_object('default',replace(split_part(tag,':',2),'-',' ')),$2
      FROM (SELECT DISTINCT unnest($3::text[]) AS tag) x ORDER BY tag
      ON CONFLICT(provider,external_tag) DO UPDATE SET labels=excluded.labels,taxonomy_revision=excluded.taxonomy_revision RETURNING id
    ) INSERT INTO gf.product_categories(product_id,category_id,origin,snapshot_id,excluded)
      SELECT $4,id,$5,$6,$7 FROM categories
      ON CONFLICT(product_id,category_id,origin) DO UPDATE SET snapshot_id=excluded.snapshot_id,excluded=excluded.excluded`,
      [
        origin === 'off' ? 'off' : 'local',
        origin === 'off' ? 'api-3.6-tags' : null,
        tags,
        productId,
        origin,
        snapshotId,
        excluded,
      ],
    );
  }
  private async localSuggestions(evidence: OffEvidence, unitId: string) {
    const rows = await this.database.read(
      'SELECT t.id::text,t.name,t.version::text,t.aliases,t.off_tags,t.excludes,u.dimension FROM gf.product_types t JOIN gf.quantity_units u ON u.id=t.unit_id WHERE t.archived_at IS NULL',
    );
    const dimension = (
      await this.database.read(
        'SELECT dimension FROM gf.quantity_units WHERE id=$1',
        [unitId],
      )
    )[0]?.dimension;
    return localMatches(
      String(evidence.profile.name.value ?? ''),
      evidence.profile.categories,
      dimension,
      rows as Parameters<typeof localMatches>[3],
    );
  }
  async suggestions(evidence: OffEvidence, unitId: string) {
    const rows = await this.database.read(
      'SELECT r.id::text,r.conditions,t.id::text AS type_id,t.name,t.version::text,t.unit_id::text,u.dimension FROM gf.type_suggestion_rules r JOIN gf.product_types t ON t.id=r.type_id JOIN gf.quantity_units u ON u.id=t.unit_id LEFT JOIN gf.categories c ON c.id=r.category_id WHERE r.confirmed AND r.enabled AND t.archived_at IS NULL AND (r.category_id IS NULL OR c.external_tag=ANY($1::text[]))',
      [evidence.profile.categories],
    );
    const unit = (
      await this.database.read(
        'SELECT dimension FROM gf.quantity_units WHERE id=$1',
        [unitId],
      )
    )[0];
    const name = [evidence.profile.name.value, evidence.profile.generic.value]
      .filter((v) => typeof v === 'string')
      .join(' ')
      .toLocaleLowerCase('de');
    return rows
      .filter(
        (r) =>
          r.dimension === unit?.dimension &&
          r.dimension !== 'count' &&
          typeof r.conditions.term === 'string' &&
          name.split(/[^\p{L}\p{N}]+/u).includes(r.conditions.term) &&
          Array.isArray(r.conditions.exclude) &&
          !r.conditions.exclude.some((x: string) => name.includes(x)),
      )
      .map((r) => ({
        typeId: r.type_id,
        version: r.version,
        name: r.name,
        reason: `Bestätigte Regel: ${r.conditions.term}; passende Mengendimension`,
      }))
      .filter((r, i, a) => a.findIndex((v) => v.typeId === r.typeId) === i);
  }
  async execute(raw: unknown, imageReport?: OffReport) {
    object(raw, ['protocol', 'commandId', 'epoch', 'action', 'payload']);
    if (
      raw.protocol !== 1 ||
      ![
        'catalog.profile',
        'catalog.rule',
        'catalog.image',
        'batch.date',
      ].includes(String(raw.action))
    )
      throw new InventoryError('invalid');
    const base = {
      protocol: 1 as const,
      commandId: uuid(raw.commandId),
      epoch: uuid(raw.epoch),
      action: String(raw.action),
    };
    const p = raw.payload;
    object(p, [
      'productId',
      'version',
      'token',
      'overrides',
      'categories',
      'typeId',
      'categoryId',
      'term',
      'exclude',
      'confirmed',
      'batchId',
      'date',
      'kind',
    ]);
    let payload: Record<string, unknown>;
    if (base.action === 'catalog.rule') {
      if (
        p.confirmed !== true ||
        typeof p.term !== 'string' ||
        !/^[\p{L}\p{N}]{3,60}$/u.test(p.term) ||
        [
          'pasta',
          'noodles',
          'nudeln',
          'food',
          'lebensmittel',
          'beverages',
          'getränke',
        ].includes(p.term.toLowerCase()) ||
        !Array.isArray(p.exclude) ||
        p.exclude.length > 20 ||
        !p.exclude.every((v) => typeof v === 'string' && v.length <= 60)
      )
        throw new InventoryError('invalid');
      payload = {
        typeId: id(p.typeId),
        categoryId: p.categoryId === null ? null : id(p.categoryId),
        term: p.term.toLocaleLowerCase('de'),
        exclude: p.exclude.map((v) => (v as string).toLocaleLowerCase('de')),
        confirmed: true,
      };
    } else if (base.action === 'batch.date') {
      if (
        !['unknown', 'best_before', 'use_by'].includes(String(p.kind)) ||
        (p.date === null && p.kind !== 'unknown') ||
        (p.date !== null && p.kind === 'unknown') ||
        (p.date !== null &&
          (typeof p.date !== 'string' ||
            !/^\d{4}-\d{2}-\d{2}$/.test(p.date) ||
            p.date === '2999-12-31' ||
            !Number.isFinite(Date.parse(p.date + 'T00:00:00Z')) ||
            p.date.startsWith('0000-') ||
            new Date(p.date + 'T00:00:00Z').toISOString().slice(0, 10) !==
              p.date))
      )
        throw new InventoryError('invalid');
      payload = {
        productId: id(p.productId),
        batchId: id(p.batchId),
        version: id(p.version),
        date: p.date,
        kind: p.kind,
      };
    } else {
      const overrides = p.overrides === undefined ? {} : p.overrides;
      object(overrides, [
        'name',
        'brands',
        'generic',
        'ingredients',
        'allergens',
      ]);
      payload = {
        productId: id(p.productId),
        version: id(p.version),
        ...(p.token ? { token: uuid(p.token) } : {}),
        overrides: Object.fromEntries(
          Object.entries(overrides).map(([k, v]) => [k, label(v)]),
        ),
      };
      if (p.categories !== undefined) {
        if (
          !Array.isArray(p.categories) ||
          p.categories.length > 20 ||
          !p.categories.every(
            (v) =>
              typeof v === 'string' &&
              /^(?:local|[a-z]{2}):[\p{L}\p{N}-]{1,120}$/u.test(v),
          )
        )
          throw new InventoryError('invalid');
        payload.categories = p.categories;
      }
    }
    const command = { ...base, payload };
    let image: StoredImage | undefined;
    const prior = await this.database.read(
      this.database.schemaVersion >= 6
        ? 'SELECT actor_user_id::text,request_sha256,receipt FROM gf.idempotency_records WHERE command_id=$1'
        : 'SELECT request_sha256,receipt FROM gf.idempotency_records WHERE command_id=$1',
      [base.commandId],
    );
    if (prior.length) {
      if (
        (this.database.schemaVersion >= 6 &&
          prior[0].actor_user_id !== currentActor()?.userId) ||
        prior[0].request_sha256 !== requestHash(command)
      )
        throw new InventoryError('conflict');
      // Avoid network on replay, but retain the shared epoch/key checks.
      return new CommandExecutor(this.database, {
        observe: this.observe,
      }).execute(command, async () => {
        throw new InventoryError('conflict');
      });
    }
    if (base.action === 'catalog.image') {
      const rows = await this.database.read(
        'SELECT metadata FROM gf.product_profile WHERE product_id=$1',
        [payload.productId],
      );
      const source = rows[0]?.metadata?.imageSource;
      if (typeof source === 'string')
        image = await this.images.prepare(source, imageReport);
      else throw new InventoryError('not_found');
    }
    return new CommandExecutor(this.database, {
      observe: this.observe,
    }).execute(command, async (s) => {
      if (command.action === 'catalog.rule') {
        if (
          payload.categoryId &&
          !(
            await s.query(
              'SELECT id FROM gf.categories WHERE id=$1 AND archived_at IS NULL FOR SHARE',
              [payload.categoryId],
            )
          ).length
        )
          throw new InventoryError('conflict');
        const rows = await s.query(
          'SELECT id FROM gf.product_types WHERE id=$1 AND archived_at IS NULL FOR UPDATE',
          [payload.typeId],
        );
        if (!rows.length) throw new InventoryError('not_found');
        const created = await s.query(
          'INSERT INTO gf.type_suggestion_rules(type_id,category_id,conditions,confirmed,enabled) VALUES($1,$2,$3::jsonb,true,true) RETURNING id::text',
          [
            payload.typeId,
            payload.categoryId,
            JSON.stringify({ term: payload.term, exclude: payload.exclude }),
          ],
        );
        return { ...base, result: { id: created[0].id } };
      }
      const found = await s.query(
        'SELECT type_id::text FROM gf.products WHERE id=$1',
        [payload.productId],
      );
      if (!found.length) throw new InventoryError('not_found');
      if (found[0].type_id)
        await s.query(
          'SELECT id FROM gf.product_types WHERE id=$1 FOR UPDATE',
          [found[0].type_id],
        );
      const products = await s.query(
        'SELECT id::text,version::text,type_id::text FROM gf.products WHERE id=$1 FOR UPDATE',
        [payload.productId],
      );
      if (products[0].type_id !== found[0].type_id)
        throw new InventoryError('conflict');
      if (base.action === 'batch.date') {
        const rows = await s.query(
          'UPDATE gf.stock_batches SET due_date=$1,date_kind=$2,version=version+1 WHERE id=$3 AND product_id=$4 AND version=$5 RETURNING id::text,version::text',
          [
            payload.date,
            payload.kind,
            payload.batchId,
            payload.productId,
            payload.version,
          ],
        );
        if (!rows.length) throw new InventoryError('conflict');
        await s.query('UPDATE gf.products SET version=version+1 WHERE id=$1', [
          payload.productId,
        ]);
        if (found[0].type_id) {
          await s.query(
            'UPDATE gf.product_types SET version=version+1 WHERE id=$1',
            [found[0].type_id],
          );
          await sync(s, found[0].type_id);
        }
        return {
          ...base,
          result: { ...rows[0], productId: payload.productId },
        };
      }
      if (products[0].version !== payload.version)
        throw new InventoryError('conflict');
      if (image) {
        await s.query(
          'INSERT INTO gf.product_images(sha256,file_key,mime,bytes,width,height,source,license,credit) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(sha256) DO NOTHING',
          [
            image.sha256,
            image.file_key,
            image.mime,
            image.bytes,
            image.width,
            image.height,
            image.source,
            image.license,
            image.credit,
          ],
        );
        const rows = await s.query(
          'SELECT id::text FROM gf.product_images WHERE sha256=$1',
          [image.sha256],
        );
        await s.query(
          'UPDATE gf.products SET image_id=$1,version=version+1 WHERE id=$2',
          [rows[0].id, payload.productId],
        );
      } else {
        if (payload.token) {
          const prepared = this.get(String(payload.token));
          const code = await s.query(
            'SELECT 1 FROM gf.barcodes WHERE product_id=$1 AND code=$2',
            [payload.productId, prepared.code],
          );
          if (!code.length) throw new InventoryError('conflict');
          await this.store(
            s,
            String(payload.productId),
            prepared.evidence,
            payload.categories as string[] | undefined,
          );
        }
        await s.query(
          'INSERT INTO gf.product_profile(product_id,overrides) VALUES($1,$2::jsonb) ON CONFLICT(product_id) DO UPDATE SET overrides=gf.product_profile.overrides||excluded.overrides,version=gf.product_profile.version+1',
          [payload.productId, JSON.stringify(payload.overrides)],
        );
        const name = (payload.overrides as Record<string, string>).name;
        await s.query(
          'UPDATE gf.products SET name=coalesce($1,name),version=version+1 WHERE id=$2',
          [name ?? null, payload.productId],
        );
        if (payload.categories && !payload.token)
          await this.storeCategories(
            s,
            String(payload.productId),
            payload.categories as string[],
          );
      }
      return { ...base, result: { productId: payload.productId } };
    });
  }
  private async storeCategories(
    s: Session,
    productId: string,
    categories: string[],
  ) {
    await this.store(s, productId, null, categories);
  }
}
