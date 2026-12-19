// Which Nassau services the signed-in person may use. Asked by the services themselves (Chopper on nassau.se),
// from the browser or from their server, with the person's sign-in token (Authorization: Bearer …).
import type { APIRoute } from 'astro';
import { APP_HOME, url } from '../../../lib/server';
import { me } from '../../../lib/users';
import { hasIntus } from '../../../lib/intus';
import { cors, SERVICE_INFO, servicesOf } from '../../../lib/services';

const json = (req: Request, status: number, body: unknown) =>
  cors(req, new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } }));

export const GET: APIRoute = async (ctx) => {
  const u = await me(ctx).catch(() => null);
  if (!u) return json(ctx.request, 401, { error: 'Not signed in' });
  const s = await servicesOf(u);
  return json(ctx.request, 200, {
    user: { id: u.id, name: u.name, email: u.email, image: u.image_url },
    services: { probe: true, viztus: await hasIntus(u).catch(() => false), chopper: s.chopper },
    links: {
      start: `${APP_HOME}${url('start')}`,
      probe: `${APP_HOME}${url('start?go=probe')}`,
      viztus: `${APP_HOME}${url('start?go=studio')}`,
      chopper: SERVICE_INFO.chopper.url(),
      signIn: `${APP_HOME}${url('sign-in')}`,
    },
  });
};
