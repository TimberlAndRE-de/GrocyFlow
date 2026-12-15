import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import catalog from '../../data/catalog-v1.json';
import provenance from '../../static/icons/food/provenance.json';
import { localMatches } from '../../src/lib/server/experience';
import { nutritionTables, providerText } from '../../src/lib/off-presentation';
import { buildMetadata } from '../../src/lib/server/build-metadata';
import pkg from '../../package.json';
const type = (name: string) => {
  const t = catalog.types.find((t) => t.name === name)!;
  return {
    id: t.key,
    name: t.name,
    version: '1',
    dimension: t.unit === 'ml' ? 'volume' : t.unit === 'g' ? 'mass' : 'count',
    aliases: t.aliases,
    off_tags: t.offTags,
    excludes: t.excludes,
  };
};
describe('reviewed catalog and local licensed symbols', () => {
  it('contains 391 actual stable types, sixteen categories and zero default demand', () => {
    expect(catalog.types).toHaveLength(391);
    expect(catalog.categories).toHaveLength(16);
    expect(new Set(catalog.types.map((t) => t.key)).size).toBe(391);
    for (const t of catalog.types) {
      expect(t.minimum).toBe('0');
      expect(catalog.categories.some((c) => c.key === t.category)).toBe(true);
      expect(t.aliases.length).toBeLessThanOrEqual(30);
    }
  });
  it('ships exact original SVGs with recorded hashes and no active/external content', () => {
    for (const [key, record] of Object.entries(provenance.files)) {
      const raw = readFileSync(`static/icons/food/${key}.svg`);
      expect(createHash('sha256').update(raw).digest('hex')).toBe(
        record.sha256,
      );
      expect(raw.toString()).not.toMatch(/<script|<foreignObject|\bon\w+\s*=/i);
    }
  });
  it('uses only existing local Classic assets or installed Lucide components', () => {
    const component = readFileSync(
      'src/lib/components/FoodIcon.svelte',
      'utf8',
    );
    for (const t of catalog.types) {
      expect(t.icon).not.toBe('fallback');
      if (t.icon.startsWith('lucide:')) {
        const name = t.icon.slice(7);
        expect(
          existsSync(`node_modules/@lucide/svelte/dist/icons/${name}.svelte`),
        ).toBe(true);
        expect(component).toMatch(new RegExp(`['" ]?${name}['" ]?:`));
      } else expect(existsSync(`static/icons/food/${t.icon}.svg`)).toBe(true);
    }
  });
  it('preserves explicit editorial unit choices without weight-volume guesses', () => {
    for (const [name, unit] of [
      ['Senf', 'g'],
      ['Mayonnaise', 'g'],
      ['Katzenstreu', 'ml'],
      ['Wattepads', 'piece'],
      ['Wattestäbchen', 'piece'],
      ['Flüssigwaschmittel', 'ml'],
      ['Waschpulver', 'g'],
      ['Waschmittel-Pods', 'piece'],
    ])
      expect(catalog.types.find((t) => t.name === name)?.unit).toBe(unit);
  });
  it('records original taxonomy proof for every mapping and ancestor relation', () => {
    for (const t of catalog.types)
      for (const tag of t.offTags) {
        const node = (
          catalog.offTaxonomy as Record<
            string,
            { ancestors: string[]; names: Record<string, string> }
          >
        )[tag];
        expect(node).toBeDefined();
        expect(Object.keys(node.names).length).toBeGreaterThan(0);
        expect(node.ancestors).not.toContain(tag);
      }
  });
  it('includes all explicitly requested additions', () => {
    for (const name of [
      'Pudding',
      'Milchreis',
      'Schmelzkäse',
      'Mascarpone',
      'Dinkelbrot',
      'Pumpernickel',
      'Kuchen',
      'Muffins',
      'Fertigsuppen',
      'Eintöpfe',
      'Ravioli',
      'Würstchen im Glas',
      'Remoulade',
      'Knoblauchsoße',
      'Cocktailsauce',
      'Currypaste',
      'Bratensoße',
      'Konfitüre',
      'Kirschkonfitüre',
      'Schokoriegel',
      'Schokocreme',
      'TK-Kroketten',
      'TK-Chicken Nuggets',
      'TK-Kartoffelpuffer',
      'Entkalker',
      'Scheuermilch',
      'Desinfektionsmittel',
      'Zahnbürsten',
      'Feste Seife',
    ])
      expect(catalog.types.some((t) => t.name === name)).toBe(true);
  });
});
describe('conservative local matching', () => {
  it('does not silently preselect taxonomy that contradicts an exact name match', () => {
    const result = localMatches(
      'Kirschkonfitüre',
      ['en:strawberry-jams'],
      'mass',
      [type('Erdbeermarmelade'), type('Kirschkonfitüre')],
    );
    expect(result[0].ambiguous).toBe(true);
  });
  it('prefers a specific strawberry jam over the general ancestor', () => {
    const result = localMatches(
      'Confiture de fraise',
      ['en:jams', 'en:strawberry-jams'],
      'mass',
      [type('Konfitüre'), type('Erdbeermarmelade')],
    );
    expect(result[0].name).toBe('Erdbeermarmelade');
    expect(result[0].ambiguous).toBe(false);
    expect(result.some((t) => t.name === 'Konfitüre')).toBe(false);
  });
  it('recognizes original multilingual synonyms', () => {
    expect(localMatches('Mustards', [], 'mass', [type('Senf')])[0]?.name).toBe(
      'Senf',
    );
    expect(
      localMatches('Pumpernickel', [], 'mass', [type('Pumpernickel')])[0]?.name,
    ).toBe('Pumpernickel');
  });
  it('does not silently select unrelated overlapping taxonomy branches', () => {
    const result = localMatches(
      'Dessert',
      ['en:strawberry-jams', 'en:cherry-jams'],
      'mass',
      [type('Erdbeermarmelade'), type('Kirschkonfitüre')],
    );
    expect(result).toHaveLength(2);
    expect(result.every((t) => t.ambiguous)).toBe(true);
  });
  it('marks two product types sharing one taxonomy ID as ambiguous', () => {
    const t = type('Senf');
    const result = localMatches('Sauce', ['en:mustards'], 'mass', [
      t,
      { ...t, id: 'custom', name: 'Custom', aliases: [] },
    ]);
    expect(result.every((t) => t.ambiguous)).toBe(true);
  });
  it('excludes raw tomato false positives and incompatible dimensions', () => {
    expect(localMatches('Tomatenmark', [], 'mass', [type('Tomaten')])).toEqual(
      [],
    );
    expect(
      localMatches('Senf', ['en:mustards'], 'volume', [type('Senf')]),
    ).toEqual([]);
  });
});
describe('OFF presentation preserves absence and actual nutrition bases', () => {
  it('does not round a real trace quantity down to zero or mix estimated suffixes', () => {
    const result = nutritionTables({
      nutritionBasis: { state: 'value', value: '100g' },
      nutrition: {
        state: 'value',
        value: { salt_100g: '0.00001', fat_100g_estimated: 9 },
      },
    });
    expect(result[0].rows.find((r) => r.name === 'Salz')?.value).toBe(
      '< 0,0001',
    );
    expect(result[0].rows.find((r) => r.name === 'Fett')?.value).toBeNull();
  });
  it('does not render nested JSON as consumer information', () =>
    expect(
      providerText(
        { brands: { state: 'value', value: { raw: 'untrusted' } } },
        'brands',
      ),
    ).toBe('Keine Angabe'));
  it('uses owner overrides and readable provider absence states', () => {
    expect(
      providerText(
        { brands: { state: 'value', value: 'Provider' } },
        'brands',
        'Owner',
      ),
    ).toBe('Owner');
    expect(providerText({ allergens: { state: 'absent' } }, 'allergens')).toBe(
      'Ausdrücklich nicht enthalten',
    );
  });
  it('never infers a nutrition basis', () =>
    expect(
      nutritionTables({
        nutrition: { state: 'value', value: { fat_100g: 0 } },
      }),
    ).toEqual([]));
  it('distinguishes missing from real zero and keeps prepared/sold separate', () => {
    const result = nutritionTables({
      nutritionBasis: { state: 'value', value: '100g' },
      nutritionPreparedBasis: { state: 'value', value: 'serving' },
      nutrition: {
        state: 'value',
        value: {
          fat_100g: 0,
          proteins_100g: 12,
          salt_prepared_serving: 0.3,
          fat_prepared_100g: 99,
        },
      },
    });
    expect(result).toHaveLength(2);
    expect(result[0].rows.find((r) => r.name === 'Fett')?.value).toBe('0');
    expect(result[0].rows.find((r) => r.name === 'Salz')?.value).toBeNull();
    expect(result[1].rows.find((r) => r.name === 'Fett')?.value).toBeNull();
    expect(result[1].rows.find((r) => r.name === 'Salz')?.value).toBe('0,3');
  });
  it('never turns invalid or negative nutrition into zero', () => {
    expect(
      nutritionTables({
        nutritionBasis: { state: 'value', value: '100g' },
        nutrition: {
          state: 'value',
          value: { fat_100g: -1, salt_100g: 'NaN' },
        },
      }),
    ).toEqual([]);
  });
});
describe('actual application build metadata', () => {
  it('derives version and release notes from the package used for the build', () => {
    expect(buildMetadata.version).toBe(pkg.version);
    expect(buildMetadata.releaseNotes).toBe(
      `https://github.com/TimberlAndRE-de/GrocyFlow/releases/tag/v${pkg.version}`,
    );
  });
  it('has a real commit or explicit unavailable status, never a fabricated version', () => {
    expect(buildMetadata.commit).toMatch(/^(?:[a-f0-9]{40}|unavailable)$/);
    expect(buildMetadata.recovery).toContain('/docs/disaster-recovery.md');
  });
});
