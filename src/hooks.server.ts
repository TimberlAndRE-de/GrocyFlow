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
import { identity, restorePending } from '#lib/server/standalone.js';
import { COOKIE, verifySession, equal } from '#lib/server/auth.js';
import { config } from '#lib/server/config.js';
import { IDENTITY_COOKIE, csrfFor } from '#lib/server/identity.js';
import { withActor } from '#lib/server/auth-context.js';
export const handle: Handle = async ({ event, resolve }) => {
  const start = performance.now();
  let correlation = '';
  return withOperation(
    requestOperation(event.url.pathname),
    async () => {
      try {
        const reference = import.meta.env.MODE === 'rc3-reference';
        const token = event.cookies.get(reference ? COOKIE : IDENTITY_COOKIE);
        const actor =
          reference || !token ? null : await identity().session(token);
        event.locals.actor = actor;
        event.locals.csrf = token ? csrfFor(token) : '';
        event.locals.authenticated = reference
          ? verifySession(token, config().secret)
          : !!actor;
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
        if (!reference && actor) {
          const path = event.url.pathname;
          if (
            actor.mustChangePassword &&
            !publicPath &&
            !['/password', '/logout'].includes(path)
          ) {
            if (path.startsWith('/api/'))
              error(403, 'Passwortwechsel erforderlich.');
            redirect(303, '/password');
          }
          if (
            [
              '/api/standalone/diagnostics',
              '/api/standalone/users',
              '/api/standalone/smtp',
              '/api/standalone/smtp-verify',
              '/api/standalone/smtp-test',
              '/api/standalone/mail-control',
            ].includes(path) &&
            actor.role !== 'admin'
          )
            error(403, 'Administrator erforderlich.');
          if (
            path === '/api/standalone/command' &&
            event.request.method === 'POST' &&
            actor.role !== 'admin'
          ) {
            const action = String(
              (await event.request.clone().json()).action ?? '',
            );
            if (/^(system\.|smtp\.|users\.|preferences\.set$)/.test(action))
              error(403, 'Administrator erforderlich.');
          }
          const unsafe = !['GET', 'HEAD', 'OPTIONS'].includes(
            event.request.method,
          );
          if (unsafe && path !== '/login') {
            const supplied =
              event.request.headers.get('x-csrf-token') ??
              (event.request.headers
                .get('content-type')
                ?.startsWith('application/x-www-form-urlencoded')
                ? String(
                    (await event.request.clone().formData()).get('csrf') ?? '',
                  )
                : '');
            if (!equal(supplied, event.locals.csrf))
              error(403, 'Sitzung oder CSRF-Token ungültig.');
          }
          if (path.startsWith('/api/standalone/')) {
            if (
              event.request.headers.get('x-grocyflow-context') !== actor.context
            )
              error(409, 'Sitzung wurde gewechselt. Bitte neu laden.');
            if (
              unsafe &&
              event.request.headers.get('x-grocyflow-protocol') !== '2'
            )
              error(409, 'Client muss aktualisiert werden.');
          }
        }
        if (
          event.request.method === 'POST' &&
          [
            '/api/standalone/command',
            '/api/standalone/account',
            '/api/standalone/users',
            '/api/standalone/smtp',
            '/api/standalone/smtp-verify',
            '/api/standalone/smtp-test',
            '/api/standalone/mail-control',
            '/api/standalone/mail-profile',
            '/api/standalone/mail-confirm',
          ].includes(event.url.pathname) &&
          restorePending()
        )
          error(
            503,
            'Wiederherstellung muss zuerst durch den Betreiber geprüft und freigegeben werden.',
          );
        const response = await withActor(actor, () => resolve(event));
        if (actor) response.headers.set('X-GrocyFlow-Context', actor.context);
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
