// Shared by the public tracker endpoints: site-key lookup and origin checks.
import { asEnv, db } from './server';

export type SiteEnv = { id: string; domain: string | null; kind: string; verified_at: number | null; project_id: string };
const envCache = new Map<string, { env: SiteEnv | null; at: number }>();

export async function envForKey(key: string): Promise<SiteEnv | null> {
  const hit = envCache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.env;
  const row = await db().prepare('SELECT id, domain, kind, game, verified_at, project_id FROM environments WHERE site_key = ?').bind(key).first<SiteEnv & { game: number }>();
  const env = row ? asEnv(row) : null;
  envCache.set(key, { env, at: Date.now() });
  return env;
}

export function originAllowed(origin: string | null, domain: string | null) {
  if (!origin || !domain) return false;
  try {
    const h = new URL(origin).hostname.toLowerCase();
    return h === domain || h.endsWith(`.${domain}`);
  } catch { return false; }
}

export const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : null);
export const pathOf = (v: unknown) => { const p = str(v, 300); return p && p.startsWith('/') ? p : null; };
export const deviceBucket = (vw: number) => (vw < 768 ? 'mobile' : 'desktop') as 'mobile' | 'desktop';

/** The first visit through a project's own snippet confirms its claim on the site. */
export async function confirmClaim(env: SiteEnv) {
  if (env.verified_at) return false;
  const r = await db().prepare('UPDATE environments SET verified_at = ? WHERE id = ? AND verified_at IS NULL').bind(Date.now(), env.id).run();
  env.verified_at = Date.now();
  return !!r.meta.changes;
}
