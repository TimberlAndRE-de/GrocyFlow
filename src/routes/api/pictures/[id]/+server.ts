import { error, type RequestHandler } from '@sveltejs/kit';
export const GET: RequestHandler = async (event) => {
  if (import.meta.env.MODE === 'rc3-reference')
    return (await import('#lib/server/reference/picture.js')).GET!(event);
  error(404);
};
