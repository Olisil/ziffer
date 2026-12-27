// A picture of a tour for the Nassau VR menu: one of its 360 photos (equirectangular WebP), for people who may see the tour.
import type { APIRoute } from 'astro';
import { me } from '../../../../../lib/users';
import { cors } from '../../../../../lib/services';
import { getTour, toursBucket } from '../../../../../lib/intus';
import { tourCover } from '../../../../../lib/vr';

export const GET: APIRoute = async (ctx) => {
  const req = ctx.request, no = (s: number, m: string) => cors(req, new Response(JSON.stringify({ error: m }), { status: s, headers: { 'Content-Type': 'application/json' } }));
  const u = await me(ctx).catch(() => null);
  if (!u) return no(401, 'Not signed in');
  const id = String(ctx.params.tour || '');
  if (!(await getTour(u, id).catch(() => null))) return no(404, 'No such tour');
  const key = await tourCover(id), obj = key ? await toursBucket()?.get(key) : null;
  if (!obj) return no(404, 'The tour has no picture');
  return cors(req, new Response(obj.body, { status: 200, headers: { 'Content-Type': obj.httpMetadata?.contentType || 'image/webp', 'Cache-Control': 'private, max-age=3600' } }));
};
