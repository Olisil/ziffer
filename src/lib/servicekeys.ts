// Keys for AI agents in Nassau's services (Chopper's MCP connection). A key acts as the person who made
// it, in one service, for as long as they still have access to that service. It is shown once; only its
// hash is kept. The service asks Probe who a key belongs to through api/services, as with a sign-in token.
import { db, id } from './server';
import type { User } from './users';
import { SERVICE_KEYS, type ServiceKey } from './services';

const sha = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
const PREFIX: Record<ServiceKey, string> = { chopper: 'ck_' } as Record<ServiceKey, string>;
export const isServiceKey = (s: string | null | undefined) => !!s && /^ck_[A-Za-z0-9]{32,64}$/.test(s);
export type KeyRow = { id: string; name: string; prefix: string; created: number; last_used: number | null };

export async function createServiceKey(u: User, service: ServiceKey, nameIn: unknown) {
  if (!SERVICE_KEYS.includes(service) || !PREFIX[service]) throw new Error('That service has no agent keys.');
  const n = await db().prepare('SELECT COUNT(*) AS n FROM service_keys WHERE user_id = ? AND service = ? AND revoked IS NULL').bind(u.id, service).first<{ n: number }>();
  if ((n?.n ?? 0) >= 10) throw new Error('You can have at most 10 keys. Remove one first.');
  const bytes = crypto.getRandomValues(new Uint8Array(40));
  const key = PREFIX[service] + [...bytes].map((b) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'[b % 62]).join('');
  const name = (typeof nameIn === 'string' && nameIn.trim() ? nameIn.trim() : 'Claude').slice(0, 60);
  await db().prepare('INSERT INTO service_keys (id, user_id, service, key_hash, prefix, name, created) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(id(), u.id, service, await sha(key), key.slice(0, 7), name, Date.now()).run();
  return { key, name };
}

export async function listServiceKeys(u: User, service: ServiceKey): Promise<KeyRow[]> {
  return (await db().prepare('SELECT id, name, prefix, created, last_used FROM service_keys WHERE user_id = ? AND service = ? AND revoked IS NULL ORDER BY created DESC').bind(u.id, service).all<KeyRow>()).results ?? [];
}

export async function revokeServiceKey(u: User, keyId: string) {
  await db().prepare('UPDATE service_keys SET revoked = ? WHERE id = ? AND user_id = ?').bind(Date.now(), keyId, u.id).run();
}

/** The person behind a key, and the service it is for; null if it is unknown or removed. */
export async function userForServiceKey(key: string): Promise<{ user: User; service: ServiceKey } | null> {
  if (!isServiceKey(key)) return null;
  const DB = db();
  const k = await DB.prepare('SELECT id, user_id, service, last_used FROM service_keys WHERE key_hash = ? AND revoked IS NULL').bind(await sha(key)).first<{ id: string; user_id: string; service: ServiceKey; last_used: number | null }>();
  if (!k) return null;
  const user = await DB.prepare('SELECT * FROM users WHERE id = ?').bind(k.user_id).first<User>();
  if (!user) return null;
  if (!k.last_used || Date.now() - k.last_used > 5 * 60_000) await DB.prepare('UPDATE service_keys SET last_used = ? WHERE id = ?').bind(Date.now(), k.id).run();
  return { user, service: k.service };
}
