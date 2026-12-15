export type Datum = { state: string; value?: unknown };
export type Profile = Record<string, Datum | unknown>;
export function providerText(
  profile: Profile | undefined,
  key: string,
  override?: unknown,
): string {
  if (typeof override === 'string') return override;
  const v = profile?.[key] as Datum | undefined;
  if (v?.state === 'value') {
    if (typeof v.value === 'string') return v.value;
    if (Array.isArray(v.value) && v.value.every((x) => typeof x === 'string'))
      return v.value.join(', ');
  }
  return v?.state === 'absent'
    ? 'Ausdrücklich nicht enthalten'
    : v?.state === 'not_applicable'
      ? 'Nicht anwendbar'
      : v?.state === 'unknown'
        ? 'Unbekannt'
        : 'Keine Angabe';
}
const nutrients = [
  ['energy-kj', 'Energie', 'kJ'],
  ['energy-kcal', 'Energie', 'kcal'],
  ['fat', 'Fett', 'g'],
  ['saturated-fat', 'Davon gesättigte Fettsäuren', 'g'],
  ['carbohydrates', 'Kohlenhydrate', 'g'],
  ['sugars', 'Davon Zucker', 'g'],
  ['fiber', 'Ballaststoffe', 'g'],
  ['proteins', 'Eiweiß', 'g'],
  ['salt', 'Salz', 'g'],
] as const;
function amount(v: unknown) {
  if (typeof v !== 'number' && typeof v !== 'string') return null;
  const raw = String(v);
  if (
    !/^\d+(?:\.\d+)?$/.test(raw) ||
    raw.length > 30 ||
    !Number.isFinite(Number(raw))
  )
    return null;
  if (Number(raw) > 0 && Number(raw) < 0.0001) return '< 0,0001';
  return new Intl.NumberFormat('de-DE', { maximumFractionDigits: 4 }).format(
    Number(raw),
  );
}
export function nutritionTables(profile: Profile | undefined) {
  const field = profile?.nutrition as Datum | undefined;
  if (
    field?.state !== 'value' ||
    !field.value ||
    typeof field.value !== 'object' ||
    Array.isArray(field.value)
  )
    return [];
  const data = field.value as Record<string, unknown>;
  return ['', '_prepared'].flatMap((prepared) => {
    const basis = (
      profile?.[prepared ? 'nutritionPreparedBasis' : 'nutritionBasis'] as
        Datum | undefined
    )?.value;
    const label =
      basis === '100ml'
        ? 'je 100 ml'
        : basis === '100g'
          ? 'je 100 g'
          : basis === 'serving'
            ? 'je Portion (Menge laut OFF)'
            : 'Bezugsgröße nicht ausreichend belegt';
    if (!['100ml', '100g', 'serving'].includes(String(basis))) return [];
    const suffix = basis === 'serving' ? 'serving' : '100g';
    const rows = nutrients.map(([key, name, unit]) => ({
      name,
      unit,
      value: amount(data[`${key}${prepared}_${suffix}`]),
    }));
    if (!rows.some((r) => r.value !== null)) return [];
    return [
      { title: prepared ? 'Zubereitet' : 'Wie verkauft', basis: label, rows },
    ];
  });
}
