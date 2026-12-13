/** Same bounded tag contract for owner input in browser and server. */
export const categoryTag = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^(?:local|[a-z]{2}):[\p{L}\p{N}-]{1,120}$/u.test(value);
export function manualCategories(input: string): string[] {
  if (input.length > 2000 || /[\p{Cc}\p{Cf}<>]/u.test(input))
    throw Error(
      'Kategorie: Bitte kurze Bezeichnungen ohne Steuerzeichen oder HTML eingeben.',
    );
  const values = input
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (values.length > 10)
    throw Error('Kategorie: Höchstens zehn Kategorien eingeben.');
  const tags = values.map((value) => {
    const tag = value.includes(':')
      ? value
      : `local:${value
          .normalize('NFC')
          .toLocaleLowerCase('de')
          .replace(/[^\p{L}\p{N}]+/gu, '-')
          .replace(/^-|-$/g, '')}`;
    if (!categoryTag(tag))
      throw Error(
        'Kategorie: Jede Bezeichnung benötigt 1–120 Buchstaben/Ziffern oder Bindestriche; technische Kennungen bitte prüfen.',
      );
    return tag;
  });
  return [...new Set(tags)];
}
/** Use only explicit German OFF taxonomy tags; never invent translations. */
export function suggestedCategories(tags: string[]): string[] {
  return [
    ...new Set(
      tags
        .filter((t) => t.startsWith('de:') && categoryTag(t))
        .map((t) => t.slice(3).replaceAll('-', ' ')),
    ),
  ].slice(0, 3);
}
