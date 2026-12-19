// Sessions from inside a game, sent by the Probe package for Unreal every few seconds:
// POST …/app/api/game/<site key>/collect  {"v":1,"sid":"…","level":"…","dev":"desktop|gamepad|touch|vr","s":"<samples>"}
// The samples are described in lib/games.ts. Each batch is added to the session's row.
import type { APIRoute } from 'astro';
import { addSamples, blankGame, LEVEL_RE, parseGame } from '../../../../lib/games';
import { admitSession } from '../../../../lib/plans';
import { countryOf } from '../../../../lib/relay';
import { db } from '../../../../lib/server';
import { envForKey } from '../../../../lib/site-env';
import { SID_RE } from '../../../../lib/tours';

const MAX_BODY = 60_000;
const DEVICES = new Set(['desktop', 'gamepad', 'touch', 'vr']);
const cors = { 'Access-Control-Allow-Origin': '*' };

export const OPTIONS: APIRoute = () => new Response(null, { status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type' } });

export const POST: APIRoute = async ({ request, params }) => {
  const env = await envForKey(String(params.key || ''));
  if (!env || env.kind !== 'game') return new Response('unknown key', { status: 404, headers: cors });
  const text = await request.text();
  if (text.length > MAX_BODY) return new Response('too big', { status: 413, headers: cors });
  let d: any;
  try { d = JSON.parse(text); } catch { return new Response('bad json', { status: 400, headers: cors }); }
  if (!d || !LEVEL_RE.test(d.level || '') || !SID_RE.test(d.sid || '') || typeof d.s !== 'string') return new Response('bad', { status: 400, headers: cors });
  const now = Date.now();
  const device = DEVICES.has(d.dev) ? d.dev : 'desktop';
  if (!(await admitSession(env.project_id, 'tour_visits', d.sid))) return new Response(null, { status: 204, headers: cors });
  const old = await db().prepare('SELECT env_id, tour, data FROM tour_visits WHERE sid = ?').bind(d.sid).first<{ env_id: string; tour: string; data: string }>();
  if (old && (old.env_id !== env.id || old.tour !== d.level)) return new Response('bad', { status: 400, headers: cors });
  const data = old ? parseGame(old.data) : blankGame(typeof d.engine === 'string' ? d.engine.slice(0, 24) : 'unreal');
  addSamples(data, d.s);
  const started = now - Math.round(data.dur * 1000);
  await db().prepare(`INSERT INTO tour_visits (sid, env_id, tour, started, updated, dur, device, country, data)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
      ON CONFLICT(sid) DO UPDATE SET updated = excluded.updated, dur = MAX(tour_visits.dur, excluded.dur), data = excluded.data, device = excluded.device`)
    .bind(d.sid, env.id, d.level, started, now, data.dur, device, countryOf(request, d.tz), JSON.stringify(data)).run();
  return new Response(null, { status: 204, headers: cors });
};
