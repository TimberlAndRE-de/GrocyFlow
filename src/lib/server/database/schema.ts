// Canonical LF migration SQL digest.
export const SCHEMA_SHA256 =
  'e725095691844c453541de935d086b946feeabf0ef435bca68cd1fe5ed4475af';
export const INVENTORY_SHA256 =
  'ab9313bf48f0012e522268f8085ec582bc94bfad2e5d6c71c4567a05de1fa22c';
export const MIGRATIONS = [
  '1797120000000_foundation',
  '1797120000001_inventory',
  '1797120000002_shopping',
] as const;
export const SHOPPING_SHA256 =
  'f2400ae6fc4d43ff5bb9b73ff16cf2785af8dafb6ee131394bd20ce4c52b47df';
export function schemaDigest(version: 1 | 2 | 3): string {
  return version === 1
    ? SCHEMA_SHA256
    : version === 2
      ? INVENTORY_SHA256
      : SHOPPING_SHA256;
}
