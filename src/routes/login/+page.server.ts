import { fail, redirect } from '@sveltejs/kit';
import {
  COOKIE,
  equal,
  issueSession,
  loginLimiter,
  SESSION_SECONDS,
} from '#lib/server/auth.js';
import { authConfig as config } from '#lib/server/standalone.js';
export const load = ({ locals }: import('./$types').PageServerLoadEvent) => {
  if (locals.authenticated) redirect(303, '/');
};
export const actions = {
  default: async ({
    request,
    cookies,
    getClientAddress,
  }: import('./$types').RequestEvent) => {
    if (!loginLimiter.allow(getClientAddress()))
      return fail(429, {
        message:
          'Zu viele Anmeldeversuche. Bitte in 15 Minuten erneut versuchen.',
      });
    const password = (await request.formData()).get('password');
    const c = config();
    if (
      typeof password !== 'string' ||
      password.length > 1024 ||
      !equal(password, c.password)
    )
      return fail(401, { message: 'Passwort ungültig.' });
    loginLimiter.reset(getClientAddress());
    cookies.set(COOKIE, issueSession(c.secret), {
      path: '/',
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      maxAge: SESSION_SECONDS,
    });
    redirect(303, '/');
  },
};
