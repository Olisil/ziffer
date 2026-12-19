// Game environments (Unreal): sessions sent by the Probe package from inside a game.
// A session arrives in small batches of samples (where the player is, how they move, what they look at);
// each batch is added to what the session already holds, so a row never grows with the length of the play.
import { db } from './server';
import { MIN_SECONDS } from './tours';

export const LEVEL_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,59}$/;
export const CELL = 4;            // metres per heat cell, sideways
export const CELL_Z = 2;          // metres per heat cell, in height: low enough to tell two floors apart
const MAX_GAP = 3;                // seconds: a longer pause between two samples is not counted as time on the spot
const PATH_STEP = 1;              // seconds between stored route points
const PATH_MAX = 600;             // route points per session; a longer play is thinned out
const CELLS_MAX = 1500;           // heat cells per layer and session

/** How the player moves: 0 on foot, 1 in the air (jumping, falling, flying), 2 swimming, 3 anything else (vehicle, camera). */
export type Mode = 0 | 1 | 2 | 3;
export type GameData = {
  v: 1; engine: string; dur: number; n: number;
  foot: Record<string, number>; air: Record<string, number>; look: Record<string, number>;   // cell "x,y,z" (older sessions: "x,y") -> seconds or looks
  path: number[][];                                    // t, x, y, mode, z (older sessions have no z)
  secs: [number, number, number, number];              // per mode
  dist: [number, number, number, number];              // metres per mode
  b: [number, number, number, number] | null;          // minX, minY, maxX, maxY of where the player has been
  last: [number, number, number, number] | null;       // t, x, y, z of the newest sample
  step: number;                                        // seconds between route points (doubles when the route is thinned)
};
export const blankGame = (engine = 'unreal'): GameData => ({ v: 1, engine, dur: 0, n: 0, foot: {}, air: {}, look: {}, path: [], secs: [0, 0, 0, 0], dist: [0, 0, 0, 0], b: null, last: null, step: PATH_STEP });

const cellOf = (x: number, y: number, z: number) => `${Math.floor(x / CELL)},${Math.floor(y / CELL)},${Math.floor(z / CELL_Z)}`;
const bump = (m: Record<string, number>, k: string, v: number) => { if (k in m || Object.keys(m).length < CELLS_MAX) m[k] = Math.round(((m[k] || 0) + v) * 10) / 10; };

/**
 * Adds a batch of samples. One sample is "t,x,y,z,yaw,pitch,mode,hx,hy,hz": t in tenths of a second since the session
 * began, positions in centimetres (Unreal units), hx,hy,hz the point the player looks at (empty when it is the sky).
 * Samples are separated by ";". Samples older than the newest one already stored are skipped, so a batch sent twice counts once.
 */
export function addSamples(d: GameData, s: string) {
  let added = 0;
  for (const rec of s.split(';')) {
    if (!rec) continue;
    const f = rec.split(',');
    if (f.length < 7) continue;
    const t = Number(f[0]) / 10, x = Number(f[1]) / 100, y = Number(f[2]) / 100, z = Number(f[3]) / 100;
    const mode = (Number(f[6]) | 0) as Mode;
    if (![t, x, y, z].every(Number.isFinite) || t < 0 || t > 86400 || mode < 0 || mode > 3 || Math.abs(x) > 1e6 || Math.abs(y) > 1e6) continue;
    if (d.last && t <= d.last[0]) continue;
    const dt = d.last ? Math.min(MAX_GAP, t - d.last[0]) : 0;
    if (d.last && t - d.last[0] <= MAX_GAP) d.dist[mode] = Math.round((d.dist[mode] + Math.hypot(x - d.last[1], y - d.last[2], z - d.last[3])) * 10) / 10;
    d.secs[mode] = Math.round((d.secs[mode] + dt) * 10) / 10;
    if (dt > 0) bump(mode === 1 ? d.air : d.foot, cellOf(x, y, z), dt);
    if (f.length >= 10 && f[7] !== '' && f[8] !== '') {
      const hx = Number(f[7]) / 100, hy = Number(f[8]) / 100, hz = Number(f[9]) / 100;
      if ([hx, hy, hz].every(Number.isFinite) && Math.abs(hx) < 1e6 && Math.abs(hy) < 1e6 && Math.abs(hz) < 1e6) bump(d.look, cellOf(hx, hy, hz), 1);
    }
    const lp = d.path[d.path.length - 1];
    if (!lp || t - lp[0] >= d.step) {
      d.path.push([Math.round(t * 10) / 10, Math.round(x * 10) / 10, Math.round(y * 10) / 10, mode, Math.round(z * 10) / 10]);
      if (d.path.length > PATH_MAX) { d.path = d.path.filter((_, i) => i % 2 === 0); d.step *= 2; }
    }
    d.b = d.b ? [Math.min(d.b[0], x), Math.min(d.b[1], y), Math.max(d.b[2], x), Math.max(d.b[3], y)] : [x, y, x, y];
    d.last = [t, x, y, z];
    d.dur = Math.max(d.dur, t);
    d.n++; added++;
  }
  return added;
}

export const parseGame = (text: string | null | undefined): GameData => {
  try { const d = JSON.parse(text || ''); if (d && d.v === 1 && d.foot && d.air && d.look && Array.isArray(d.path)) return d as GameData; } catch { /* start over */ }
  return blankGame();
};

/* ---------- the map picture ---------- */
export type GameMap = { key: string; b: [number, number, number, number] };
export const gameMapOf = (v: string | null | undefined): GameMap | null => {
  try { const m = JSON.parse(v || ''); return m && typeof m.key === 'string' && Array.isArray(m.b) && m.b.length === 4 && m.b.every(Number.isFinite) && m.b[2] > m.b[0] && m.b[3] > m.b[1] ? { key: m.key, b: m.b } : null; } catch { return null; }
};

/* ---------- what the sessions add up to ---------- */
type Row = { sid: string; tour: string; started: number; dur: number; device: string | null; country: string | null; data: string };
export type GameSession = { sid: string; started: number; dur: number; device: string | null; country: string | null; air: number; dist: number; path: number[][] };
const median = (a: number[]) => { if (!a.length) return 0; const b = [...a].sort((x, y) => x - y), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };

export async function gameLevels(env: string) {
  return (await db().prepare(`SELECT tour AS level, COUNT(*) AS sessions, MAX(started) AS last FROM tour_visits WHERE env_id = ? AND dur >= ${MIN_SECONDS} GROUP BY tour ORDER BY last DESC`)
    .bind(env).all<{ level: string; sessions: number; last: number }>()).results;
}

export async function gameTotals(env: string, level: string, from: number, to: number) {
  return (await db().prepare(`SELECT COUNT(*) AS sessions, COALESCE(AVG(dur), 0) AS avg FROM tour_visits WHERE env_id = ? AND tour = ? AND started >= ? AND started < ? AND dur >= ${MIN_SECONDS}`)
    .bind(env, level, from, to).first<{ sessions: number; avg: number }>())!;
}

const SOLID_MAX = 30000;          // cells per layer sent to the 3D map: the ones with most time or looks
/** Seen from above: cells that only differ in height are added together. */
const flat = (m: Map<string, number>): [string, number][] => {
  const o = new Map<string, number>();
  for (const [k, v] of m) { const i = k.indexOf(','), j = k.indexOf(',', i + 1), k2 = j < 0 ? k : k.slice(0, j); o.set(k2, (o.get(k2) || 0) + v); }
  return [...o.entries()];
};
/** With height: only cells that carry one (sessions recorded before heights were stored have none). */
const solid = (m: Map<string, number>): [string, number][] => {
  const o: [string, number][] = [];
  for (const e of m) if (e[0].split(',').length === 3) o.push([e[0], Math.round(e[1] * 10) / 10]);
  return o.length > SOLID_MAX ? o.sort((a, b) => b[1] - a[1]).slice(0, SOLID_MAX) : o;
};

/** Adds up a level's sessions in a period. The newest `limit` are read; heat cells and routes only when asked for. */
export async function gameStats(env: string, level: string, from: number, to: number, opts: { heat?: boolean; bucket?: number; limit?: number; routes?: number } = {}) {
  const limit = opts.limit ?? (opts.heat ? 250 : 1500), routes = opts.routes ?? 60;
  const rows = (await db().prepare(`SELECT sid, tour, started, dur, device, country, data FROM tour_visits
      WHERE env_id = ? AND tour = ? AND started >= ? AND started < ? AND dur >= ${MIN_SECONDS} ORDER BY started DESC LIMIT ?`)
    .bind(env, level, from, to, limit).all<Row>()).results;
  const bucket = opts.bucket ?? 864e5, buckets = Math.max(1, Math.round((to - from) / bucket));
  const counts = Array.from({ length: buckets }, () => 0);
  const seconds: number[] = [], secs = [0, 0, 0, 0], dist = [0, 0, 0, 0];
  const foot = new Map<string, number>(), air = new Map<string, number>(), look = new Map<string, number>();
  const list: GameSession[] = [];
  const devices: Record<string, number> = {};
  let b: number[] | null = null;
  for (const r of rows) {
    const d = parseGame(r.data);
    const dur = Number(d.dur || r.dur || 0);
    seconds.push(dur);
    for (let i = 0; i < 4; i++) { secs[i] += Number(d.secs?.[i]) || 0; dist[i] += Number(d.dist?.[i]) || 0; }
    devices[r.device || 'desktop'] = (devices[r.device || 'desktop'] || 0) + 1;
    const k = Math.floor((r.started - from) / bucket); if (k >= 0 && k < buckets) counts[k]++;
    if (d.b) b = b ? [Math.min(b[0], d.b[0]), Math.min(b[1], d.b[1]), Math.max(b[2], d.b[2]), Math.max(b[3], d.b[3])] : [...d.b];
    if (opts.heat) {
      for (const [c, v] of Object.entries(d.foot)) foot.set(c, (foot.get(c) || 0) + (Number(v) || 0));
      for (const [c, v] of Object.entries(d.air)) air.set(c, (air.get(c) || 0) + (Number(v) || 0));
      for (const [c, v] of Object.entries(d.look)) look.set(c, (look.get(c) || 0) + (Number(v) || 0));
    }
    const all = (d.secs || []).reduce((x, y) => x + (Number(y) || 0), 0);
    list.push({ sid: r.sid, started: r.started, dur, device: r.device, country: r.country, air: all ? (Number(d.secs?.[1]) || 0) / all : 0,
      dist: (d.dist || []).reduce((x, y) => x + (Number(y) || 0), 0), path: opts.heat && list.length < routes ? d.path : [] });
  }
  const n = rows.length, total = secs.reduce((x, y) => x + y, 0);
  return {
    sessions: n, capped: n === limit, counts, bucket,
    median: median(seconds), avg: n ? seconds.reduce((x, y) => x + y, 0) / n : 0,
    secs, dist, airShare: total ? secs[1] / total : 0, footShare: total ? secs[0] / total : 0, total, devices, list, bounds: b,
    foot: flat(foot), air: flat(air), look: flat(look),
    foot3: solid(foot), air3: solid(air), look3: solid(look),
  };
}

/** The levels of an environment and the one the page is about (?l=, else the one played latest). */
export async function pickLevel(env: { id: string }, u: URL) {
  const levels = await gameLevels(env.id);
  const want = u.searchParams.get('l');
  return { levels, id: levels.find((x) => x.level === want)?.level ?? levels[0]?.level ?? null };
}

export const fmtKm = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)} km` : `${Math.round(m)} m`);

/* ---------- the 3D model of a level ---------- */
export const MODEL_MAX = 24 * 1024 * 1024;
export const modelKey = (env: string, level: string) => `game/${env}/model/${level}.glb`;
