// The picture behind a game environment's map, for the people who may see the environment.
import type { APIRoute } from 'astro';
import { gameMapOf } from '../../../lib/games';
import { envForApi } from '../../../lib/page';
import { bucket } from '../../../lib/snapshots';

export const GET: APIRoute = async (ctx) => {
  const r = await envForApi(ctx, false);
  if ('error' in r) return r.error;
  const map = r.env.kind === 'game' ? gameMapOf(r.env.game_map) : null;
  const obj = map && (await bucket()?.get(map.key));
  if (!map || !obj) return new Response('No picture', { status: 404 });
  return new Response(obj.body, {
    headers: {
      'Content-Type': obj.httpMetadata?.contentType || 'image/jpeg',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
      'Cache-Control': 'private, max-age=86400',
    },
  });
};
