import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import * as env from '$app/env/private';

export const levels = ['error', 'warn', 'info', 'debug'] as const;
export type LogLevel = (typeof levels)[number];
export type Operation =
  | 'http.request'
  | 'auth.login'
  | 'auth.logout'
  | 'stock.refresh'
  | 'batch.load'
  | 'barcode.lookup'
  | 'product.create'
  | 'stock.add'
  | 'stock.consume'
  | 'image.serve'
  | 'shopping.sync'
  | 'type.change';
type Fields = {
  product_id?: string;
  off_result?: import('./catalog/off.ts').OffResult;
  barcode?: string;
  stage?: 'lookup' | 'image' | 'refresh' | 'notifications' | 'mail';
  failure_class?:
    'unavailable' | 'missing' | 'download' | 'invalid' | 'storage';
  route?: string;
  method?: string;
  status?: number;
  outcome?: 'success' | 'failure';
  duration_ms?: number;
  api_calls?: number;
  step_id?: string;
  parent_step_id?: string;
  error_code?: 'timeout' | 'http_error' | 'unexpected';
  upstream?: 'grocy' | 'open_food_facts';
  timing_scope?: 'headers' | 'body';
  sql_round_trips?: number;
  durable_commits?: number;
  step?: string;
};
interface Context {
  correlationId: string;
  operation: Operation;
  metrics: { apiCalls: number; failed?: boolean };
  stepId?: string;
  route?: string;
  method?: string;
  status?: number;
  failed?: boolean;
}
const contexts = new AsyncLocalStorage<Context>();
export function logLevel(): LogLevel {
  const value = env.LOG_LEVEL;
  return levels.includes(value as LogLevel) ? (value as LogLevel) : 'info';
}
export function routeTemplate(path: string): string {
  const clean = path.split('?')[0];
  const fixed = [
    'stock',
    'objects/stock',
    'objects/quantity_units',
    'objects/locations',
    'objects/product_barcodes',
    'objects/quantity_unit_conversions',
    'objects/products',
    'objects/shopping_list',
    'objects/shopping_lists',
    'objects/userfields',
    'objects/quantity_unit_conversions_resolved',
    'user/settings',
    'stock/volatile',
  ];
  if (fixed.includes(clean)) return `/api/${clean}`;
  const patterns: [RegExp, string][] = [
    [/^objects\/shopping_list\/\d+$/, '/api/objects/shopping_list/:id'],
    [/^userfields\/shopping_list\/\d+$/, '/api/userfields/shopping_list/:id'],
    [
      /^stock\/products\/by-barcode\/[^/]+$/,
      '/api/stock/products/by-barcode/:barcode',
    ],
    [
      /^stock\/barcodes\/external-lookup\/[^/]+$/,
      '/api/stock/barcodes/external-lookup/:barcode',
    ],
    [
      /^stock\/products\/\d+\/(add|consume|entries)$/,
      '/api/stock/products/:id/:action',
    ],
    [/^stock\/products\/\d+$/, '/api/stock/products/:id'],
    [/^objects\/products\/\d+$/, '/api/objects/products/:id'],
    [
      /^objects\/quantity_unit_conversions\/\d+$/,
      '/api/objects/quantity_unit_conversions/:id',
    ],
    [/^files\/productpictures\/[^/]+$/, '/api/files/productpictures/:file'],
  ];
  for (const [pattern, label] of patterns)
    if (pattern.test(clean))
      return label.replace(':action', clean.split('/').at(-1)!);
  return '/unclassified';
}
export function requestOperation(path: string): Operation {
  const actions: Record<string, Operation> = {
    '/api/standalone/stock': 'stock.refresh',
    '/api/standalone/lookup': 'barcode.lookup',
    '/api/standalone/shopping': 'shopping.sync',
    '/api/standalone/types': 'type.change',
    '/': 'stock.refresh',
    '/api/stock': 'stock.refresh',
    '/api/batch-consume': 'stock.consume',
    '/api/batch': 'batch.load',
    '/api/conversion': 'type.change',
    '/api/stock-demand': 'shopping.sync',
    '/api/entries': 'batch.load',
    '/api/lookup': 'barcode.lookup',
    '/api/create': 'product.create',
    '/api/shopping': 'shopping.sync',
    '/api/types': 'type.change',
    '/api/add': 'stock.add',
    '/api/consume': 'stock.consume',
    '/login': 'auth.login',
    '/logout': 'auth.logout',
  };
  return (
    actions[path] ||
    (path.startsWith('/api/pictures/') || path.startsWith('/api/images/')
      ? 'image.serve'
      : 'http.request')
  );
}
export function frontendRoute(path: string): string {
  if (
    /^\/api\/images\/[a-f0-9]{64}$/.test(path) ||
    path === '/api/images/:hash'
  )
    return '/api/images/:hash';
  if (/^\/api\/pictures\/\d+$/.test(path)) return '/api/pictures/:id';
  return [
    '/',
    '/login',
    '/logout',
    '/api/stock',
    '/api/entries',
    '/api/lookup',
    '/api/create',
    '/api/add',
    '/api/consume',
    '/api/operation',
    '/api/shopping',
    '/api/types',
    '/api/conversion',
    '/api/batch',
    '/api/batch-consume',
    '/api/stock-demand',
    ...[
      'stock',
      'shopping',
      'types',
      'lookup',
      'command',
      'receipt',
      'cancel',
      'refresh',
      'master',
      'preferences',
      'notifications',
      'about',
      'units',
      'diagnostics',
    ].map((action) => '/api/standalone/' + action),
  ].includes(path)
    ? path
    : '/unclassified';
}
export function log(
  level: LogLevel,
  event:
    | 'operation.complete'
    | 'step.complete'
    | 'api.request'
    | 'request.failure'
    | 'database.timing'
    | 'catalog.optional',
  fields: Fields = {},
) {
  if (levels.indexOf(level) > levels.indexOf(logLevel())) return;
  const c = contexts.getStore();
  // Deliberately whitelist fields; never stringify errors, inputs, paths or arbitrary objects.
  const record = {
    timestamp: new Date().toISOString(),
    level,
    event,
    measurement: 'server',
    correlation_id: c?.correlationId,
    operation: c?.operation,
    ...Object.fromEntries(
      Object.entries(fields).filter(([key, value]) => safeField(key, value)),
    ),
  };
  try {
    const line = JSON.stringify(record);
    if (level === 'error' || level === 'warn') console.error(line);
    else console.log(line);
  } catch {
    /* Logging must never fail an operation. */
  }
}
export function markStatus(status: number) {
  const c = contexts.getStore();
  if (c) c.status = status;
}
export function operationFailed() {
  const c = contexts.getStore();
  if (c) c.metrics.failed = true;
}
export async function withOperation<T>(
  operation: Operation,
  work: () => Promise<T>,
  contextReady?: (id: string) => void,
  fields: { route?: string; method?: string } = {},
): Promise<T> {
  const context: Context = {
    correlationId: randomUUID(),
    operation,
    metrics: { apiCalls: 0 },
    ...fields,
  };
  return contexts.run(context, async () => {
    const start = performance.now();
    let success = false;
    contextReady?.(context.correlationId);
    try {
      const result = await work();
      success =
        !context.metrics.failed && (!context.status || context.status < 400);
      return result;
    } finally {
      if (
        context.status &&
        context.status >= 300 &&
        context.status < 400 &&
        !context.metrics.failed
      )
        success = true;
      log(
        success
          ? 'info'
          : context.status && context.status >= 500
            ? 'error'
            : 'warn',
        'operation.complete',
        {
          route: context.route,
          method: context.method,
          status: context.status,
          outcome: success ? 'success' : 'failure',
          duration_ms: elapsed(start),
          api_calls: context.metrics.apiCalls,
        },
      );
    }
  });
}
const steps = [
  'database.shopping.read',
  'database.types.read',
  'database.pool',
  'database.lock',
  'database.transaction',
  'database.commit',
  'database.command',
  'database.reconciliation',
  'conversion.plan',
  'journal.append',
  'type.preflight',
  'type.persist',
  'shopping.snapshot',
  'shopping.reconcile',
  'batch.consume',
  'master.data',
  'barcode.resolve',
  'barcode.lookup',
  'stock.add',
  'stock.consume',
  'product.create',
  'barcode.create',
  'image.download',
  'image.upload',
  'image.assign',
  'stock.refresh',
  'batch.load',
] as const;
// Separate explicit opt-in. Never accept arbitrary objects or request headers here.
export function productDiagnostic(fields: Record<string, unknown>) {
  if (env.GROCYFLOW_PRODUCT_DIAGNOSTICS !== 'true') return;
  const keys = [
    'barcode',
    'name',
    'quantity',
    'product_quantity',
    'product_quantity_unit',
    'package_amount',
    'package_unit',
    'stock_unit',
    'parent_unit',
    'factor',
    'source',
    'assumption',
    'rejection',
  ];
  const safe = Object.fromEntries(
    Object.entries(fields)
      .filter(
        ([k, v]) =>
          keys.includes(k) && (typeof v === 'string' || typeof v === 'number'),
      )
      .map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 300) : v]),
  );
  try {
    console.log(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'info',
        event: 'product.diagnostic',
        correlation_id: contexts.getStore()?.correlationId,
        ...safe,
      }),
    );
  } catch {
    /* Diagnostics never fail business operations. */
  }
}
export async function step<T>(
  name: (typeof steps)[number],
  work: () => Promise<T>,
): Promise<T> {
  const c = contexts.getStore();
  const start = performance.now();
  const stepId = randomUUID();
  let success = false;
  try {
    const result = await (c ? contexts.run({ ...c, stepId }, work) : work());
    success = true;
    return result;
  } finally {
    log(success ? 'debug' : 'warn', 'step.complete', {
      step: name,
      step_id: stepId,
      parent_step_id: c?.stepId,
      outcome: success ? 'success' : 'failure',
      duration_ms: elapsed(start),
    });
  }
}
export function elapsed(start: number) {
  return Math.max(0, Math.round((performance.now() - start) * 1000) / 1000);
}
export async function upstream<T>(
  target: 'grocy' | 'open_food_facts',
  route: string,
  method: string,
  work: (request: typeof fetch) => Promise<T>,
  scope: 'body' | 'headers' = 'body',
): Promise<T> {
  const c = contexts.getStore();
  if (c) c.metrics.apiCalls++;
  const start = performance.now();
  let status: number | undefined;
  let success = false;
  let timeout = false;
  const request: typeof fetch = async (...args) => {
    try {
      const response = await fetch(...args);
      status = response.status;
      return response;
    } catch (e) {
      timeout ||= isTimeout(e);
      throw e;
    }
  };
  try {
    const result = await work(request);
    success =
      status !== undefined &&
      (status < 400 ||
        (status === 404 &&
          target === 'open_food_facts' &&
          route === '/external/open-food-facts/product/:barcode'));
    return result;
  } catch (e) {
    timeout ||= isTimeout(e);
    throw e;
  } finally {
    log(success ? 'debug' : 'warn', 'api.request', {
      upstream: target,
      route:
        target === 'grocy'
          ? routeTemplate(route)
          : route === '/external/open-food-facts/image'
            ? route
            : '/external/open-food-facts/product/:barcode',
      method: ['GET', 'POST', 'PUT'].includes(method) ? method : 'OTHER',
      status,
      outcome: success ? 'success' : 'failure',
      duration_ms: elapsed(start),
      step_id: randomUUID(),
      parent_step_id: c?.stepId,
      timing_scope: scope,
      error_code: success
        ? undefined
        : timeout
          ? 'timeout'
          : status && status >= 400
            ? 'http_error'
            : 'unexpected',
    });
  }
}

function safeField(key: string, value: unknown): boolean {
  if (key === 'product_id')
    return typeof value === 'string' && /^[1-9][0-9]{0,18}$/.test(value);
  if (key === 'off_result')
    return (
      typeof value === 'string' &&
      ['found', 'not_found', 'timeout', 'rate_limited', 'error'].includes(value)
    );
  if (key === 'barcode')
    return typeof value === 'string' && /^[0-9]{8,14}$/.test(value);
  if (value === undefined) return false;
  if (
    ['duration_ms', 'api_calls', 'sql_round_trips', 'durable_commits'].includes(
      key,
    )
  )
    return typeof value === 'number' && Number.isFinite(value) && value >= 0;
  if (key === 'status')
    return (
      typeof value === 'number' &&
      Number.isInteger(value) &&
      value >= 100 &&
      value <= 599
    );
  if (['step_id', 'parent_step_id'].includes(key))
    return typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value);
  if (key === 'step') return steps.includes(value as (typeof steps)[number]);
  if (key === 'route')
    return (
      typeof value === 'string' &&
      (frontendRoute(value) === value ||
        value === '/unclassified' ||
        [
          '/external/open-food-facts/image',
          '/external/open-food-facts/product/:barcode',
          '/api/pictures/:id',
          '/api/stock/products/by-barcode/:barcode',
          '/api/stock/barcodes/external-lookup/:barcode',
          '/api/stock/products/:id',
          '/api/objects/products/:id',
          '/api/objects/quantity_unit_conversions/:id',
          '/api/files/productpictures/:file',
          '/api/objects/shopping_list/:id',
          '/api/userfields/shopping_list/:id',
          ...['add', 'consume', 'entries'].map(
            (a) => '/api/stock/products/:id/' + a,
          ),
          ...[
            'stock',
            'objects/stock',
            'objects/quantity_units',
            'objects/locations',
            'objects/product_barcodes',
            'objects/quantity_unit_conversions',
            'objects/products',
          ].map((a) => '/api/' + a),
        ].includes(value))
    );
  const allowed: Record<string, string[]> = {
    stage: ['lookup', 'image', 'refresh', 'notifications'],
    failure_class: ['unavailable', 'missing', 'download', 'invalid', 'storage'],
    method: [
      'GET',
      'POST',
      'PUT',
      'DELETE',
      'PATCH',
      'HEAD',
      'OPTIONS',
      'OTHER',
    ],
    outcome: ['success', 'failure'],
    error_code: ['timeout', 'http_error', 'unexpected'],
    upstream: ['grocy', 'open_food_facts'],
    timing_scope: ['headers', 'body'],
  };
  return typeof value === 'string' && !!allowed[key]?.includes(value);
}

export function isTimeout(value: unknown): boolean {
  return (
    value instanceof Error &&
    (['TimeoutError', 'AbortError'].includes(value.name) ||
      ('timedOut' in value && value.timedOut === true))
  );
}
