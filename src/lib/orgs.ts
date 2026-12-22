// Companies: a shared space across Nassau's services (Probe, Chopper, Viztus Studio).
//
//   owner   one per company (can be handed over): name and look, roles, remove anyone, remove the company
//   Pro     edits the company's things; invites people as Pro or Basic; removes Basic members
//   Basic   views only
//   anyone  can leave (the owner hands the company over first)
//
// Chopper asks Probe which companies someone belongs to (api/services) and keeps the company's kitchens.
// A Probe project connected to a company gives the company's people the same access there: owner and
// Pro become Pro members of the project, Basic becomes Basic. Those memberships carry via_org and follow
// the company: they change and disappear with it.
import { db, id, url } from './server';
import { isServiceOwner, type User } from './users';
import { layout, sendMail } from './mail';
import { SERVICE_INFO, SERVICE_KEYS, type ServiceKey } from './services';

export type OrgRole = 'owner' | 'pro' | 'basic';
export type Org = { id: string; name: string; color: string | null; logo: string | null; viztus_company: string | null; created_by: string; created: number; updated: number; archived: number | null };
export type MyOrg = Org & { role: OrgRole; members: number };
export type OrgMember = { user_id: string; role: OrgRole; email: string | null; name: string | null; image_url: string | null; created: number };
export type OrgInvite = { id: string; email: string; role: 'pro' | 'basic'; services: string | null; created: number };

const norm = (e: string) => e.trim().toLowerCase();
const validEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 200;
export const ROLE_LABEL: Record<OrgRole, string> = { owner: 'Owner', pro: 'Pro', basic: 'Basic' };
const cleanColor = (c: unknown) => (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c.toUpperCase() : null);
const cleanLogo = (l: unknown) => (typeof l === 'string' && /^https:\/\/\S{4,400}$/.test(l.trim()) ? l.trim() : null);
const cleanName = (n: unknown) => (typeof n === 'string' ? n.trim().replace(/\s+/g, ' ').slice(0, 80) : '');

/** Turns waiting invitations for the person's verified email into memberships (and service access). */
async function acceptInvites(u: User) {
  if (!u.email || !u.email_verified) return;
  const DB = db();
  const inv = (await DB.prepare(`SELECT i.* FROM org_invites i JOIN orgs o ON o.id = i.org_id
      WHERE i.email = ? AND i.revoked = 0 AND i.accepted_by IS NULL AND o.archived IS NULL ORDER BY i.created`).bind(norm(u.email)).all<OrgInvite & { org_id: string; invited_by: string }>()).results ?? [];
  const now = Date.now();
  for (const i of inv) {
    await DB.batch([
      DB.prepare('INSERT OR IGNORE INTO org_members (org_id, user_id, role, added_by, created) VALUES (?, ?, ?, ?, ?)').bind(i.org_id, u.id, i.role, i.invited_by, now),
      DB.prepare('UPDATE org_invites SET accepted_by = ?, accepted_at = ? WHERE id = ?').bind(u.id, now, i.id),
    ]);
    await grantServices(u.id, i.services, i.invited_by);
    await syncOrgProjects(i.org_id);
  }
}

/** Gives the services an invitation opens (as a member), unless the person already has them. */
async function grantServices(userId: string, services: string | null, by: string) {
  let list: string[] = [];
  try { list = JSON.parse(services || '[]'); } catch { /* none */ }
  for (const s of list) if (SERVICE_KEYS.includes(s as ServiceKey))
    await db().prepare('INSERT OR IGNORE INTO service_access (user_id, service, role, added_by, created) VALUES (?, ?, ?, ?, ?)').bind(userId, s, 'member', by, Date.now()).run();
}

/** The companies someone belongs to, with their role. Archived companies show only for their owner. */
export async function orgsOf(u: User | null): Promise<MyOrg[]> {
  if (!u) return [];
  await acceptInvites(u).catch(() => null);
  return (await db().prepare(`SELECT o.*, m.role, (SELECT COUNT(*) FROM org_members x WHERE x.org_id = o.id) AS members
      FROM orgs o JOIN org_members m ON m.org_id = o.id WHERE m.user_id = ? AND (o.archived IS NULL OR m.role = 'owner')
      ORDER BY o.archived IS NOT NULL, o.name COLLATE NOCASE`).bind(u.id).all<MyOrg>()).results ?? [];
}

export async function orgRole(u: User, orgId: string): Promise<OrgRole | null> {
  const r = await db().prepare(`SELECT m.role, o.archived FROM org_members m JOIN orgs o ON o.id = m.org_id WHERE m.org_id = ? AND m.user_id = ?`).bind(orgId, u.id).first<{ role: OrgRole; archived: number | null }>();
  if (!r) return isServiceOwner(u) && (await getOrg(orgId)) ? 'owner' : null;
  if (r.archived && r.role !== 'owner') return null;
  return r.role;
}

export const getOrg = (orgId: string) => db().prepare('SELECT * FROM orgs WHERE id = ?').bind(orgId).first<Org>();

export async function createOrg(u: User, nameIn: unknown, color?: unknown) {
  const name = cleanName(nameIn);
  if (name.length < 2) throw new Error('Give the company a name.');
  const n = await db().prepare("SELECT COUNT(*) AS n FROM org_members WHERE user_id = ? AND role = 'owner'").bind(u.id).first<{ n: number }>();
  if ((n?.n ?? 0) >= 20) throw new Error('You can own at most 20 companies.');
  const oid = id(10), now = Date.now();
  await db().batch([
    db().prepare('INSERT INTO orgs (id, name, color, created_by, created, updated) VALUES (?, ?, ?, ?, ?, ?)').bind(oid, name, cleanColor(color), u.id, now, now),
    db().prepare('INSERT INTO org_members (org_id, user_id, role, added_by, created) VALUES (?, ?, ?, ?, ?)').bind(oid, u.id, 'owner', u.id, now),
  ]);
  return oid;
}

export async function updateOrg(orgId: string, patch: { name?: unknown; color?: unknown; logo?: unknown }) {
  const sets: string[] = [], vals: unknown[] = [];
  if (patch.name !== undefined) { const n = cleanName(patch.name); if (n.length < 2) throw new Error('Give the company a name.'); sets.push('name = ?'); vals.push(n); }
  if (patch.color !== undefined) { sets.push('color = ?'); vals.push(cleanColor(patch.color)); }
  if (patch.logo !== undefined) {
    const l = patch.logo === '' || patch.logo === null ? null : cleanLogo(patch.logo);
    if (patch.logo && !l) throw new Error('The logo needs to be an https address.');
    sets.push('logo = ?'); vals.push(l);
  }
  if (!sets.length) return;
  await db().prepare(`UPDATE orgs SET ${sets.join(', ')}, updated = ? WHERE id = ?`).bind(...vals, Date.now(), orgId).run();
}

/** Only the service owner ties a company to the company name tours are shared under in Viztus Studio. */
export async function setViztusCompany(orgId: string, company: unknown) {
  const c = typeof company === 'string' && company.trim() ? company.trim().slice(0, 120) : null;
  await db().prepare('UPDATE orgs SET viztus_company = ?, updated = ? WHERE id = ?').bind(c, Date.now(), orgId).run();
}

/** Removing a company archives it: everyone but the owner loses access, and the owner can bring it back. */
export async function archiveOrg(orgId: string, on: boolean) {
  await db().prepare('UPDATE orgs SET archived = ?, updated = ? WHERE id = ?').bind(on ? Date.now() : null, Date.now(), orgId).run();
  await syncOrgProjects(orgId);
}

export async function orgDetail(orgId: string) {
  const DB = db();
  const members = (await DB.prepare(`SELECT m.user_id, m.role, m.created, u.email, u.name, u.image_url FROM org_members m LEFT JOIN users u ON u.id = m.user_id
      WHERE m.org_id = ? ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'pro' THEN 1 ELSE 2 END, m.created`).bind(orgId).all<OrgMember>()).results ?? [];
  const invites = (await DB.prepare('SELECT id, email, role, services, created FROM org_invites WHERE org_id = ? AND revoked = 0 AND accepted_by IS NULL ORDER BY created DESC').bind(orgId).all<OrgInvite>()).results ?? [];
  const projects = (await DB.prepare('SELECT id, name FROM projects WHERE org_id = ? ORDER BY name COLLATE NOCASE').bind(orgId).all<{ id: string; name: string }>()).results ?? [];
  return { members, invites, projects };
}

const can = {
  invite: (r: OrgRole | null) => r === 'owner' || r === 'pro',
  edit: (r: OrgRole | null) => r === 'owner',
};
export const orgCan = can;

/** Invites by email, or adds at once someone who has signed in before. `services` are opened with it (e.g. chopper). */
export async function inviteToOrg(by: User, byRole: OrgRole | null, orgId: string, emailIn: string, role: 'pro' | 'basic', services: ServiceKey[], origin: string) {
  if (!can.invite(byRole)) throw new Error('Only the owner and Pro members can invite people.');
  const org = await getOrg(orgId);
  if (!org || org.archived) throw new Error('The company doesn’t exist.');
  const email = norm(emailIn);
  if (!validEmail(email)) throw new Error('Enter a valid email address.');
  const DB = db(), now = Date.now();
  const existing = await DB.prepare('SELECT id FROM users WHERE email = ? AND email_verified = 1 ORDER BY last_seen DESC LIMIT 1').bind(email).first<{ id: string }>();
  const svc = JSON.stringify(services.filter((s) => SERVICE_KEYS.includes(s)));
  if (existing) {
    const already = await DB.prepare('SELECT role FROM org_members WHERE org_id = ? AND user_id = ?').bind(orgId, existing.id).first<{ role: OrgRole }>();
    if (already) throw new Error(`${email} is already in ${org.name}.`);
    await DB.prepare('INSERT INTO org_members (org_id, user_id, role, added_by, created) VALUES (?, ?, ?, ?, ?)').bind(orgId, existing.id, role, by.id, now).run();
    await grantServices(existing.id, svc, by.id);
    await syncOrgProjects(orgId);
  } else {
    await DB.prepare('UPDATE org_invites SET revoked = 1 WHERE org_id = ? AND email = ? AND accepted_by IS NULL').bind(orgId, email).run();
    await DB.prepare('INSERT INTO org_invites (id, org_id, email, role, services, invited_by, created) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(id(), orgId, email, role, svc, by.id, now).run();
  }
  const first = services.find((s) => SERVICE_KEYS.includes(s));
  const href = first ? SERVICE_INFO[first].url() : `${origin}${url(`companies?org=${orgId}`)}`;
  const who = by.name || by.email || 'Someone';
  await sendMail(email, `${who} added you to ${org.name}`, layout({
    title: `You're in ${org.name}`,
    lines: [
      `${who} has added you to the company <b>${org.name}</b> with <b>${role === 'pro' ? 'Pro' : 'Basic'}</b> access${role === 'pro' ? ' (you can edit the company’s things)' : ' (you can view the company’s things)'}.`,
      first ? `It also gives you access to ${SERVICE_INFO[first].name}. ${SERVICE_INFO[first].text}.` : 'Companies are shared across Nassau’s services: Probe, Viztus Studio and Chopper.',
      `Sign in with this email address (${email}), with Google or with a code sent to the address.`,
    ],
    button: { text: first ? `Open ${SERVICE_INFO[first].name}` : `Open ${org.name}`, href },
    footer: `You get this because ${by.email || 'someone'} added ${email}.`,
  })).catch(() => null);
  return { granted: !!existing };
}

/** Changes a role. Only the owner does it; making someone owner hands the company over (the old owner becomes Pro). */
export async function setOrgRole(by: User, byRole: OrgRole | null, orgId: string, userId: string, role: OrgRole) {
  if (byRole !== 'owner') throw new Error('Only the owner changes roles.');
  const DB = db();
  const target = await DB.prepare('SELECT role FROM org_members WHERE org_id = ? AND user_id = ?').bind(orgId, userId).first<{ role: OrgRole }>();
  if (!target) throw new Error('That person isn’t in the company.');
  if (target.role === 'owner') throw new Error('Hand the company over by making someone else owner.');
  if (role === 'owner') {
    await DB.batch([
      DB.prepare("UPDATE org_members SET role = 'pro' WHERE org_id = ? AND role = 'owner'").bind(orgId),
      DB.prepare("UPDATE org_members SET role = 'owner' WHERE org_id = ? AND user_id = ?").bind(orgId, userId),
    ]);
  } else await DB.prepare('UPDATE org_members SET role = ? WHERE org_id = ? AND user_id = ?').bind(role, orgId, userId).run();
  await syncOrgProjects(orgId);
}

export async function removeFromOrg(by: User, byRole: OrgRole | null, orgId: string, userId: string) {
  const DB = db();
  const target = await DB.prepare('SELECT role FROM org_members WHERE org_id = ? AND user_id = ?').bind(orgId, userId).first<{ role: OrgRole }>();
  if (!target) return;
  const self = userId === by.id;
  if (target.role === 'owner') throw new Error(self ? 'Hand the company over to someone else before you leave.' : 'The owner can’t be removed.');
  if (!self && !(byRole === 'owner' || (byRole === 'pro' && target.role === 'basic'))) throw new Error('Pro members can remove Basic members; the owner can remove anyone.');
  await DB.prepare('DELETE FROM org_members WHERE org_id = ? AND user_id = ?').bind(orgId, userId).run();
  await syncOrgProjects(orgId);
}

export async function revokeOrgInvite(byRole: OrgRole | null, orgId: string, inviteId: string) {
  if (!can.invite(byRole)) throw new Error('Only the owner and Pro members can withdraw invitations.');
  await db().prepare('UPDATE org_invites SET revoked = 1 WHERE id = ? AND org_id = ?').bind(inviteId, orgId).run();
}

// ---------- Probe projects connected to a company ----------

/** Connects one of the person's own Probe projects (they must own it, and be owner or Pro in the company). */
export async function connectProject(u: User, orgId: string, projectId: string, on: boolean) {
  const DB = db();
  const r = await orgRole(u, orgId);
  if (!can.invite(r)) throw new Error('Only the owner and Pro members connect projects.');
  const m = await DB.prepare('SELECT role FROM project_members WHERE project_id = ? AND user_id = ?').bind(projectId, u.id).first<{ role: string }>();
  if (m?.role !== 'owner' && !isServiceOwner(u)) throw new Error('Only the project owner can connect a project to a company.');
  await DB.prepare('UPDATE projects SET org_id = ? WHERE id = ?').bind(on ? orgId : null, projectId).run();
  if (!on) await DB.prepare('DELETE FROM project_members WHERE project_id = ? AND via_org = ?').bind(projectId, orgId).run();
  await syncOrgProjects(orgId);
}

/**
 * Makes the members of the company's projects follow the company: everyone in it has access to its
 * connected projects (owner and Pro as Pro, Basic as Basic); those who left lose the access they got
 * through the company. People who were members on their own keep their own membership.
 */
export async function syncOrgProjects(orgId: string) {
  const DB = db();
  const org = await getOrg(orgId);
  const projects = (await DB.prepare('SELECT id FROM projects WHERE org_id = ?').bind(orgId).all<{ id: string }>()).results ?? [];
  const members = org && !org.archived ? (await DB.prepare('SELECT user_id, role FROM org_members WHERE org_id = ?').bind(orgId).all<{ user_id: string; role: OrgRole }>()).results ?? [] : [];
  const now = Date.now();
  for (const p of projects) {
    const stmts = [DB.prepare(`DELETE FROM project_members WHERE project_id = ? AND via_org = ? AND user_id NOT IN (SELECT user_id FROM org_members WHERE org_id = ?)`).bind(p.id, orgId, org && !org.archived ? orgId : '')];
    for (const m of members) {
      const access = m.role === 'basic' ? 'basic' : 'pro';
      stmts.push(DB.prepare(`INSERT INTO project_members (project_id, user_id, access, role, added_by, created, via_org) VALUES (?, ?, ?, 'member', ?, ?, ?)
          ON CONFLICT (project_id, user_id) DO UPDATE SET access = excluded.access WHERE project_members.via_org = excluded.via_org`).bind(p.id, m.user_id, access, org!.created_by, now, orgId));
    }
    await DB.batch(stmts);
  }
}

/** Company names tours are shared under in Viztus Studio, for the companies where the person is owner or Pro. */
export async function viztusCompaniesOf(u: User): Promise<string[]> {
  const r = (await db().prepare(`SELECT o.viztus_company FROM orgs o JOIN org_members m ON m.org_id = o.id
      WHERE m.user_id = ? AND m.role IN ('owner', 'pro') AND o.archived IS NULL AND o.viztus_company IS NOT NULL`).bind(u.id).all<{ viztus_company: string }>()).results ?? [];
  return r.map((x) => x.viztus_company);
}

export async function viztusToursOf(company: string | null) {
  if (!company) return 0;
  const r = await db().prepare('SELECT COUNT(*) AS n FROM intus_tours WHERE company = ?').bind(company).first<{ n: number }>();
  return r?.n ?? 0;
}
