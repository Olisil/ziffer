// Who may use a service, for its admins: list, invite by email, change role, remove.
//   GET                          { members, invites }
//   POST   { email, role }       invite (or give access at once to someone who has signed in before)
//   PATCH  { user_id, role }     change a role
//   DELETE ?user=… | ?invite=…   remove someone, or withdraw an invitation
import type { APIRoute } from 'astro';
import { APP_HOME } from '../../../../lib/server';
import { me } from '../../../../lib/users';
import { cors, inviteToService, membersOfService, removeFromService, revokeServiceInvite, serviceRole, setServiceRole, SERVICE_KEYS, type ServiceKey, type ServiceRole } from '../../../../lib/services';

const json = (req: Request, status: number, body: unknown) =>
  cors(req, new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } }));
const roleOf = (r: unknown): ServiceRole | null => (r === 'admin' || r === 'member' ? r : null);

export const ALL: APIRoute = async (ctx) => {
  const req = ctx.request;
  const service = ctx.params.service as ServiceKey;
  if (!SERVICE_KEYS.includes(service)) return json(req, 404, { error: 'Unknown service' });
  const u = await me(ctx).catch(() => null);
  if (!u) return json(req, 401, { error: 'Not signed in' });
  if ((await serviceRole(u, service)) !== 'admin') return json(req, 403, { error: 'Only admins can manage people' });

  if (req.method === 'GET') return json(req, 200, await membersOfService(service));

  if (req.method === 'POST') {
    const b = await req.json().catch(() => ({})) as { email?: string; role?: string };
    try {
      const r = await inviteToService(u, service, String(b.email || ''), roleOf(b.role) ?? 'member', APP_HOME);
      return json(req, 200, { ok: true, ...r, ...(await membersOfService(service)) });
    } catch (e) {
      return json(req, 400, { error: (e as Error).message });
    }
  }

  if (req.method === 'PATCH') {
    const b = await req.json().catch(() => ({})) as { user_id?: string; role?: string };
    const role = roleOf(b.role);
    if (!b.user_id || !role) return json(req, 400, { error: 'user_id and role are needed' });
    if (b.user_id === u.id && role !== 'admin') return json(req, 400, { error: "You can't remove your own admin role" });
    await setServiceRole(service, b.user_id, role);
    return json(req, 200, { ok: true, ...(await membersOfService(service)) });
  }

  if (req.method === 'DELETE') {
    const userId = ctx.url.searchParams.get('user');
    const invite = ctx.url.searchParams.get('invite');
    if (userId) {
      if (userId === u.id) return json(req, 400, { error: "You can't remove yourself" });
      await removeFromService(service, userId);
    } else if (invite) await revokeServiceInvite(service, invite);
    else return json(req, 400, { error: 'user or invite is needed' });
    return json(req, 200, { ok: true, ...(await membersOfService(service)) });
  }
  return json(req, 405, { error: 'Method not allowed' });
};
