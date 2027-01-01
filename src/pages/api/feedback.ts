import type { APIRoute } from 'astro';
import { countryOf } from '../../lib/relay';
import { db } from '../../lib/server';
import { envForKey, originAllowed, pathOf, str } from '../../lib/site-env';
import { agentOf } from '../../lib/ai';
import { feedbackConfig, feedbackOf } from '../../lib/feedback';

const ID_RE = /^[a-f0-9]{24}$/;
/** One visit can leave a handful of answers, not a flood. */
const MAX_PER_VISIT = 12;
const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max) : '');

// The tracker asks once per visit whether this site has feedback switched on, and how it should look.
export const GET: APIRoute = async ({ url }) => {
  const headers = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=120' };
  const env = await envForKey(url.searchParams.get('k') || '');
  if (!env || env.kind !== 'web') return new Response('{"on":0}', { headers });
  const row = await db().prepare('SELECT feedback FROM environments WHERE id = ?').bind(env.id).first<{ feedback: string | null }>();
  return new Response(JSON.stringify(feedbackConfig(feedbackOf(row?.feedback))), { headers });
};

// An answer: a rating with an optional comment, or yes/no to "Was this page helpful?".
export const POST: APIRoute = async ({ request }) => {
  const origin = request.headers.get('Origin');
  const cors = { 'Access-Control-Allow-Origin': origin || '*', Vary: 'Origin' };
  const text = await request.text();
  if (text.length > 8 * 1024) return new Response('too big', { status: 413, headers: cors });
  let b: any;
  try { b = JSON.parse(text); } catch { return new Response('bad json', { status: 400, headers: cors }); }
  const key = str(b?.k, 64), sid = str(b?.sid, 64), id = str(b?.id, 64), path = pathOf(b?.p);
  const kind = b?.kind === 'help' ? 'help' : b?.kind === 'rate' ? 'rate' : null;
  if (!key || !sid || !ID_RE.test(sid) || !id || !ID_RE.test(id) || !path || !kind) return new Response('bad', { status: 400, headers: cors });
  const env = await envForKey(key);
  if (!env || env.kind !== 'web') return new Response('unknown site', { status: 404, headers: cors });
  if (!originAllowed(origin, env.domain)) return new Response('origin not allowed', { status: 403, headers: cors });
  const ua = request.headers.get('User-Agent') || '';
  if (agentOf(ua) || /bot|crawl|spider|slurp|headless|lighthouse/i.test(ua)) return new Response(null, { status: 204, headers: cors });

  const settings = feedbackOf((await db().prepare('SELECT feedback FROM environments WHERE id = ?').bind(env.id).first<{ feedback: string | null }>())?.feedback);
  if (kind === 'rate' ? !settings.btn : !settings.help) return new Response(null, { status: 204, headers: cors });
  const rating = kind === 'rate' && Number.isInteger(b.r) && b.r >= 1 && b.r <= 5 ? b.r : null;
  const helpful = kind === 'help' && (b.h === 1 || b.h === 0) ? b.h : null;
  if (rating === null && helpful === null) return new Response('bad', { status: 400, headers: cors });
  const DB = db();
  const had = await DB.prepare('SELECT COUNT(*) AS n, SUM(CASE WHEN id = ?3 THEN 1 ELSE 0 END) AS mine FROM feedback WHERE env_id = ?1 AND session_id = ?2').bind(env.id, sid, id).first<{ n: number; mine: number | null }>();
  if (!had?.mine && (had?.n ?? 0) >= MAX_PER_VISIT) return new Response(null, { status: 204, headers: cors });

  const comment = clean(b.c, 1000) || null, sel = clean(b.s, 200) || null, label = sel ? clean(b.lbl, 80) || null : null;
  const ei = sel && Number.isInteger(b.ei) && b.ei >= 0 ? Math.min(b.ei, 400) : null;
  const vw = Number(b.vw) || 0, device = vw && vw < 768 ? 'mobile' : vw && vw < 1024 ? 'tablet' : 'desktop';
  // The same answer can arrive twice: first the choice, then the comment written after it.
  await DB.prepare(`INSERT INTO feedback (id, env_id, session_id, path, ts, kind, rating, helpful, comment, sel, ei, label, device, country)
                    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
                    ON CONFLICT(id) DO UPDATE SET rating = excluded.rating, helpful = excluded.helpful, comment = excluded.comment, sel = excluded.sel, ei = excluded.ei, label = excluded.label
                    WHERE feedback.env_id = excluded.env_id AND feedback.session_id = excluded.session_id`)
    .bind(id, env.id, sid, path, Date.now(), kind, rating, helpful, comment, sel, ei, label, device, countryOf(request, b.tz)).run();
  return new Response(null, { status: 204, headers: cors });
};

export const OPTIONS: APIRoute = ({ request }) =>
  new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': request.headers.get('Origin') || '*', 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' } });
