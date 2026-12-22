// Nassau services outside Probe that use Probe's sign-in and get their access from Probe.
// Viztus Studio lives inside Probe (lib/intus.ts); Chopper, the kitchen planner, runs on nassau.se/chopper
// and asks Probe who may use it (pages/api/services.ts). The service owner is always an admin of every service.
import { env } from 'cloudflare:workers';
import { db, id } from './server';
import { isServiceOwner, type User } from './users';
import { esc, layout, sendMail } from './mail';

export type ServiceKey = 'chopper';
export type ServiceRole = 'admin' | 'member';
export const SERVICE_KEYS: ServiceKey[] = ['chopper'];

export const SERVICE_INFO: Record<ServiceKey, { name: string; text: string; url: () => string }> = {
  chopper: {
    name: 'Chopper',
    text: 'Plan kitchens: room, cabinets and photoreal 3D',
    url: () => String((env as any).CHOPPER_URL || 'https://www.nassau.se/chopper/'),
  },
};

// Pages allowed to ask Probe about services from the browser (CORS), and to send writes with a sign-in token.
const ORIGINS = [/^https:\/\/(www\.)?nassau\.se$/, /^http:\/\/localhost:\d+$/];
export const allowedOrigin = (origin: string | null) => !!origin && ORIGINS.some((r) => r.test(origin)) && (!origin.startsWith('http://localhost') || !!import.meta.env.DEV || !!(env as any).ZIFFER_ALLOW_LOCALHOST);
// The services API and the companies API answer Nassau's other services (CORS and sign-in tokens).
export const isServicesApi = (path: string, base: string) => [`${base}/api/services`, `${base}/api/orgs`].some((p) => path === p || path.startsWith(p + '/'));

export function cors(req: Request, res: Response): Response {
  const origin = req.headers.get('Origin');
  if (!allowedOrigin(origin)) return res;
  const out = new Response(res.body, res);
  out.headers.set('Access-Control-Allow-Origin', origin!);
  out.headers.set('Access-Control-Allow-Headers', 'authorization, content-type');
  out.headers.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  out.headers.set('Access-Control-Max-Age', '600');
  out.headers.append('Vary', 'Origin');
  return out;
}

const norm = (e: string) => e.trim().toLowerCase();
const validEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 200;

/** The person's role in a service, or null. Turns a waiting invitation for their verified email into access. */
export async function serviceRole(u: User | null, service: ServiceKey): Promise<ServiceRole | null> {
  if (!u) return null;
  if (isServiceOwner(u)) return 'admin';
  const DB = db();
  const row = await DB.prepare('SELECT role FROM service_access WHERE user_id = ? AND service = ?').bind(u.id, service).first<{ role: ServiceRole }>();
  if (row) return row.role;
  if (!u.email || !u.email_verified) return null;
  const inv = await DB.prepare('SELECT id, role, invited_by FROM service_invites WHERE service = ? AND email = ? AND revoked = 0 AND accepted_by IS NULL ORDER BY created DESC LIMIT 1')
    .bind(service, norm(u.email)).first<{ id: string; role: ServiceRole; invited_by: string }>();
  if (!inv) return null;
  const now = Date.now();
  await DB.batch([
    DB.prepare('INSERT OR IGNORE INTO service_access (user_id, service, role, added_by, created) VALUES (?, ?, ?, ?, ?)').bind(u.id, service, inv.role, inv.invited_by, now),
    DB.prepare('UPDATE service_invites SET accepted_by = ?, accepted_at = ? WHERE service = ? AND email = ? AND accepted_by IS NULL').bind(u.id, now, service, norm(u.email)),
  ]);
  return inv.role;
}

export async function servicesOf(u: User | null): Promise<Record<ServiceKey, ServiceRole | null>> {
  const out = {} as Record<ServiceKey, ServiceRole | null>;
  for (const k of SERVICE_KEYS) out[k] = await serviceRole(u, k).catch(() => null);
  return out;
}

export type ServiceMember = { user_id: string; role: ServiceRole; email: string | null; name: string | null; image_url: string | null; created: number; owner?: boolean };
export type ServiceInvite = { id: string; email: string; role: ServiceRole; created: number };

export async function membersOfService(service: ServiceKey) {
  const DB = db();
  const members = (await DB.prepare(`SELECT a.user_id, a.role, a.created, u.email, u.name, u.image_url FROM service_access a LEFT JOIN users u ON u.id = a.user_id
      WHERE a.service = ? ORDER BY a.created`).bind(service).all<ServiceMember>()).results ?? [];
  const owners = (await DB.prepare("SELECT id AS user_id, email, name, image_url, created FROM users WHERE plan = 'owner' AND email_verified = 1").all<ServiceMember>()).results ?? [];
  const seen = new Set(members.map((m) => m.user_id));
  const all = [...owners.filter((o) => !seen.has(o.user_id)).map((o) => ({ ...o, role: 'admin' as const, owner: true })), ...members];
  const invites = (await DB.prepare('SELECT id, email, role, created FROM service_invites WHERE service = ? AND revoked = 0 AND accepted_by IS NULL ORDER BY created DESC').bind(service).all<ServiceInvite>()).results ?? [];
  return { members: all, invites };
}

/** Gives access at once if the address belongs to someone who has signed in, otherwise leaves an invitation (and an email). */
export async function inviteToService(admin: User, service: ServiceKey, emailIn: string, role: ServiceRole, origin: string) {
  const email = norm(emailIn);
  if (!validEmail(email)) throw new Error('Enter a valid email address.');
  const DB = db();
  const now = Date.now();
  const existing = await DB.prepare('SELECT id, plan FROM users WHERE email = ? AND email_verified = 1 ORDER BY last_seen DESC LIMIT 1').bind(email).first<{ id: string; plan: string }>();
  const info = SERVICE_INFO[service];
  if (existing) {
    await DB.prepare(`INSERT INTO service_access (user_id, service, role, added_by, created) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (user_id, service) DO UPDATE SET role = excluded.role`).bind(existing.id, service, role, admin.id, now).run();
  } else {
    await DB.prepare('UPDATE service_invites SET revoked = 1 WHERE service = ? AND email = ? AND accepted_by IS NULL').bind(service, email).run();
    await DB.prepare('INSERT INTO service_invites (id, service, email, role, invited_by, created) VALUES (?, ?, ?, ?, ?, ?)').bind(id(), service, email, role, admin.id, now).run();
  }
  // Chopper is Swedish, so its invitation is too.
  const by = admin.name || admin.email || 'Nassau';
  const sv = service === 'chopper';
  const sent = await sendMail(email, sv ? `${by} har bjudit in dig till ${info.name}` : `${by} invited you to ${info.name}`, layout(sv ? {
    title: `Du är inbjuden till ${info.name}`,
    lines: [`${esc(by)} har gett dig tillgång till ${info.name}, Nassaus köksplanerare: rita köket, välj skåp och fronter och se det i 3D.`,
      existing ? `Du har redan ett Nassau-konto med den här adressen, så det är bara att öppna ${info.name}.`
        : `Logga in med den här adressen (${esc(email)}), med Google eller med en kod som skickas hit.`,
      'Du ser dina egna kök och kök i företag du är med i.'],
    button: { text: `Öppna ${info.name}`, href: info.url() },
    footer: 'Du får det här för att någon bjöd in dig.',
  } : {
    title: `You're invited to ${info.name}`,
    lines: [`${esc(by)} has given you access to ${info.name}, a Nassau service. ${info.text}.`,
      `Sign in with this email address (${esc(email)}), with Google or with a code sent to the address.`],
    button: { text: `Open ${info.name}`, href: info.url() },
    footer: 'You get this because someone invited you.',
  })).catch(() => ({ ok: false }));
  const mail: 'sent' | 'failed' | 'off' = 'skipped' in sent ? 'off' : sent.ok ? 'sent' : 'failed';
  if (mail === 'failed') console.error('probe: service invite mail failed', service);
  return { granted: !!existing, mail };
}

export async function setServiceRole(service: ServiceKey, userId: string, role: ServiceRole) {
  await db().prepare('UPDATE service_access SET role = ? WHERE user_id = ? AND service = ?').bind(role, userId, service).run();
}
export async function removeFromService(service: ServiceKey, userId: string) {
  await db().prepare('DELETE FROM service_access WHERE user_id = ? AND service = ?').bind(userId, service).run();
}
export async function revokeServiceInvite(service: ServiceKey, inviteId: string) {
  await db().prepare('UPDATE service_invites SET revoked = 1 WHERE id = ? AND service = ?').bind(inviteId, service).run();
}
