// One company: its look, people and connected Probe projects.
//   GET                                  { org, role, members, invites, projects }
//   PATCH { name?, color?, logo? }       owner
//   DELETE                               owner: removes (archives) the company
//   POST  { action: 'restore' }          owner: brings an archived company back
import type { APIRoute } from 'astro';
import { me } from '../../../../lib/users';
import { archiveOrg, getOrg, orgCan, orgDetail, orgRole, updateOrg } from '../../../../lib/orgs';
import { bodyOf, json } from '../_json';

export const ALL: APIRoute = async (ctx) => {
  const req = ctx.request, oid = String(ctx.params.org || '');
  const u = await me(ctx).catch(() => null);
  if (!u) return json(req, 401, { error: 'Not signed in' });
  const role = await orgRole(u, oid);
  const org = role ? await getOrg(oid) : null;
  if (!role || !org) return json(req, 404, { error: 'The company doesn’t exist' });
  const answer = async () => json(req, 200, { org: { ...org, archived: !!org.archived }, role, ...(await orgDetail(oid)) });
  try {
    if (req.method === 'GET') return answer();
    if (!orgCan.edit(role)) return json(req, 403, { error: 'Only the owner can change the company.' });
    if (req.method === 'PATCH') { await updateOrg(oid, await bodyOf(req)); return answer(); }
    if (req.method === 'DELETE') { await archiveOrg(oid, true); return json(req, 200, { ok: true }); }
    if (req.method === 'POST' && (await bodyOf(req)).action === 'restore') { await archiveOrg(oid, false); return answer(); }
  } catch (e) { return json(req, 400, { error: (e as Error).message }); }
  return json(req, 405, { error: 'Method not allowed' });
};
