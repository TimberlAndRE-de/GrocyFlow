export const load = async () => {
  if (import.meta.env.MODE === 'rc3-reference')
    return (await import('#lib/server/reference/page.js')).load();
  try {
    return {
      ...(await (await import('#lib/server/standalone.js')).initialView()),
      loadError: '',
    };
  } catch {
    return {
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
