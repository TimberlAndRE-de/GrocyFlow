// Canonical LF migration SQL digest.
export const SCHEMA_SHA256 =
  'e725095691844c453541de935d086b946feeabf0ef435bca68cd1fe5ed4475af';
export const INVENTORY_SHA256 =
  'ab9313bf48f0012e522268f8085ec582bc94bfad2e5d6c71c4567a05de1fa22c';
export const MIGRATIONS = [
  '1797120000000_foundation',
  '1797120000001_inventory',
  '1797120000002_shopping',
  '1797120000003_catalog',
] as const;
export const SHOPPING_SHA256 =
  'b63245a92b8f55ec950c2defd2f70609da11b95800611216b55c77666911a454';
export function schemaDigest(version: 1 | 2 | 3 | 4): string {
  return version === 1
    ? SCHEMA_SHA256
    : version === 2
      ? INVENTORY_SHA256
      : version === 3
        ? SHOPPING_SHA256
        : CATALOG_SHA256;
}

export const CATALOG_SHA256 =
  '03fb430b900a23f28236e492d0225cca25257b1ef129215cc0441a4c8eb3a845';
