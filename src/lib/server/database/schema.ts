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
  '1797120000004_experience',
  '1797120000005_identity',
  '1797120000006_profiles',
  '1797120000007_activity',
  '1797120000008_mail',
] as const;
export const SHOPPING_SHA256 =
  'b63245a92b8f55ec950c2defd2f70609da11b95800611216b55c77666911a454';
export function schemaDigest(
  version: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9,
): string {
  return version === 1
    ? SCHEMA_SHA256
    : version === 2
      ? INVENTORY_SHA256
      : version === 3
        ? SHOPPING_SHA256
        : version === 4
          ? CATALOG_SHA256
          : version === 5
            ? EXPERIENCE_SHA256
            : version === 6
              ? IDENTITY_SHA256
              : version === 7
                ? PROFILES_SHA256
                : version === 8
                  ? ACTIVITY_SHA256
                  : MAIL_SHA256;
}

export const CATALOG_SHA256 =
  '03fb430b900a23f28236e492d0225cca25257b1ef129215cc0441a4c8eb3a845';

export const EXPERIENCE_SHA256 =
  'db8bfe95b893e4742a8aae0398edb1cd240860a061eb70a8238e4a8417d5293b';

export const IDENTITY_SHA256 =
  '62f879c5776e6656280aeb8bb5bd83477bcd6dff4cbc931f193081b9a80e55c6';

export const PROFILES_SHA256 =
  'e0a4466c3ae6884b066c383e9128f2669fa4899f5f53bb1640b10360d142b08b';

export const ACTIVITY_SHA256 =
  'bdc3f7ef6ab5ae776fc74509a16620af881f07c61572cb1a749a1c506f97cdfe';

export const MAIL_SHA256 =
  '8618e6781649712b00d95d2819c80034abb26cebf6fe1179b87ac5cd6bda1b74';
