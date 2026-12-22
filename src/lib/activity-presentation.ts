import type { ActivityEntry } from './activity-types.js';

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
export function activityValue(v: unknown): string {
  if (v === null || v === undefined) return 'Nicht erfasst';
  if (typeof v === 'boolean') return v ? 'Ja' : 'Nein';
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v))
    return v.split('-').reverse().join('.');
  if (typeof v === 'object' && !Array.isArray(v) && 'state' in v) {
    const datum = v as { state: string; value?: unknown };
    return datum.state === 'value'
      ? activityValue(datum.value)
      : datum.state === 'missing'
        ? 'Nicht erfasst'
        : datum.state === 'not_applicable'
          ? 'Nicht zutreffend'
          : 'Unbekannt';
  }
  if (Array.isArray(v)) return v.map(activityValue).join(', ') || 'Keine';
  if (typeof v === 'object')
    return (
      Object.entries(v)
        .filter(([k]) => !k.endsWith('_id'))
        .map(
          ([k, x]) => `${activityFields[k] ?? 'Angabe'}: ${activityValue(x)}`,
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
      ? `${delta.startsWith('-') ? '' : '+'}${exactQuantity(delta)} ${unit}`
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
        : `${activityFields[key]}: ${activityValue(changed.before![key])} → ${activityValue(changed.after![key])}`;
  } else if (batch)
    summary =
      `Chargenbestand: ${exactQuantity(batch.before!.remaining)} → ${exactQuantity(batch.after!.remaining)} ${typeof batch.after!.unit === 'string' ? batch.after!.unit : ''}`.trim();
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
