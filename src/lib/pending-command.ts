import {
  clientIdentity,
  identityValid,
  privateKey,
  invalidateIdentity,
} from './identity-client.js';
export type Reference = {
  protocol: 1;
  commandId: string;
  epoch: string;
  action: string;
};
export type ClientCommand = Reference & { payload: unknown };
export class PendingCommand extends Error {}
export async function api(path: string, body?: unknown) {
  const identity = clientIdentity();
  if (!identityValid() || !identity)
    throw new PendingCommand('Sitzung wurde beendet. Bitte anmelden.');
  const response = await fetch(
    `/api/standalone/${path}`,
    body === undefined
      ? { headers: { 'X-GrocyFlow-Context': identity.context } }
      : {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': identity.csrf,
            'X-GrocyFlow-Context': identity.context,
            'X-GrocyFlow-Protocol': '2',
          },
          body: JSON.stringify(body),
        },
  );
  if (
    [401, 403].includes(response.status) ||
    response.headers.get('X-GrocyFlow-Context') !== identity.context ||
    clientIdentity()?.context !== identity.context ||
    !identityValid()
  ) {
    invalidateIdentity();
    throw new PendingCommand(
      'Sitzung geändert. Offene Vorgänge werden nicht erneut gebucht.',
    );
  }
  const result = await response.json();
  if (!response.ok && !['rejected', 'stale_epoch'].includes(result.status))
    throw new Error(result.message ?? 'Verbindung fehlgeschlagen');
  return result;
}
let epoch = '';
export function setPendingEpoch(value: string) {
  epoch = value;
  if (typeof sessionStorage !== 'undefined' && clientIdentity()) {
    try {
      const key = storage();
      if (sessionStorage.getItem(key) === null)
        sessionStorage.setItem(key, '[]');
    } catch {
      /* openScan/remember fail before any mutation when storage is unavailable. */
    }
  }
}
const storage = () => privateKey('pending-v1:' + epoch);
export function pendingReferences(): Reference[] {
  try {
    const p = JSON.parse(sessionStorage.getItem(storage()) ?? '[]');
    return Array.isArray(p)
      ? p
          .filter(
            (v) =>
              v &&
              v.protocol === 1 &&
              typeof v.commandId === 'string' &&
              typeof v.epoch === 'string' &&
              typeof v.action === 'string',
          )
          .slice(0, 8)
      : [];
  } catch {
    return [];
  }
}
export function remember(reference: Reference, remove = false) {
  const refs = pendingReferences().filter(
    (r) => r.commandId !== reference.commandId,
  );
  if (!remove) refs.push(reference);
  sessionStorage.setItem(storage(), JSON.stringify(refs));
}
export async function send(command: ClientCommand) {
  const reference = {
    protocol: command.protocol,
    commandId: command.commandId,
    epoch: command.epoch,
    action: command.action,
  };
  remember(reference);
  let result;
  try {
    result = await api('command', command);
  } catch {
    result = { status: 'unknown' };
  }
  if (result.status === 'unknown') {
    for (let i = 0; i < 3; i++) {
      try {
        result = await api('receipt', reference);
        if (result.status !== 'unknown') break;
      } catch {
        /* Preserve unknown. */
      }
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  if (result.status === 'confirmed') {
    try {
      remember(reference, true);
    } catch {
      /* A confirmed commit must remain success. */
    }
    return result.receipt;
  }
  if (result.status === 'rejected' || result.status === 'cancelled') {
    remember(reference, true);
    throw new Error(result.message ?? 'Vorgang wurde nicht gebucht.');
  }
  throw new PendingCommand(
    'Buchungsstatus offen. Keine neue Buchung starten; bitte abgleichen.',
  );
}
export async function recover(reference: Reference, cancel = false) {
  const result = await api(cancel ? 'cancel' : 'receipt', reference);
  if (result.status === 'confirmed' || result.status === 'cancelled')
    remember(reference, true);
  if (result.status === 'stale_epoch' && cancel) remember(reference, true);
  return result;
}
