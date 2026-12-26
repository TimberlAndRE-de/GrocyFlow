import { env } from '$env/dynamic/private';
export const load = async ({
  locals,
}: import('./$types').PageServerLoadEvent) => {
  if (import.meta.env.MODE === 'rc3-reference')
    return (await import('#lib/server/reference/page.js')).load();
  try {
    return {
      ...(await (await import('#lib/server/standalone.js')).initialView()),
      householdName: locals.actor ? env.GF_HOUSEHOLD_NAME?.trim() : undefined,
      identity: locals.actor
        ? {
            userId: locals.actor.userId,
            username: locals.actor.username,
            displayName: locals.actor.displayName ?? locals.actor.username,
            role: locals.actor.role,
            context: locals.actor.context,
            instance: locals.actor.instance,
            csrf: locals.csrf,
          }
        : null,
      loadError: '',
    };
  } catch {
    return {
      identity: null,
      products: [],
      planningDay: '',
      batches: [],
      categories: [],
      shopping: { items: [], reviewTypes: [] },
      types: [],
      units: [],
      locations: [],
      mini: '',
      epoch: '',
      experience: undefined,
      timezone: 'Europe/Berlin',
      loadError:
        'Standalone-Datenbank nicht verfügbar. Konfiguration und Migration prüfen.',
    };
  }
};
