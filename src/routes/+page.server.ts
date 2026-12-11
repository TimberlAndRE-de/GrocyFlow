import { inventory } from '#lib/server/workflows.js';
export const load = async () => {
  try {
    return { ...(await inventory()), loadError: '' };
  } catch {
    return {
      stock: [],
      units: [],
      locations: [],
      loadError:
        'Bestand konnte nicht geladen werden. Grocy-Verbindung prüfen.',
    };
  }
};
