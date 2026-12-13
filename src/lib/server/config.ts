import * as env from '$app/env/private';
export function config() {
  const {
    GROCY_URL,
    GROCY_API_KEY,
    GROCYFLOW_PASSWORD,
    GROCYFLOW_SESSION_SECRET,
  } = env;
  if (
    !GROCY_URL ||
    !GROCY_API_KEY ||
    !GROCYFLOW_PASSWORD ||
    !GROCYFLOW_SESSION_SECRET ||
    GROCYFLOW_SESSION_SECRET.length < 32
  )
    throw new Error('Serverkonfiguration unvollständig.');
  const url = new URL(GROCY_URL);
  const timezone = env.GROCYFLOW_TIMEZONE || 'Europe/Berlin';
  try {
    new Intl.DateTimeFormat('de-DE', { timeZone: timezone }).format();
  } catch {
    throw new Error('Ungültige Haushaltszeitzone.');
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error('Ungültige Grocy-URL.');
  return {
    url: GROCY_URL.replace(/\/$/, ''),
    key: GROCY_API_KEY,
    password: GROCYFLOW_PASSWORD,
    secret: GROCYFLOW_SESSION_SECRET,
    timezone,
    metadataSecret: env.GROCYFLOW_METADATA_SECRET || '',
    listId: env.GROCYFLOW_SHOPPING_LIST_ID || '',
    exclusive: env.GROCYFLOW_EXCLUSIVE_WRITER === 'true',
  };
}
