// The 3D model of a game level (a .glb file), for the people who may see the environment.
import type { APIRoute } from 'astro';
import { LEVEL_RE, modelKey } from '../../../lib/games';
import { envForApi } from '../../../lib/page';
import { bucket } from '../../../lib/snapshots';

export const GET: APIRoute = async (ctx) => {
  const r = await envForApi(ctx, false);
  if ('error' in r) return r.error;
  const level = ctx.url.searchParams.get('l') || '';
  const obj = r.env.kind === 'game' && LEVEL_RE.test(level) ? await bucket()?.get(modelKey(r.env.id, level)) : null;
  if (!obj) return new Response('No model', { status: 404 });
  return new Response(obj.body, {
    headers: {
      'Content-Type': 'model/gltf-binary',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
      'Cache-Control': 'private, max-age=86400',
    },
  });
};
