import { redirect } from '@sveltejs/kit';
import { identity } from '#lib/server/standalone.js';
import { IDENTITY_COOKIE } from '#lib/server/identity.js';
import { COOKIE, revokeSession } from '#lib/server/auth.js';
export const POST: import('./$types').RequestHandler = async ({ cookies }) => {
  if (import.meta.env.MODE === 'rc3-reference') {
    const token = cookies.get(COOKIE);
    if (token) revokeSession(token);
  } else {
    const token = cookies.get(IDENTITY_COOKIE);
    if (token) await identity().logout(token);
  }
  cookies.delete(IDENTITY_COOKIE, { path: '/' });
  cookies.delete(COOKIE, { path: '/' });
  redirect(303, '/login');
};
