// Which Nassau services the signed-in person may use. Asked by the services themselves (Chopper on nassau.se),
// from the browser or from their server, with the person's sign-in token (Authorization: Bearer …).
// A service's agent key (ck_… for Chopper) works too: the answer is then for the person who made the key,
// with `key: "<service>"`, and only that service is given.
import type { APIRoute } from 'astro';
import { APP_HOME, url } from '../../../lib/server';
import { me } from '../../../lib/users';
import { hasIntus } from '../../../lib/intus';
import { cors, SERVICE_INFO, servicesOf } from '../../../lib/services';
import { orgsOf } from '../../../lib/orgs';
import { isServiceKey, userForServiceKey } from '../../../lib/servicekeys';

const json = (req: Request, status: number, body: unknown) =>
  cors(req, new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } }));

export const GET: APIRoute = async (ctx) => {
  const bearer = /^Bearer\s+(\S+)$/i.exec(ctx.request.headers.get('authorization') || '')?.[1] ?? null;
  const viaKey = isServiceKey(bearer) ? await userForServiceKey(bearer!).catch(() => null) : null;
  const u = viaKey ? viaKey.user : await me(ctx).catch(() => null);
  if (!u) return json(ctx.request, 401, { error: isServiceKey(bearer) ? 'The key is unknown or removed' : 'Not signed in' });
  // Companies first: accepting a company invitation can open services (e.g. Chopper).
  const orgs = await orgsOf(u).catch(() => []);
  const s = await servicesOf(u);
  return json(ctx.request, 200, {
    user: { id: u.id, name: u.name, email: u.email, image: u.image_url },
    services: viaKey ? { probe: false, viztus: false, chopper: viaKey.service === 'chopper' ? s.chopper : null } : { probe: true, viztus: await hasIntus(u).catch(() => false), chopper: s.chopper },
    ...(viaKey ? { key: viaKey.service } : {}),
    // The companies the person belongs to and their role there (owner, pro, basic). Archived ones only for their owner.
    orgs: orgs.map((o) => ({ id: o.id, name: o.name, color: o.color, logo: o.logo, role: o.role, archived: !!o.archived })),
    links: {
      start: `${APP_HOME}${url('start')}`,
      probe: `${APP_HOME}${url('start?go=probe')}`,
      viztus: `${APP_HOME}${url('start?go=studio')}`,
      chopper: SERVICE_INFO.chopper.url(),
      signIn: `${APP_HOME}${url('sign-in')}`,
      companies: `${APP_HOME}${url('companies')}`,
    },
  });
};
