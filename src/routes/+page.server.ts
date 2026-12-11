import { inventory } from '#lib/server/workflows.js';
import { config } from '#lib/server/config.js';
import { logLevel, operationFailed } from '#lib/server/logging.js';
import { householdDay } from '#lib/stock-view.js';
export const load = async () => {
  const timezone = config().timezone;
  const settings = {
    timezone,
    today: householdDay(Date.now(), timezone),
    logLevel: logLevel(),
  };
  try {
    return { ...(await inventory()), loadError: '', ...settings };
  } catch {
    operationFailed();
    return {
      stock: [],
      units: [],
      locations: [],
      batches: [],
      batchError: '',
      ...settings,
      loadError:
        'Bestand konnte nicht geladen werden. Grocy-Verbindung prüfen.',
    };
  }
};
