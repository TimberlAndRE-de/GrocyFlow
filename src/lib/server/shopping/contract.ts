import { Quantity, type ExactJSON } from '../../standalone/quantity.ts';
import {
  id,
  uuid,
  object,
  InventoryError,
  type ConversionEvidence,
} from '../inventory/contract.ts';
export type ShoppingCommand = {
  protocol: 1;
  commandId: string;
  epoch: string;
} & (
  | {
      action: 'type.create';
      payload: { name: string; unitId: string; minimum: string };
    }
  | {
      action: 'type.minimum';
      payload: { typeId: string; version: string; minimum: string };
    }
  | {
      action: 'type.assign';
      payload: {
        productId: string;
        productVersion: string;
        typeId: string | null;
        typeVersion?: string;
        ownerConfirmed: true;
        conversion?: ConversionEvidence;
      };
    }
  | {
      action: 'shopping.demand';
      payload: {
        typeId: string;
        typeVersion: string;
        entryVersion: string | null;
        amount: ExactJSON;
        packages: string;
      };
    }
  | { action: 'shopping.text'; payload: { text: string } }
  | {
      action: 'shopping.check';
      payload: { entryId: string; version: string; done: boolean };
    }
  | {
      action: 'shopping.finish';
      payload: { entries: { entryId: string; version: string }[] };
    }
);
export type ShoppingReceipt = {
  protocol: 1;
  commandId: string;
  epoch: string;
  action: ShoppingCommand['action'];
  result: Record<string, unknown>;
};
export function label(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.length > 200 ||
    !value.trim() ||
    Array.from(value).some(
      (c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127,
    )
  )
    throw new InventoryError('invalid');
  return value;
}
function minimum(value: unknown): string {
  try {
    if (typeof value !== 'string') throw Error();
    return Quantity.decimal(value).nonnegative().toDecimal();
  } catch {
    throw new InventoryError(
      'invalid',
      'Mindestbestand: Bitte eine gültige Menge ab 0 eingeben.',
    );
  }
}
export function normalizeShopping(value: unknown): ShoppingCommand {
  try {
    object(value, ['protocol', 'commandId', 'epoch', 'action', 'payload']);
    if (value.protocol !== 1) throw new InventoryError('invalid');
    const base = {
        protocol: 1 as const,
        commandId: uuid(value.commandId),
        epoch: uuid(value.epoch),
      },
      p = value.payload;
    switch (value.action) {
      case 'type.create':
        object(p, ['name', 'unitId', 'minimum']);
        return {
          ...base,
          action: value.action,
          payload: {
            name: label(p.name),
            unitId: id(p.unitId),
            minimum: minimum(p.minimum ?? '0'),
          },
        };
      case 'type.minimum':
        object(p, ['typeId', 'version', 'minimum']);
        return {
          ...base,
          action: value.action,
          payload: {
            typeId: id(p.typeId),
            version: id(p.version),
            minimum: minimum(p.minimum),
          },
        };
      case 'type.assign': {
        object(p, [
          'productId',
          'productVersion',
          'typeId',
          'typeVersion',
          'ownerConfirmed',
          'conversion',
        ]);
        if (p.ownerConfirmed !== true) throw new InventoryError('invalid');
        const payload: Extract<
          ShoppingCommand,
          { action: 'type.assign' }
        >['payload'] = {
          productId: id(p.productId),
          productVersion: id(p.productVersion),
          typeId: p.typeId === null ? null : id(p.typeId),
          ownerConfirmed: true,
        };
        if (payload.typeId) payload.typeVersion = id(p.typeVersion);
        else if (p.typeVersion !== undefined || p.conversion !== undefined)
          throw new InventoryError('invalid');
        if (p.conversion !== undefined) {
          object(p.conversion, ['fromUnitId', 'toUnitId', 'factor']);
          object(p.conversion.factor, ['numerator', 'denominator']);
          const factor = Quantity.fromJSON(p.conversion.factor as ExactJSON);
          if (factor.numerator <= 0n) throw new InventoryError('invalid');
          payload.conversion = {
            fromUnitId: id(p.conversion.fromUnitId),
            toUnitId: id(p.conversion.toUnitId),
            factor: factor.toJSON(),
          };
        }
        return { ...base, action: value.action, payload };
      }
      case 'shopping.demand': {
        object(p, [
          'typeId',
          'typeVersion',
          'entryVersion',
          'amount',
          'packages',
        ]);
        object(p.amount, ['numerator', 'denominator']);
        const amount = Quantity.fromJSON(p.amount as ExactJSON).nonnegative();
        if (
          typeof p.packages !== 'string' ||
          !/^(0|[1-9][0-9]{0,4})$/.test(p.packages) ||
          BigInt(p.packages) > 10000n
        )
          throw new InventoryError('invalid');
        return {
          ...base,
          action: value.action,
          payload: {
            typeId: id(p.typeId),
            typeVersion: id(p.typeVersion),
            entryVersion: p.entryVersion === null ? null : id(p.entryVersion),
            amount: amount.toJSON(),
            packages: p.packages,
          },
        };
      }
      case 'shopping.text':
        object(p, ['text']);
        return {
          ...base,
          action: value.action,
          payload: { text: label(p.text) },
        };
      case 'shopping.check':
        object(p, ['entryId', 'version', 'done']);
        if (typeof p.done !== 'boolean') throw new InventoryError('invalid');
        return {
          ...base,
          action: value.action,
          payload: {
            entryId: id(p.entryId),
            version: id(p.version),
            done: p.done,
          },
        };
      case 'shopping.finish': {
        object(p, ['entries']);
        if (
          !Array.isArray(p.entries) ||
          !p.entries.length ||
          p.entries.length > 256
        )
          throw new InventoryError('invalid');
        const entries = p.entries
          .map((v) => {
            object(v, ['entryId', 'version']);
            return { entryId: id(v.entryId), version: id(v.version) };
          })
          .sort((a, b) => (BigInt(a.entryId) < BigInt(b.entryId) ? -1 : 1));
        if (new Set(entries.map((e) => e.entryId)).size !== entries.length)
          throw new InventoryError('invalid');
        return { ...base, action: value.action, payload: { entries } };
      }
    }
    throw new InventoryError('invalid');
  } catch (e) {
    if (e instanceof InventoryError) throw e;
    throw new InventoryError('invalid');
  }
}
