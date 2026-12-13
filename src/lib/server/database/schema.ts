// Canonical LF migration SQL digest.
export const SCHEMA_SHA256 =
  'e725095691844c453541de935d086b946feeabf0ef435bca68cd1fe5ed4475af';
export const INVENTORY_SHA256 =
  'a02bd5b75debb4738308bcae59744fc8e853e7ea0f1fe5675ca6fb018caaab18';
export const MIGRATIONS = [
  '1797120000000_foundation',
  '1797120000001_inventory',
] as const;
export function schemaDigest(version: 1 | 2): string {
  return version === 1 ? SCHEMA_SHA256 : INVENTORY_SHA256;
}
