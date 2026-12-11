import { error, redirect } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { config } from '#lib/server/config.js';
import { COOKIE, verifySession } from '#lib/server/auth.js';
export const handle: Handle = async ({ event, resolve }) => {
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
    if (event.url.pathname.startsWith('/api/')) error(401, 'Bitte anmelden.');
    redirect(303, '/login');
  }
  const response = await resolve(event);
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
};
