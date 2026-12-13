/** Authoritative values never pass through Number. JSON uses decimal integer strings. */
export const MAX_INPUT = 10n ** 9n;
export const MAX_TOTAL = 10n ** 12n;
export const MAX_COMPONENT = 10n ** 60n - 1n;
export const MAX_SCALE = 30;
export type ExactJSON = { numerator: string; denominator: string };
const integer = /^-?(0|[1-9][0-9]*)$/;
function gcd(a: bigint, b: bigint): bigint {
  a = a < 0n ? -a : a;
  while (b) [a, b] = [b, a % b];
  return a;
}
export class Quantity {
  readonly numerator: bigint;
  readonly denominator: bigint;
  constructor(numerator: bigint, denominator = 1n) {
    if (denominator <= 0n)
      throw new RangeError('Positive denominator required');
    const divisor = gcd(numerator, denominator);
    this.numerator = numerator / divisor;
    this.denominator = denominator / divisor;
    if (
      this.numerator < -MAX_COMPONENT ||
      this.numerator > MAX_COMPONENT ||
      this.denominator > MAX_COMPONENT ||
      this.numerator > MAX_TOTAL * this.denominator ||
      this.numerator < -MAX_TOTAL * this.denominator
    )
      throw new RangeError('Exact quantity overflow');
    Object.freeze(this);
  }
  static decimal(text: string, input = true): Quantity {
    if (
      typeof text !== 'string' ||
      text.length > 80 ||
      !/^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/.test(text)
    )
      throw new TypeError('Canonical decimal string required');
    const scale = text.split('.')[1]?.length ?? 0;
    if (scale > MAX_SCALE) throw new RangeError('Decimal scale exceeded');
    const result = new Quantity(
      BigInt(text.replace('.', '')),
      10n ** BigInt(scale),
    );
    if (
      input &&
      (result.numerator > MAX_INPUT * result.denominator ||
        result.numerator < -MAX_INPUT * result.denominator)
    )
      throw new RangeError('Input quantity exceeded');
    return result;
  }
  static fromJSON(value: ExactJSON): Quantity {
    if (
      !value ||
      typeof value.numerator !== 'string' ||
      typeof value.denominator !== 'string' ||
      value.numerator.length > 61 ||
      value.denominator.length > 60 ||
      !integer.test(value.numerator) ||
      !integer.test(value.denominator)
    )
      throw new TypeError('Exact integer strings required');
    return new Quantity(BigInt(value.numerator), BigInt(value.denominator));
  }
  add(other: Quantity): Quantity {
    return new Quantity(
      this.numerator * other.denominator + other.numerator * this.denominator,
      this.denominator * other.denominator,
    );
  }
  subtract(other: Quantity): Quantity {
    return this.add(new Quantity(-other.numerator, other.denominator));
  }
  multiply(other: Quantity): Quantity {
    return new Quantity(
      this.numerator * other.numerator,
      this.denominator * other.denominator,
    );
  }
  divide(other: Quantity): Quantity {
    if (other.numerator === 0n) throw new RangeError('Division by zero');
    const sign = other.numerator < 0n ? -1n : 1n;
    return new Quantity(
      this.numerator * other.denominator * sign,
      this.denominator * other.numerator * sign,
    );
  }
  compare(other: Quantity): -1 | 0 | 1 {
    const delta =
      this.numerator * other.denominator - other.numerator * this.denominator;
    return delta < 0n ? -1 : delta > 0n ? 1 : 0;
  }
  nonnegative(): this {
    if (this.numerator < 0n) throw new RangeError('Negative physical quantity');
    return this;
  }
  /** Reject recurring or over-scale results rather than rounding physical balances. */
  toDecimal(): string {
    let d = this.denominator,
      twos = 0,
      fives = 0;
    while (d % 2n === 0n) {
      d /= 2n;
      twos++;
    }
    while (d % 5n === 0n) {
      d /= 5n;
      fives++;
    }
    const scale = Math.max(twos, fives);
    if (d !== 1n || scale > MAX_SCALE)
      throw new RangeError('Not a supported physical decimal');
    const scaled = this.numerator * (10n ** BigInt(scale) / this.denominator);
    const negative = scaled < 0n;
    const digits = (negative ? -scaled : scaled)
      .toString()
      .padStart(scale + 1, '0');
    const result = scale
      ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}`
          .replace(/0+$/, '')
          .replace(/\.$/, '')
      : digits;
    return `${negative ? '-' : ''}${result}`;
  }
  toJSON(): ExactJSON {
    return {
      numerator: this.numerator.toString(),
      denominator: this.denominator.toString(),
    };
  }
}
export type Unit = {
  id: string;
  dimension: 'mass' | 'volume' | 'count';
  canonicalScale?: Quantity;
};
export type ProductConversion = {
  productId: string;
  from: string;
  to: string;
  factor: Quantity;
};
/** Count units have no global scale: even Stück/Packung require a product mapping. */
export function convert(
  value: Quantity,
  from: Unit,
  to: Unit,
  productId: string,
  mappings: readonly ProductConversion[],
): Quantity {
  value.nonnegative();
  if (
    from.dimension !== to.dimension &&
    from.dimension !== 'count' &&
    to.dimension !== 'count'
  )
    throw new RangeError('Incompatible physical dimensions');
  if (from.id === to.id) return value;
  const found = mappings.filter(
    (m) =>
      m.productId === productId &&
      ((m.from === from.id && m.to === to.id) ||
        (m.from === to.id && m.to === from.id)),
  );
  if (found.length > 1) throw new RangeError('Ambiguous conversion');
  if (found.length) {
    const m = found[0];
    if (m.factor.numerator <= 0n)
      throw new RangeError('Invalid conversion factor');
    return m.from === from.id
      ? value.multiply(m.factor)
      : value.divide(m.factor);
  }
  if (
    from.dimension !== to.dimension ||
    from.dimension === 'count' ||
    !from.canonicalScale ||
    !to.canonicalScale ||
    from.canonicalScale.numerator <= 0n ||
    to.canonicalScale.numerator <= 0n
  )
    throw new RangeError('Missing compatible conversion');
  return value.multiply(from.canonicalScale).divide(to.canonicalScale);
}
