import { error, type RequestHandler } from '@sveltejs/kit';
export const GET: RequestHandler = async (event) => {
  if (import.meta.env.MODE === 'rc3-reference')
    return (await import('#lib/server/reference/api.js')).GET!(event);
  error(404);
};
export const POST: RequestHandler = async (event) => {
  if (import.meta.env.MODE === 'rc3-reference')
    return (await import('#lib/server/reference/api.js')).POST!(event);
  error(404);
};
