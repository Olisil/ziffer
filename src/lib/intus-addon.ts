// The Viztus Blender add-on's side: personal tokens (made in Studio, pasted into Blender once) and the
// small read-only API it uses to list the person's published tours and learn when one has changed.
import { db, id as newId } from './server';
import { getTour, hasIntus, listTours, toursBucket } from './intus';
import type { User } from './users';

export const TOKEN_RE = /^vzt_[A-Za-z0-9]{40}$/;
export const MAX_TOKENS = 5;
export type AddonToken = { id: string; user_id: string; name: string; hint: string; created: number; last_used: number | null; revoked: number | null };
export const PUBLIC_TOURS = 'https://pub-3e4122c4b21f4bbda45a2627f41fe31d.r2.dev';

const sha = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');

export const listTokens = async (u: User) =>
  (await db().prepare('SELECT id, user_id, name, hint, created, last_used, revoked FROM intus_tokens WHERE user_id = ? AND revoked IS NULL ORDER BY created').bind(u.id).all<AddonToken>()).results;

/** Makes a token and returns it. This is the only time the token itself exists outside the person's Blender. */
export async function createToken(u: User, name: string) {
  const n = await db().prepare('SELECT COUNT(*) AS n FROM intus_tokens WHERE user_id = ? AND revoked IS NULL').bind(u.id).first<{ n: number }>();
  if ((n?.n ?? 0) >= MAX_TOKENS) throw new Error(`You can have ${MAX_TOKENS} tokens. Remove one first.`);
  const token = `vzt_${newId(40)}`;
  await db().prepare('INSERT INTO intus_tokens (id, user_id, name, hash, hint, created) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(newId(8), u.id, name.trim().slice(0, 60) || 'Blender', await sha(token), token.slice(-4), Date.now()).run();
  return token;
}
export const revokeToken = (u: User, tokenId: string) =>
  db().prepare('UPDATE intus_tokens SET revoked = ? WHERE id = ? AND user_id = ?').bind(Date.now(), tokenId, u.id).run();

/** The person a token belongs to, or null (also when they no longer have Studio). */
export async function userForToken(token: string | null): Promise<User | null> {
  if (!token || !TOKEN_RE.test(token)) return null;
  const row = await db().prepare('SELECT id, user_id FROM intus_tokens WHERE hash = ? AND revoked IS NULL').bind(await sha(token)).first<{ id: string; user_id: string }>();
  if (!row) return null;
  const u = await db().prepare('SELECT * FROM users WHERE id = ?').bind(row.user_id).first<User>();
  if (!u || !(await hasIntus(u))) return null;
  await db().prepare('UPDATE intus_tokens SET last_used = ? WHERE id = ?').bind(Date.now(), row.id).run().catch(() => {});
  return u;
}

/** A tour's version as the add-on compares it: changes whenever the published tour.json is written. */
async function versionOf(tourId: string) {
  const h = await toursBucket()?.head(`${tourId}/tour.json`);
  return h ? { version: String(h.etag || '').replace(/"/g, '') || String(h.uploaded?.getTime?.() ?? ''), published: h.uploaded?.getTime?.() ?? null } : null;
}

export async function addonTours(u: User) {
  const tours = (await listTours(u)).filter((t) => t.published).slice(0, 200);
  const out = await Promise.all(tours.map(async (t) => {
    const v = await versionOf(t.id).catch(() => null);
    return v && { id: t.id, title: t.title, subtitle: t.subtitle, eyebrow: t.eyebrow, owner: (t as any).owner_name ?? null, updated: v.published ?? t.updated, version: v.version };
  }));
  return out.filter(Boolean);
}

export async function addonTour(u: User, tourId: string) {
  const t = await getTour(u, tourId);
  if (!t || !t.published) return null;
  const v = await versionOf(t.id);
  if (!v) return null;
  return { id: t.id, title: t.title, subtitle: t.subtitle, version: v.version, updated: v.published, base: `${PUBLIC_TOURS}/${t.id}/` };
}
