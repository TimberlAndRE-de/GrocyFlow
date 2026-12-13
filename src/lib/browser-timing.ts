export type BrowserOperation =
  | 'barcode.lookup'
  | 'stock.add'
  | 'stock.consume'
  | 'product.create'
  | 'stock.refresh';
let active:
  { id: string; correlations: Set<string>; failed?: boolean } | undefined;
export function browserRequestTiming(
  operation: BrowserOperation | 'request',
  start: number,
  status: number | undefined,
  correlation: string | null,
  enabled: boolean,
  outcome: 'success' | 'failure',
) {
  if (outcome === 'failure' && active) active.failed = true;
  if (correlation && /^[a-f0-9-]{36}$/.test(correlation))
    active?.correlations.add(correlation);
  if (!enabled) return;
  try {
    console.debug(
      JSON.stringify({
        event: 'browser.request',
        measurement: 'browser',
        operation,
        operation_id: active?.id,
        correlation_id:
          correlation && /^[a-f0-9-]{36}$/.test(correlation)
            ? correlation
            : undefined,
        duration_ms: Math.max(
          0,
          Math.round((performance.now() - start) * 1000) / 1000,
        ),
        status,
        outcome,
      }),
    );
  } catch {
    /* Diagnostics cannot break booking. */
  }
}
export async function browserOperation<T>(
  operation: BrowserOperation,
  enabled: boolean,
  work: () => Promise<T>,
): Promise<T> {
  if (!enabled) return work();
  const previous = active;
  const context: { id: string; correlations: Set<string>; failed?: boolean } = {
    id: crypto.randomUUID(),
    correlations: new Set<string>(),
  };
  active = context;
  const start = performance.now();
  let success = false;
  try {
    const result = await work();
    success = !context.failed;
    return result;
  } finally {
    active = previous;
    try {
      console.debug(
        JSON.stringify({
          event: 'browser.operation',
          measurement: 'browser',
          operation,
          operation_id: context.id,
          correlation_ids: [...context.correlations],
          duration_ms: Math.max(
            0,
            Math.round((performance.now() - start) * 1000) / 1000,
          ),
          outcome: success ? 'success' : 'failure',
        }),
      );
    } catch {
      /* No telemetry endpoint or private inputs. */
    }
  }
}

export function browserFailed() {
  if (active) active.failed = true;
}
