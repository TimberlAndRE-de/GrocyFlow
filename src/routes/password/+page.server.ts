import { fail, redirect } from '@sveltejs/kit';
import { identity } from '#lib/server/standalone.js';
import { IDENTITY_COOKIE } from '#lib/server/identity.js';
export const load = ({ locals }: import('./$types').PageServerLoadEvent) => ({
  csrf: locals.csrf,
});
export const actions = {
  default: async ({
    locals,
    request,
    cookies,
  }: import('./$types').RequestEvent) => {
    if (!locals.actor) redirect(303, '/login');
    const form = await request.formData();
    if (form.get('next') !== form.get('confirm'))
      return fail(400, { message: 'Neue Passwörter stimmen nicht überein.' });
    try {
      await identity().changePassword(
        locals.actor,
        String(form.get('current') ?? ''),
        String(form.get('next') ?? ''),
      );
    } catch {
      return fail(400, {
        message:
          'Passwortwechsel fehlgeschlagen. Aktuelles Passwort und mindestens 12 Zeichen für das neue Passwort prüfen.',
      });
    }
    cookies.delete(IDENTITY_COOKIE, { path: '/' });
    redirect(303, '/login');
  },
};
