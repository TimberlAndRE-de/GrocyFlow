import type { ActivityChange, ActivityEntry } from './activity-types.js';

const numericFields = new Set([
  'delta',
  'remaining',
  'minimum',
  'package_amount',
  'numerator',
  'denominator',
  'package_requests',
  'leadDays',
  'position',
  'energy-kj_100g',
  'energy-kcal_100g',
  'fat_100g',
  'saturated-fat_100g',
  'carbohydrates_100g',
  'sugars_100g',
  'fiber_100g',
  'proteins_100g',
  'salt_100g',
  'sodium_100g',
]);
export function compactUnit(value: unknown): string {
  if (typeof value !== 'string') return activityValue(value);
  return (
    (
      {
        Gramm: 'g',
        Kilogramm: 'kg',
        Milliliter: 'ml',
        Liter: 'l',
        Stück: 'Stk.',
      } as Record<string, string>
    )[value] ?? value
  );
}

export const activityFields: Record<string, string> = {
  kind: 'Artikelart',
  code: 'Barcode',
  name: 'Name',
  display_name: 'Anzeigename',
  state: 'Status',
  remaining: 'Chargenbestand',
  delta: 'Mengenänderung',
  unit: 'Einheit',
  location: 'Lagerort',
  productType: 'Produktart',
  category: 'Kategorie',
  minimum: 'Mindestbestand',
  package_amount: 'Packungsmenge',
  numerator: 'Bedarf (Zähler)',
  denominator: 'Bedarf (Nenner)',
  package_requests: 'Packungswünsche',
  text: 'Artikel',
  done: 'Gekauft',
  due_date: 'Haltbarkeitsdatum',
  date_kind: 'Datumsart',
  role: 'Rolle',
  active: 'Aktiv',
  must_change_password: 'Passwortwechsel erforderlich',
  archived_at: 'Archiviert',
  conditions: 'Regelbedingungen',
  term: 'Suchbegriff',
  exclude: 'Ausnahmen',
  confirmed: 'Bestätigt',
  enabled: 'Aktiviert',
  overrides: 'Eigene Produktangaben',
  metadata: 'Produktangaben',
  brands: 'Marke',
  generic: 'Beschreibung',
  ingredients: 'Zutaten',
  allergens: 'Allergene',
  position: 'Reihenfolge',
  icon: 'Symbol',
  aliases: 'Synonyme',
  off_tags: 'Zuordnung',
  excludes: 'Ausnahmen',
  excluded: 'Ausgeschlossen',
  value: 'Einstellungen',
  due: 'Haltbarkeit',
  leadDays: 'Vorlauf (Tage)',
  off: 'Daten- und Bildhinweise',
  backupSuccess: 'Erfolgreiche Backups',
  backupFailure: 'Backupfehler',
  minimumStock: 'Mindestbestand',
  toasts: 'Kurze Hinweise',
  shoppingView: 'Einkaufsansicht',
  app_group: 'Haushaltskategorie',
  origin: 'Quelle',
  quantity: 'Füllmenge',
  nutriscore: 'Nutri-Score',
  packaging: 'Verpackung',
  nutrition: 'Nährwerte',
  nutritionBasis: 'Bezugsmenge',
  nutritionPreparedBasis: 'Bezugsmenge zubereitet',
  'energy-kj_100g': 'Energie (kJ/100g)',
  'energy-kcal_100g': 'Energie (kcal/100g)',
  fat_100g: 'Fett (g/100g)',
  'saturated-fat_100g': 'Gesättigte Fettsäuren (g/100g)',
  carbohydrates_100g: 'Kohlenhydrate (g/100g)',
  sugars_100g: 'Zucker (g/100g)',
  fiber_100g: 'Ballaststoffe (g/100g)',
  proteins_100g: 'Eiweiß (g/100g)',
  salt_100g: 'Salz (g/100g)',
  sodium_100g: 'Natrium (g/100g)',
  nova: 'NOVA',
  ecoscore: 'Umweltbewertung',
};
export function activityValue(v: unknown, key = ''): string {
  if (v === null || v === undefined) return 'Nicht erfasst';
  if (key === 'unit') return compactUnit(v);
  if (
    ((typeof v === 'string' && numericFields.has(key)) ||
      typeof v === 'number') &&
    /^-?\d+(\.\d+)?$/.test(String(v))
  )
    return exactQuantity(String(v));
  if (typeof v === 'boolean') return v ? 'Ja' : 'Nein';
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v))
    return v.split('-').reverse().join('.');
  if (typeof v === 'object' && !Array.isArray(v) && 'state' in v) {
    const datum = v as { state: string; value?: unknown };
    return datum.state === 'value'
      ? activityValue(datum.value, key)
      : datum.state === 'missing'
        ? 'Nicht erfasst'
        : datum.state === 'not_applicable'
          ? 'Nicht zutreffend'
          : 'Unbekannt';
  }
  if (Array.isArray(v))
    return v.map((x) => activityValue(x, key)).join(', ') || 'Keine';
  if (typeof v === 'object')
    return (
      Object.entries(v)
        .filter(([k]) => !k.endsWith('_id'))
        .map(
          ([k, x]) =>
            `${activityFields[k] ?? 'Angabe'}: ${activityValue(x, k)}`,
        )
        .join(' · ') || 'Keine Angaben'
    );
  const names: Record<string, string> = {
    free: 'Freier Einkaufsartikel',
    type: 'Produktart',
    manual: 'Manuell',
    rule: 'Zuordnungsregel',
    off: 'Produktdaten',
    owner: 'Manuell bestätigt',
    local: 'Lokal zugeordnet',
    system: 'System',
    derived: 'Automatisch abgeleitet',
    active: 'Aktiv',
    draft: 'Entwurf',
    archived: 'Archiviert',
    admin: 'Administrator',
    user: 'Benutzer',
    best_before: 'MHD',
    use_by: 'Verbrauchsdatum',
    unknown: 'Unbekannt',
    all: 'Alle',
    relevant: 'Wichtige',
    bell: 'Nur Glocke',
    tiles: 'Kacheln',
    list: 'Liste',
  };
  return names[String(v)] ?? String(v);
}

export function exactQuantity(v: unknown): string {
  return typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v)
    ? v.replace('.', ',').replace(/^-/, '−')
    : activityValue(v);
}

/** Context remains visible once; only actual recorded differences get an arrow. */
export function activityDetailRows(change: ActivityChange) {
  const keys = [
    ...new Set([
      ...Object.keys(change.before ?? {}),
      ...Object.keys(change.after ?? {}),
    ]),
  ];
  const quantities = ['delta', 'remaining', 'minimum', 'package_amount'];
  const joinedUnit =
    keys.some((k) => quantities.includes(k)) &&
    [change.before, change.after]
      .filter((side) => side !== null)
      .every(
        (side) =>
          typeof side.unit !== 'string' ||
          quantities.some((k) => side[k] !== undefined && side[k] !== null),
      );
  return keys
    .filter(
      (k) => !(k === 'unit' && joinedUnit) && !(k === 'name' && !change.before),
    )
    .map((key) => {
      const format = (side: Record<string, unknown> | null) => {
        const v = side?.[key];
        if (key === 'done' && typeof v === 'boolean')
          return v ? 'Gekauft' : 'Noch nicht gekauft';
        const text = activityValue(v, key);
        return quantities.includes(key) &&
          v !== null &&
          v !== undefined &&
          typeof side?.unit === 'string'
          ? `${text}\u00a0${compactUnit(side.unit)}`
          : text;
      };
      const before = format(change.before),
        after = format(change.after);
      const changed =
        !!change.before &&
        !!change.after &&
        (JSON.stringify(change.before[key]) !==
          JSON.stringify(change.after[key]) ||
          (quantities.includes(key) &&
            change.before.unit !== change.after.unit));
      return {
        key,
        label: activityFields[key] ?? 'Weitere Angabe',
        changed,
        value: changed ? `${before} → ${after}` : change.after ? after : before,
      };
    });
}

export function activityAvatar(entry: ActivityEntry) {
  const neutral = entry.actorKind !== 'user';
  const initials = neutral
    ? entry.actorKind === 'system'
      ? 'S'
      : '?'
    : entry.actorName
        .trim()
        .split(/\s+/u)
        .filter(Boolean)
        .map((s) => [...s][0])
        .slice(0, 2)
        .join('')
        .toLocaleUpperCase('de');
  let color = 0;
  for (const c of entry.actorId ?? entry.actorKind)
    color = (color * 31 + c.charCodeAt(0)) >>> 0;
  return { initials: initials || '?', color: neutral ? 5 : color % 5 };
}

export function activitySummary(entry: ActivityEntry) {
  const changes = entry.changes;
  const movement = changes.find((c) => c.objectType === 'inventory_movements');
  const primary =
    movement ?? changes.find((c) => c.objectType === 'products') ?? changes[0];
  const title =
    entry.action === 'shopping.finish'
      ? 'Einkaufsliste'
      : (primary?.objectName.replace(
          / \(Bezeichnung bei Historienübernahme\)$/,
          '',
        ) ?? 'Haushalt');
  const delta = movement?.after?.delta;
  const unit = movement?.after?.unit;
  const quantity =
    typeof delta === 'string' &&
    /^-?\d+(\.\d+)?$/.test(delta) &&
    typeof unit === 'string'
      ? `${delta.startsWith('-') ? '' : '+'}${exactQuantity(delta)} ${compactUnit(unit)}`
      : '';
  const partial =
    !!movement &&
    (entry.changeCount > changes.length ||
      changes.filter((c) => c.objectType === 'inventory_movements').length > 1);
  let summary = '';
  const batch = changes.find(
    (c) =>
      c.objectType === 'stock_batches' &&
      typeof c.before?.remaining === 'string' &&
      typeof c.after?.remaining === 'string',
  );
  const changed = changes.find(
    (c) =>
      c.before &&
      c.after &&
      ['minimum', 'due_date', 'name', 'done', 'active', 'role'].some(
        (k) => k in c.before! || k in c.after!,
      ),
  );
  if (entry.source === 'legacy')
    summary = 'Altbestand · Vorher-Bestand nicht erfasst';
  else if (partial)
    summary = 'Teilbewegung · weitere Auswirkungen in den Details';
  else if (changed) {
    const key = ['minimum', 'due_date', 'name', 'done', 'active', 'role'].find(
      (k) => k in changed.before! || k in changed.after!,
    )!;
    summary =
      key === 'done'
        ? changed.after!.done
          ? 'Gekauft'
          : 'Noch nicht gekauft'
        : `${activityFields[key]}: ${activityValue(changed.before![key], key)} → ${activityValue(changed.after![key], key)}`;
  } else if (batch)
    summary =
      `Chargenbestand: ${exactQuantity(batch.before!.remaining)} → ${exactQuantity(batch.after!.remaining)} ${typeof batch.after!.unit === 'string' ? compactUnit(batch.after!.unit) : ''}`.trim();
  else if (movement?.after?.location)
    summary = `Lagerort: ${activityValue(movement.after.location)}`;
  else if (entry.action === 'shopping.text') summary = 'Noch nicht gekauft';
  else if (entry.changeCount > 1)
    summary = `${entry.changeCount} zusammengehörige Änderungen`;
  else if (primary && !primary.after) summary = 'Entfernt';
  else if (primary && !primary.before) summary = 'Neu angelegt';
  return {
    title,
    quantity,
    summary,
    negative: typeof delta === 'string' && delta.startsWith('-'),
  };
}
