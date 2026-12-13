import { error } from '@sveltejs/kit';
import { grocy, picture } from '#lib/server/grocy.js';
import { id } from '#lib/server/workflows.js';
import type { Details } from '#lib/types.js';
export const GET: import('@sveltejs/kit').RequestHandler = async ({
  params,
}) => {
  const details = await grocy<Details>(`stock/products/${id(params.id)}`);
  if (!details.product.picture_file_name) error(404);
  const response = await picture(details.product.picture_file_name);
  if (
    !response.ok ||
    !/^image\/(jpeg|png|webp|gif)(;|$)/.test(
      response.headers.get('content-type') ?? '',
    )
  )
    error(404);
  return new Response(response.body, {
    headers: {
      'Content-Type': response.headers.get('content-type')!,
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    },
  });
};
