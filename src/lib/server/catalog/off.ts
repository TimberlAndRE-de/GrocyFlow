import appPackage from '../../../../package.json' with { type: 'json' };
import { parse, isLosslessNumber } from 'lossless-json';
import { Quantity as Q } from '../../standalone/quantity.ts';
export type Datum = {
  state: 'value' | 'missing' | 'unknown' | 'not_applicable' | 'absent';
  value?: unknown;
};
export type Profile = {
  name: Datum;
  generic: Datum;
  brands: Datum;
  packaging: Datum;
  ingredients: Datum;
  allergens: Datum;
  nutrition: Datum;
  nutritionBasis: Datum;
  nutritionPreparedBasis: Datum;
  nutriscore: Datum;
  categories: string[];
};
export type PackageProposal =
  | { amount: string; unit: 'g' | 'ml'; reason: string }
  | { reason: string; amount?: undefined; unit?: undefined };
export type OffEvidence = {
  code: string;
  raw: string;
  profile: Profile;
  package: PackageProposal;
  image: string | null;
  source: string;
  retrievedAt: string;
};
export class OffUnavailable extends Error {
  constructor() {
    super(
      'Open Food Facts derzeit nicht verfügbar. Manuelle Angaben bleiben möglich.',
    );
  }
}
export async function boundedBody(
  response: Response,
  limit: number,
): Promise<Buffer> {
  const length = response.headers.get('content-length');
  if (length && (!/^\d+$/.test(length) || BigInt(length) > BigInt(limit)))
    throw new OffUnavailable();
  const reader = response.body?.getReader();
  if (!reader) throw new OffUnavailable();
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) throw new OffUnavailable();
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  } catch (e) {
    await reader.cancel().catch(() => {});
    throw e;
  } finally {
    reader.releaseLock();
  }
}
function text(value: unknown, limit = 20000): string | null {
  return typeof value === 'string' && value.length <= limit ? value : null;
}
function plain(value: unknown): Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    isLosslessNumber(value)
  )
    throw new OffUnavailable();
  return value as Record<string, unknown>;
}
function datum(p: Record<string, unknown>, key: string): Datum {
  if (!Object.hasOwn(p, key)) return { state: 'missing' };
  const v = p[key];
  if (v === null || v === '' || v === 'unknown') return { state: 'unknown' };
  if (v === 'not-applicable' || v === 'not_applicable')
    return { state: 'not_applicable' };
  if (v === 'none' || v === 'en:none' || v === false)
    return { state: 'absent' };
  if (typeof v === 'string' && v.length <= 20000)
    return { state: 'value', value: v };
  if (
    Array.isArray(v) &&
    v.length <= 100 &&
    v.every((x) => typeof x === 'string' && x.length <= 200)
  )
    return v.length ? { state: 'value', value: v } : { state: 'unknown' };
  if (v && typeof v === 'object') {
    const json = JSON.stringify(v, (_k, x) =>
      isLosslessNumber(x) ? x.value : x,
    );
    if (json.length <= 65536)
      return { state: 'value', value: JSON.parse(json) };
  }
  return { state: 'unknown' };
}
function physical(
  amount: string,
  unit: string,
): { amount: string; unit: 'g' | 'ml' } {
  const q = Q.decimal(amount).nonnegative();
  if (q.numerator === 0n) throw new Error();
  if (unit === 'kg' || unit === 'l')
    return {
      amount: q.multiply(new Q(1000n)).toDecimal(),
      unit: unit === 'kg' ? ('g' as const) : ('ml' as const),
    };
  if (unit === 'g' || unit === 'ml') return { amount: q.toDecimal(), unit };
  throw new Error();
}
export function packageEvidence(p: Record<string, unknown>): PackageProposal {
  try {
    const label = text(p.quantity, 200),
      match = label
        ?.trim()
        .toLowerCase()
        .replaceAll(',', '.')
        .match(/^(?:(\d+)\s*[x×]\s*)?(\d+(?:\.\d+)?)\s*(kg|g|ml|l)$/);
    const parsed = match
      ? physical(
          Q.decimal(match[2])
            .multiply(Q.decimal(match[1] ?? '1'))
            .toDecimal(),
          match[3],
        )
      : null;
    const numeric = isLosslessNumber(p.product_quantity)
      ? p.product_quantity.value
      : typeof p.product_quantity === 'string'
        ? p.product_quantity
        : null;
    const supplied =
      numeric && typeof p.product_quantity_unit === 'string'
        ? physical(numeric, p.product_quantity_unit.toLowerCase())
        : null;
    if (label && !parsed)
      return {
        reason: 'Packungsangabe ist nicht eindeutig. Bitte Inhalt bestätigen.',
      };
    if (
      parsed &&
      supplied &&
      (parsed.unit !== supplied.unit || parsed.amount !== supplied.amount)
    )
      return {
        reason: 'Widersprüchliche Packungsangaben. Bitte Inhalt bestätigen.',
      };
    const result = parsed ?? supplied;
    return result
      ? {
          ...result,
          reason: match?.[1]
            ? 'Multipack, Gesamtinhalt'
            : 'Packungsinhalt aus OFF; bei Einlagerung bestätigen',
        }
      : { reason: 'Packungsinhalt fehlt. Bitte manuell angeben.' };
  } catch {
    return {
      reason: 'Packungsinhalt oder Umrechnung unklar. Bitte manuell angeben.',
    };
  }
}
export function normalizeOff(code: string, raw: string): OffEvidence | null {
  const root = plain(parse(raw));
  if (root.status === 'failure') return null;
  if (root.status !== 'success') throw new OffUnavailable();
  const p = plain(root.product);
  if (p.code !== code) throw new OffUnavailable();
  let nodes = 0;
  const visit = (v: unknown, depth: number) => {
    if (++nodes > 20000 || depth > 30) throw new OffUnavailable();
    if (isLosslessNumber(v)) {
      const exponent = v.value.match(/[eE]([+-]?\d+)$/)?.[1];
      if (
        v.value.length > 256 ||
        (exponent && Math.abs(Number(exponent)) > 1000)
      )
        throw new OffUnavailable();
    }
    if (v && typeof v === 'object' && !isLosslessNumber(v))
      for (const x of Object.values(v)) visit(x, depth + 1);
  };
  visit(p, 0);
  const categories = Array.isArray(p.categories_tags)
    ? p.categories_tags
        .filter(
          (x): x is string =>
            typeof x === 'string' && /^[a-z]{2}:[\p{L}\p{N}-]{1,120}$/u.test(x),
        )
        .slice(0, 100)
    : [];
  return {
    code,
    raw,
    profile: {
      name: datum(p, 'product_name'),
      generic: datum(p, 'generic_name'),
      brands: datum(p, 'brands'),
      packaging: datum(p, 'packaging'),
      ingredients: datum(p, 'ingredients_text'),
      allergens: datum(p, 'allergens'),
      nutrition: datum(
        p,
        Object.hasOwn(p, 'nutriments') ? 'nutriments' : 'nutrition',
      ),
      nutritionBasis: datum(p, 'nutrition_data_per'),
      nutritionPreparedBasis: datum(p, 'nutrition_data_prepared_per'),
      nutriscore: datum(p, 'nutriscore_grade'),
      categories,
    },
    package: packageEvidence(p),
    image: text(p.image_front_url, 2048),
    source: `https://world.openfoodfacts.org/product/${encodeURIComponent(code)}`,
    retrievedAt: new Date().toISOString(),
  };
}
export type OffResult =
  'found' | 'not_found' | 'timeout' | 'rate_limited' | 'error';
export type OffReport = (result: OffResult, status?: number) => void;
export function failureResult(e: unknown, status?: number): OffResult {
  if (status === 429) return 'rate_limited';
  if (status === 404) return 'not_found';
  return e instanceof Error && ['TimeoutError', 'AbortError'].includes(e.name)
    ? 'timeout'
    : 'error';
}
export class OffClient {
  private times: number[] = [];
  private request: typeof fetch;
  constructor(request: typeof fetch = fetch) {
    this.request = request;
  }
  async lookup(code: string, report?: OffReport): Promise<OffEvidence | null> {
    if (!/^\d{8,14}$/.test(code)) return null;
    const now = Date.now();
    this.times = this.times.filter((t) => now - t < 60000);
    if (this.times.length >= 15) {
      report?.('rate_limited');
      throw new OffUnavailable();
    }
    let status: number | undefined;
    this.times.push(now);
    try {
      const response = await this.request(
        `https://world.openfoodfacts.org/api/v3.6/product/${encodeURIComponent(code)}.json`,
        {
          redirect: 'error',
          signal: AbortSignal.timeout(8000),
          headers: {
            'User-Agent': `GrocyFlow/${appPackage.version} (https://github.com/TimberlAndRE-de/GrocyFlow)`,
            Accept: 'application/json',
          },
        },
      );
      status = response.status;
      if (status === 404) {
        report?.('not_found', status);
        return null;
      }
      if (
        !response.ok ||
        !/^application\/json(?:;|$)/i.test(
          response.headers.get('content-type') ?? '',
        )
      )
        throw new OffUnavailable();
      const evidence = normalizeOff(
        code,
        new TextDecoder('utf-8', { fatal: true }).decode(
          await boundedBody(response, 1048576),
        ),
      );
      report?.(evidence ? 'found' : 'not_found', status);
      return evidence;
    } catch (e) {
      report?.(failureResult(e, status), status);
      throw new OffUnavailable();
    }
  }
}
