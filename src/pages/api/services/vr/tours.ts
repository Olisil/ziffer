// The Viztus tours someone may see, for the Nassau VR menu (www.nassau.se/chopper/vr/). Asked from the
// browser with the person's sign-in token, like /api/services. Only tours that are ready and still shown.
//   GET  { tours: [{ id, title, subtitle, eyebrow, company, link, thumb }] }
// `thumb` is this server's address for a picture of the tour (one of its 360 photos), or null.
import type { APIRoute } from 'astro';
import { me } from '../../../../lib/users';
import { cors } from '../../../../lib/services';
import { isExpired, listTours, tourLink } from '../../../../lib/intus';
import { APP_HOME, url } from '../../../../lib/server';
import { tourCover } from '../../../../lib/vr';

const json = (req: Request, status: number, body: unknown) =>
  cors(req, new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } }));

export const GET: APIRoute = async (ctx) => {
  const u = await me(ctx).catch(() => null);
  if (!u) return json(ctx.request, 401, { error: 'Not signed in' });
  const all = (await listTours(u).catch(() => [])).filter((t) => t.status === 'ready' && !isExpired(t));
  const tours = await Promise.all(all.map(async (t) => ({
    id: t.id, title: t.title, subtitle: t.subtitle, eyebrow: t.eyebrow, company: t.company,
    link: tourLink(t.id),
    thumb: (await tourCover(t.id)) ? `${APP_HOME}${url(`api/services/vr/thumb/${encodeURIComponent(t.id)}`)}` : null,
  })));
  return json(ctx.request, 200, { tours });
};
