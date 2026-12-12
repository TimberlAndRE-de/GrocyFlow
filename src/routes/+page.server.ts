import { shopping, publicShopping } from '#lib/server/shopping.js';
import { serialize } from '#lib/server/journal.js';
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
  let shop = {
    types: [] as import('#lib/v03.js').TypedProduct[],
    items: [] as import('#lib/server/shopping.js').ShoppingItem[],
    pending: [] as string[],
    invalid: [] as string[],
    revision: '',
  };
  let shoppingError = '';
  try {
    shop = await serialize(async () => publicShopping(await shopping()));
  } catch {
    shoppingError =
      'Einkaufsliste nicht verfügbar. Serverkonfiguration oder offene Vorgänge prüfen.';
  }
  try {
    return {
      shopping: shop,
      shoppingError,
      ...(await inventory()),
      loadError: '',
      ...settings,
    };
  } catch {
    operationFailed();
    return {
      shopping: shop,
      shoppingError,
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
