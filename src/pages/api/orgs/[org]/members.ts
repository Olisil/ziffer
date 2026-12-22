// A company's people.
//   POST   { email, role, services? }   invite (owner, Pro); services: e.g. ["chopper"] opens Chopper too
//   PATCH  { user_id, role }            change a role (owner); role 'owner' hands the company over
//   DELETE ?user=… | ?invite=…          remove someone or withdraw an invitation; ?user=<self> leaves
import type { APIRoute } from 'astro';
import { APP_HOME } from '../../../../lib/server';
import { me } from '../../../../lib/users';
import { getOrg, inviteToOrg, orgDetail, orgRole, removeFromOrg, revokeOrgInvite, setOrgRole, type OrgRole } from '../../../../lib/orgs';
import type { ServiceKey } from '../../../../lib/services';
import { bodyOf, json } from '../_json';

export const ALL: APIRoute = async (ctx) => {
  const req = ctx.request, oid = String(ctx.params.org || '');
  const u = await me(ctx).catch(() => null);
  if (!u) return json(req, 401, { error: 'Not signed in' });
  const role = await orgRole(u, oid);
  const org = role ? await getOrg(oid) : null;
  if (!role || !org) return json(req, 404, { error: 'The company doesn’t exist' });
  const answer = async (extra = {}) => json(req, 200, { ok: true, ...extra, org: { ...org, archived: !!org.archived }, role: await orgRole(u, oid), ...(await orgDetail(oid)) });
  try {
    if (req.method === 'POST') {
      const b = await bodyOf(req);
      const r = b.role === 'basic' ? 'basic' : 'pro';
      const services = Array.isArray(b.services) ? (b.services as ServiceKey[]) : [];
      const res = await inviteToOrg(u, role, oid, String(b.email || ''), r, services, APP_HOME);
      return answer(res);
    }
    if (req.method === 'PATCH') {
      const b = await bodyOf(req);
      const r = (['owner', 'pro', 'basic'] as const).find((x) => x === b.role) as OrgRole | undefined;
      if (!b.user_id || !r) return json(req, 400, { error: 'user_id and role are needed' });
      await setOrgRole(u, role, oid, String(b.user_id), r);
      return answer();
    }
    if (req.method === 'DELETE') {
      const userId = ctx.url.searchParams.get('user'), inv = ctx.url.searchParams.get('invite');
      if (userId) {
        await removeFromOrg(u, role, oid, userId);
        if (userId === u.id) return json(req, 200, { ok: true, left: true });
      } else if (inv) await revokeOrgInvite(role, oid, inv);
      else return json(req, 400, { error: 'user or invite is needed' });
      return answer();
    }
  } catch (e) { return json(req, 400, { error: (e as Error).message }); }
  return json(req, 405, { error: 'Method not allowed' });
};
