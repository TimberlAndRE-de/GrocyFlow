import { error, redirect, isHttpError, isRedirect } from '@sveltejs/kit';
import type { Handle, HandleServerError } from '@sveltejs/kit/hooks';
import {
  withOperation,
  requestOperation,
  frontendRoute,
  markStatus,
  elapsed,
  log,
} from '#lib/server/logging.js';
import {
  authConfig as config,
  restorePending,
} from '#lib/server/standalone.js';
import { COOKIE, verifySession } from '#lib/server/auth.js';
export const handle: Handle = async ({ event, resolve }) => {
  const start = performance.now();
  let correlation = '';
  return withOperation(
    requestOperation(event.url.pathname),
    async () => {
      try {
        const c = config();
        const token = event.cookies.get(COOKIE);
        event.locals.authenticated = verifySession(token, c.secret);
        event.locals.sessionId = event.locals.authenticated ? token! : '';
        if (
          !['GET', 'HEAD', 'OPTIONS'].includes(event.request.method) &&
          event.request.headers.get('origin') !== event.url.origin
        )
          error(403, 'Ungültiger Ursprung.');
        const publicPath =
          event.url.pathname === '/login' ||
          event.url.pathname === '/healthz' ||
          [
            '/manifest.webmanifest',
            '/icon.svg',
            '/icon-192.png',
            '/icon-512.png',
            '/offline.html',
            '/service-worker.js',
          ].includes(event.url.pathname) ||
          event.url.pathname.startsWith('/_app/');
        if (!publicPath && !event.locals.authenticated) {
          if (event.url.pathname.startsWith('/api/'))
            error(401, 'Bitte anmelden.');
          redirect(303, '/login');
        }
        if (
          event.request.method === 'POST' &&
          event.url.pathname === '/api/standalone/command' &&
          restorePending()
        )
          error(
            503,
            'Wiederherstellung muss zuerst durch den Betreiber geprüft und freigegeben werden.',
          );
        const response = await resolve(event);
        markStatus(response.status);
        response.headers.set('X-Correlation-ID', correlation);
        response.headers.set('Server-Timing', `app;dur=${elapsed(start)}`);
        if (!event.url.pathname.startsWith('/api/images/'))
          response.headers.set('Cache-Control', 'no-store');
        response.headers.set('X-Content-Type-Options', 'nosniff');
        response.headers.set('Referrer-Policy', 'same-origin');
        response.headers.set(
          'Permissions-Policy',
          'camera=(self), microphone=(), geolocation=()',
        );
        response.headers.set('X-Frame-Options', 'DENY');
        response.headers.set('Strict-Transport-Security', 'max-age=31536000');
        return response;
      } catch (e) {
        markStatus(isHttpError(e) || isRedirect(e) ? e.status : 500);
        throw e;
      }
    },
    (id) => {
      correlation = id;
    },
    { route: frontendRoute(event.url.pathname), method: event.request.method },
  );
};
export const handleError: HandleServerError = (input) => {
  if (input.kind !== 'unknown') return;
  log('error', 'request.failure', {
    status: 500,
    error_code: 'unexpected',
    outcome: 'failure',
  });
  return { status: 500, message: 'Interner Serverfehler.' };
};
