import { redirect } from '@sveltejs/kit';
import { COOKIE, revokeSession } from '#lib/server/auth.js';
export const POST: import('./$types').RequestHandler = ({ cookies }) => {
  const token = cookies.get(COOKIE);
  if (token) revokeSession(token);
  cookies.delete(COOKIE, { path: '/' });
  redirect(303, '/login');
};
