import { tracked } from './journal';
import { upstream, isTimeout, step } from './logging';
import { config } from './config';
export class GrocyError extends Error {
  constructor(
    public status: number,
    public detail: string,
    public ambiguous = false,
    public timedOut = false,
    public failureKind?: 'transport' | 'http' | 'body',
  ) {
    super(
      ambiguous
        ? 'Buchungsergebnis unklar. Bestand in Grocy prüfen; nicht erneut buchen.'
        : 'Grocy-Anfrage fehlgeschlagen.',
    );
  }
}
export async function grocy<T>(
  path: string,
  method = 'GET',
  body?: unknown,
  raw = false,
): Promise<T> {
  return tracked<T>(rawGrocy, path, method, body, raw);
}
export async function rawGrocy<T>(
  path: string,
  method = 'GET',
  body?: unknown,
  raw = false,
  purpose?: 'journal',
): Promise<T> {
  const execute = () =>
    upstream('grocy', path, method, async (request) => {
      const c = config();
      const write = method !== 'GET';
      let response: Response;
      try {
        response = await request(`${c.url}/api/${path}`, {
          method,
          headers: {
            'GROCY-API-KEY': c.key,
            ...(body !== undefined
              ? { 'Content-Type': raw ? 'image/jpeg' : 'application/json' }
              : {}),
          },
          body:
            body === undefined
              ? undefined
              : raw
                ? (body as Uint8Array<ArrayBuffer>)
                : JSON.stringify(body),
          signal: AbortSignal.timeout(15000),
          redirect: 'error',
        });
      } catch (e) {
        throw new GrocyError(502, '', write, isTimeout(e), 'transport');
      }
      if (!response.ok) {
        let detail = '';
        try {
          detail = (await response.text()).slice(0, 2000);
        } catch {
          /* Status still proves rejection; keep errors free of upstream secrets. */
        }
        throw new GrocyError(
          response.status,
          detail,
          write && response.status >= 500,
          false,
          'http',
        );
      }
      if (response.status === 204) return undefined as T;
      try {
        return (await response.json()) as T;
      } catch (e) {
        throw new GrocyError(502, '', write, isTimeout(e), 'body');
      }
    });
  return purpose === 'journal' ? step('journal.append', execute) : execute();
}
export function unknownBarcode(error: unknown) {
  if (!(error instanceof GrocyError) || error.status !== 400) return false;
  try {
    const data = JSON.parse(error.detail);
    return (
      typeof data.error_message === 'string' &&
      /^No product with barcode .+ found\.?$/.test(data.error_message)
    );
  } catch {
    return false;
  }
}
export async function picture(filename: string): Promise<Response> {
  const c = config();
  const encoded = Buffer.from(filename).toString('base64');
  return upstream(
    'grocy',
    `files/productpictures/${encodeURIComponent(encoded)}`,
    'GET',
    (request) =>
      request(
        `${c.url}/api/files/productpictures/${encodeURIComponent(encoded)}`,
        {
          headers: { 'GROCY-API-KEY': c.key },
          redirect: 'error',
          signal: AbortSignal.timeout(10000),
        },
      ),
    'headers',
  );
}
