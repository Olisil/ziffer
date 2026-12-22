// The signed-in person's companies, and making a new one.
//   GET                    { orgs: [{ id, name, color, logo, role, members, archived }] }
//   POST { name, color? }  { id, orgs }
import type { APIRoute } from 'astro';
import { me, canCreateProjects } from '../../../lib/users';
import { createOrg, orgsOf } from '../../../lib/orgs';
import { bodyOf, json } from './_json';

const view = (o: Awaited<ReturnType<typeof orgsOf>>[number]) => ({ id: o.id, name: o.name, color: o.color, logo: o.logo, role: o.role, members: o.members, archived: !!o.archived });

export const ALL: APIRoute = async (ctx) => {
  const req = ctx.request;
  const u = await me(ctx).catch(() => null);
  if (!u) return json(req, 401, { error: 'Not signed in' });
  if (req.method === 'GET') return json(req, 200, { orgs: (await orgsOf(u)).map(view) });
  if (req.method === 'POST') {
    if (!canCreateProjects(u)) return json(req, 403, { error: 'Your plan can’t create companies.' });
    const b = await bodyOf(req);
    try {
      const oid = await createOrg(u, b.name, b.color);
      return json(req, 201, { id: oid, orgs: (await orgsOf(u)).map(view) });
    } catch (e) { return json(req, 400, { error: (e as Error).message }); }
  }
  return json(req, 405, { error: 'Method not allowed' });
};
