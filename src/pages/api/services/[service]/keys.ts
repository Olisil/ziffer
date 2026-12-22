// Agent keys for a service (Chopper's MCP connection), for the signed-in person.
//   GET                 { keys: [{ id, name, prefix, created, last_used }] }
//   POST { name? }      { key, name, keys }   the key is shown only here
//   DELETE ?id=…        { keys }
import type { APIRoute } from 'astro';
import { me } from '../../../../lib/users';
import { cors, serviceRole, SERVICE_KEYS, type ServiceKey } from '../../../../lib/services';
import { createServiceKey, listServiceKeys, revokeServiceKey } from '../../../../lib/servicekeys';

const json = (req: Request, status: number, body: unknown) =>
  cors(req, new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } }));

export const ALL: APIRoute = async (ctx) => {
  const req = ctx.request, service = String(ctx.params.service || '') as ServiceKey;
  if (!SERVICE_KEYS.includes(service)) return json(req, 404, { error: 'Unknown service' });
  const u = await me(ctx).catch(() => null);
  if (!u) return json(req, 401, { error: 'Not signed in' });
  if (!(await serviceRole(u, service))) return json(req, 403, { error: 'You don’t have access to the service' });
  try {
    if (req.method === 'GET') return json(req, 200, { keys: await listServiceKeys(u, service) });
    if (req.method === 'POST') {
      const b = (await req.json().catch(() => ({}))) as { name?: unknown };
      const k = await createServiceKey(u, service, b.name);
      return json(req, 201, { ...k, keys: await listServiceKeys(u, service) });
    }
    if (req.method === 'DELETE') {
      const kid = ctx.url.searchParams.get('id');
      if (!kid) return json(req, 400, { error: 'id is needed' });
      await revokeServiceKey(u, kid);
      return json(req, 200, { keys: await listServiceKeys(u, service) });
    }
  } catch (e) { return json(req, 400, { error: (e as Error).message }); }
  return json(req, 405, { error: 'Method not allowed' });
};
