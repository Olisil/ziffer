// The Viztus Blender add-on's calls. Every call carries `Authorization: Bearer vzt_…` (a token made in Studio, under Blender).
//   GET tours             → this person's published tours: id, title, subtitle, updated, version
//   GET tour?id=<tour>    → one tour: version and the address its files (tour.json, tour.sog, collision.glb) are downloaded from
import type { APIRoute } from 'astro';
import { addonTour, addonTours, userForToken } from '../../../lib/intus-addon';

const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export const ALL: APIRoute = async ({ request, params, url }) => {
  const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim() || null;
  const u = await userForToken(token);
  if (!u) return json({ error: 'The token is not valid. Make a new one in Viztus Studio, under Blender.' }, 401);
  if (request.method !== 'GET') return json({ error: 'GET only.' }, 405);
  const op = String(params.op || '');
  try {
    if (op === 'tours') return json({ tours: await addonTours(u), user: u.name || u.email });
    if (op === 'tour') {
      const t = await addonTour(u, String(url.searchParams.get('id') || ''));
      return t ? json(t) : json({ error: 'Tour not found.' }, 404);
    }
  } catch (e: any) { return json({ error: e.message || 'Something went wrong.' }, 500); }
  return json({ error: 'Unknown call.' }, 404);
};
