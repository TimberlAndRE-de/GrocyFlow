// Explicit offline review artifact builder. No production/network access or database writes.
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const root = join(tmpdir(), 'grocyflow-v05-public-sources');
// Python stdlib only for ZIP extraction; no runtime dependency is introduced.
execFileSync('python', [
  '-c',
  `
import json,zipfile,pathlib
p=pathlib.Path(${JSON.stringify(root)})
z=zipfile.ZipFile(p/'food-icons.zip')
assets={}
for n in z.namelist():
 if '/icons/' in n and '/svg/' in n and n.endswith('.svg'):
  key=n.split('/icons/')[1];assets[key]=z.read(n).decode('utf-8')
(p/'icons.json').write_text(json.dumps(assets),encoding='utf-8')
(p/'icon-license.txt').write_bytes(z.read(next(n for n in z.namelist() if n.endswith('/LICENSE'))))
`,
]);
const taxonomyRaw = await readFile(join(root, 'categories.full.json'));
const taxonomy = JSON.parse(taxonomyRaw.toString('utf8'));
const assets = JSON.parse(await readFile(join(root, 'icons.json'), 'utf8'));
const overrides = JSON.parse(
  await readFile('scripts/catalog-v05-overrides.json', 'utf8'),
);
const normalize = (s) =>
  s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('de')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
const key = (s) => normalize(s).replaceAll(' ', '-');
const byGerman = new Map();
for (const [id, node] of Object.entries(taxonomy)) {
  for (const lang of ['de', 'en', 'fr', 'nl', 'it', 'es', 'pt'])
    for (const label of [
      node.name?.[lang],
      ...(node.synonyms?.[lang] ?? []),
    ].filter(Boolean)) {
      const k = normalize(label);
      byGerman.set(k, [...new Set([...(byGerman.get(k) ?? []), id])]);
    }
}
const categories = [],
  types = [],
  provenance = {};
let category, defaultUnit;
for (const line of (
  await readFile('scripts/catalog-v05-source.txt', 'utf8')
).split(/\r?\n/)) {
  if (!line || line.startsWith('#')) continue;
  if (line.includes('|')) {
    const [name, unit] = line.split('|');
    category = { key: key(name), name, position: categories.length };
    categories.push(category);
    defaultUnit = unit;
    continue;
  }
  const [name, requestedIcon, unit = defaultUnit, synonyms = ''] =
    line.split('~');
  const icon = overrides.icons[name] ?? requestedIcon;
  const lucide = icon.startsWith('lucide:') ? icon.slice(7) : null;
  if (lucide)
    await readFile(
      'node_modules/@lucide/svelte/dist/icons/' + lucide + '.svelte',
    );
  const equivalents = {
    grapes: 'grape',
    spring_onion: 'scallion',
    chicory: 'endive',
    beetroot: 'beet',
    steak: 'steak_beef',
    fish: 'whitefish',
    beans: 'kidney_beans',
    peas: 'snap_peas',
    sardines: 'sardine',
    soup: 'vegetable_stock',
    worcestershire_sauce: 'worcestershire',
    corn_starch: 'cornstarch',
    vinegar: 'white_wine_vinegar',
    oil: 'vegetable_oil',
    pepper: 'black_pepper',
    cumin: 'cumin_seed',
    chili: 'chili_pepper',
    vanilla: 'vanilla_bean',
    yeast: 'active_dry_yeast',
    cocoa: 'cocoa_powder',
    burger: 'hamburger',
    rice_noodles: 'rice_noodles',
  };
  const stems = [
    icon,
    icon + 's',
    icon.endsWith('s') ? icon.slice(0, -1) : '',
    icon.endsWith('y') ? icon.slice(0, -1) + 'ies' : '',
    equivalents[icon] ?? '',
  ];
  const path = Object.keys(assets).find((p) =>
    stems.includes(p.split('/').at(-1).slice(0, -4)),
  );
  const iconKey = lucide
    ? 'lucide:' + lucide
    : path
      ? path.replace('/svg/', '-').replace('.svg', '')
      : 'fallback';
  if (path && !provenance[iconKey]) {
    const svg = assets[path];
    if (
      /<script|<foreignObject|\bon\w+\s*=/i.test(svg) ||
      [
        ...svg.matchAll(/url\(([^)]+)\)|(?:href)\s*=\s*["']([^"']+)["']/gi),
      ].some(
        (m) =>
          !(m[1] ?? m[2])
            .trim()
            .replace(/^["']|["']$/g, '')
            .startsWith('#'),
      )
    )
      throw Error('Unsafe SVG ' + path);
    await mkdir('static/icons/food', { recursive: true });
    await writeFile('static/icons/food/' + iconKey + '.svg', svg);
    provenance[iconKey] = {
      path,
      sha256: createHash('sha256').update(svg).digest('hex'),
    };
  }
  let aliases = [...new Set([name, ...synonyms.split(',').filter(Boolean)])];
  const candidates = [
    ...new Set(aliases.flatMap((a) => byGerman.get(normalize(a)) ?? [])),
  ];
  const offTags =
    overrides.taxonomy[name] ?? (candidates.length === 1 ? candidates : []);
  for (const tag of offTags)
    if (!taxonomy[tag]) throw Error('Nonexistent OFF-ID ' + tag);
  if (offTags.length === 1) {
    const node = taxonomy[offTags[0]];
    aliases = [
      ...new Set([
        ...aliases,
        ...['de', 'en', 'fr', 'nl', 'it', 'es', 'pt']
          .flatMap((lang) => [
            node.name?.[lang],
            ...(node.synonyms?.[lang] ?? []),
          ])
          .filter(Boolean),
      ]),
    ].slice(0, 30);
  }
  const excludes =
    name === 'Tomaten'
      ? [
          'mark',
          'ketchup',
          'passata',
          'passiert',
          'gehackt',
          'sauce',
          'soße',
          'pulver',
          'getrocknet',
        ]
      : name === 'Tomatenmark'
        ? ['ketchup', 'sauce', 'soße', 'passiert', 'gehackt']
        : name === 'Tomatenketchup'
          ? ['curry', 'curryketchup']
          : name === 'Passierte Tomaten'
            ? ['mark', 'ketchup', 'gehackt']
            : [];
  if (['obst', 'gemuse-salat'].includes(category.key))
    excludes.push(
      'en:canned-foods',
      'en:frozen-foods',
      'en:dried-products',
      'en:fruit-jams',
      'en:fruit-juices',
    );
  for (const tag of excludes.filter((x) => x.startsWith('en:')))
    if (!taxonomy[tag]) throw Error('Nonexistent exclusion ' + tag);
  types.push({
    key: 'gf-v1-' + key(name),
    name,
    category: category.key,
    icon: iconKey,
    unit,
    minimum: '0',
    aliases,
    offTags,
    excludes,
    review: !offTags.length
      ? 'Keine eindeutige mehrsprachige OFF-Entsprechung; nur lokale Namensvorschläge'
      : 'OFF-ID im Original nachgewiesen; mehrsprachige Synonyme; ausschließlich lokaler Vorschlag',
    iconReview: lucide
      ? 'Lokales Lucide-Symbol (ISC)'
      : path
        ? icon === requestedIcon
          ? 'Original Classic SVG'
          : 'Original Classic SVG; visuell verwandtes Motiv, keine fachliche Gleichsetzung'
        : 'Generischer Lucide-Fallback; kein passendes Originalsymbol nachgewiesen',
  });
}
if (
  types.length < 250 ||
  new Set(types.map((t) => t.key)).size !== types.length
)
  throw Error('Catalog bounds/identity');
const ancestors = (tag, seen = new Set()) => {
  for (const p of taxonomy[tag]?.parents ?? [])
    if (!seen.has(p)) {
      seen.add(p);
      ancestors(p, seen);
    }
  return [...seen].sort();
};
const offTaxonomy = Object.fromEntries(
  [...new Set(types.flatMap((t) => t.offTags))]
    .sort()
    .map((tag) => [
      tag,
      { ancestors: ancestors(tag), names: taxonomy[tag].name },
    ]),
);
const data = {
  version: 1,
  license:
    'ODbL-1.0 / DbCL-1.0 for OFF-derived mapping data; editorial GrocyFlow catalog included under ODbL-1.0',
  sources: {
    icons: {
      repository: 'https://github.com/michaelbollin/food-icons',
      commit: '6ac3ac63cc44fb8ed5b9fa5936a381f214092583',
      license: 'CC-BY-4.0',
    },
    taxonomy: {
      url: 'https://static.openfoodfacts.org/data/taxonomies/categories.full.json',
      sha256: createHash('sha256').update(taxonomyRaw).digest('hex'),
      retrieved: '2026-12-14',
      license: 'ODbL-1.0 / DbCL-1.0',
    },
  },
  categories,
  offTaxonomy,
  types,
};
await mkdir('data', { recursive: true });
await writeFile('data/catalog-v1.json', JSON.stringify(data, null, 2) + '\n');
await writeFile(
  'static/icons/food/provenance.json',
  JSON.stringify({ source: data.sources.icons, files: provenance }, null, 2) +
    '\n',
);
await writeFile(
  'static/icons/food/LICENSE.txt',
  await readFile(join(root, 'icon-license.txt')),
);
const rows = types.map((t) =>
  [
    categories.find((c) => c.key === t.category).name,
    t.name,
    t.unit,
    t.icon,
    t.aliases.join(', '),
    t.offTags.join(', ') || '—',
    t.excludes.join(', ') || '—',
    t.iconReview + '; ' + t.review,
  ].join(' | '),
);
await writeFile(
  'docs/catalog-v0.5.0-review.md',
  '# Produktartenkatalog v1 – Owner-Review\n\n' +
    types.length +
    ' echte Produktarten, Mindestbestand jeweils 0. Grundsätzlich vom Owner freigegeben; Optimierungsdurchlauf vom 14.–15.12.2026 zur abschließenden Prüfung.\n\nQuelle/Lizenz: Food Icon Pack Classic, Michael Bollin, CC BY 4.0; unveränderte SVGs, lokale Darstellung per Farbmaske. OFF-Zuordnungen aus dem dokumentierten Snapshot, ODbL/DbCL. Keine erfundenen IDs. Fehlende Zuordnung ist kein bestätigter Match; generische Symbole sind markiert. Bestehende Arten/Einheiten/Minima werden nicht automatisch vereinigt.\n\n| Kategorie | Produktart | Einheit | Symbol | Synonyme | OFF-IDs | Ausschlüsse | Reviewhinweis |\n|---|---|---|---|---|---|---|---|\n' +
    rows.map((r) => '| ' + r + ' |').join('\n') +
    '\n',
);
console.log({
  types: types.length,
  icons: Object.keys(provenance).length,
  verifiedMappings: types.filter((t) => t.offTags.length).length,
  fallbacks: types.filter((t) => t.icon === 'fallback').length,
});
