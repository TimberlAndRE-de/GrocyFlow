export type ClientIdentity = {
  userId: string;
  username: string;
  displayName?: string;
  role: string;
  context: string;
  instance: string;
  csrf: string;
};
let identity: ClientIdentity | null = null;
let invalid = false;
export const clientIdentity = () => identity;
export const identityValid = () => !invalid;
export function privateKey(name: string) {
  if (!identity) throw Error('Sitzung fehlt');
  return `grocyflow:${identity.instance}:${identity.userId}:${name}`;
}
export function configureIdentity(next: ClientIdentity | null) {
  identity = next;
  invalid = false;
}
export function invalidateIdentity() {
  if (invalid) return;
  invalid = true;
  window.dispatchEvent(new Event('grocyflow:identity-invalid'));
}
/** No private records in the shared marker. Changes fence old tabs synchronously. */
export function watchIdentity() {
  const marker = 'grocyflow-active-context';
  if (!identity) {
    try {
      localStorage.setItem(marker, 'signed-out');
    } catch {
      /* Login remains accessible. */
    }
    return () => {};
  }
  const context = identity.context;
  try {
    localStorage.setItem(marker, context);
  } catch {
    invalidateIdentity();
    return () => {};
  }
  const check = () => {
    try {
      if (localStorage.getItem(marker) !== context) invalidateIdentity();
    } catch {
      invalidateIdentity();
    }
  };
  const storage = (event: StorageEvent) => {
    if (event.key === marker) check();
  };
  window.addEventListener('storage', storage);
  window.addEventListener('focus', check);
  window.addEventListener('pageshow', check);
  document.addEventListener('visibilitychange', check);
  return () => {
    window.removeEventListener('storage', storage);
    window.removeEventListener('focus', check);
    window.removeEventListener('pageshow', check);
    document.removeEventListener('visibilitychange', check);
  };
}
