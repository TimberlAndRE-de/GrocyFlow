import { fail, redirect } from '@sveltejs/kit';
import { randomBytes } from 'node:crypto';
import { identity } from '#lib/server/standalone.js';
import { IDENTITY_COOKIE } from '#lib/server/identity.js';
import {
  equal,
  COOKIE,
  issueSession,
  SESSION_SECONDS,
  loginLimiter,
} from '#lib/server/auth.js';
import { config } from '#lib/server/config.js';
const options = {
  path: '/',
  httpOnly: true,
  secure: true,
  sameSite: 'lax' as const,
};
export const load = ({
  locals,
  cookies,
}: import('./$types').PageServerLoadEvent) => {
  if (locals.authenticated)
    redirect(303, locals.actor?.mustChangePassword ? '/password' : '/');
  const existing = cookies.get('__Host-grocyflow-login');
  const csrf =
    existing && /^[A-Za-z0-9_-]{43}$/.test(existing)
      ? existing
      : randomBytes(32).toString('base64url');
  cookies.set('__Host-grocyflow-login', csrf, { ...options, maxAge: 600 });
  return { loginCsrf: csrf };
};
export const actions = {
  default: async ({
    request,
    cookies,
    getClientAddress,
  }: import('./$types').RequestEvent) => {
    const form = await request.formData();
    const password = String(form.get('password') ?? '');
    if (import.meta.env.MODE === 'rc3-reference') {
      if (!loginLimiter.allow(getClientAddress()))
        return fail(429, { message: 'Zu viele Anmeldeversuche.' });
      if (!equal(password, config().password))
        return fail(401, { message: 'Passwort ungültig.' });
      loginLimiter.reset(getClientAddress());
      cookies.set(COOKIE, issueSession(config().secret), {
        ...options,
        maxAge: SESSION_SECONDS,
      });
      redirect(303, '/');
    }
    if (
      !cookies.get('__Host-grocyflow-login') ||
      !equal(
        String(form.get('csrf') ?? ''),
        cookies.get('__Host-grocyflow-login') ?? '',
      )
    )
      return fail(403, { message: 'Anmeldung bitte neu laden.' });
    let result;
    try {
      result = await identity().login(
        form.get('username'),
        password,
        getClientAddress(),
        form.get('remember') === 'on',
      );
    } catch {
      return fail(503, {
        message: 'Anmeldung derzeit nicht möglich. Bitte erneut versuchen.',
      });
    }
    if (result.status !== 200)
      return fail(result.status, {
        message:
          result.status === 429
            ? 'Zu viele Anmeldeversuche. Bitte später erneut versuchen.'
            : 'Benutzername oder Passwort ungültig.',
      });
    cookies.set(IDENTITY_COOKIE, result.token!, {
      ...options,
      ...(form.get('remember') === 'on' ? { maxAge: result.seconds } : {}),
    });
    cookies.delete(COOKIE, { path: '/' });
    cookies.delete('__Host-grocyflow-login', { path: '/' });
    redirect(303, '/');
  },
};
