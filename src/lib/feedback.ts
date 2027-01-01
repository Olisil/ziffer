// Feedback from visitors on a website: settings, what the browser is told, and the figures for the Feedback view.
import { db } from './server';

export type FeedbackSettings = {
  /** The feedback button on every page. */
  btn: boolean;
  /** br = bottom right, bl = bottom left, re = right edge. */
  pos: 'br' | 'bl' | 're';
  /** The "Was this page helpful?" question at the end of a page. */
  help: boolean;
  /** Path beginnings the question is shown under; empty = every page. */
  pages: string[];
  /** The owner's own wording for the button's question; empty = the standard text in the site's language. */
  q: string;
  look: 'neutral' | 'site';
  /** Used with look = site. */
  color: string;
};
export const FEEDBACK_DEFAULTS: FeedbackSettings = { btn: false, pos: 'br', help: false, pages: [], q: '', look: 'neutral', color: '#3b5bfd' };

const COLOR = /^#[0-9a-f]{6}$/i;
export function feedbackOf(raw: string | null | undefined): FeedbackSettings {
  let j: any = null;
  try { j = raw ? JSON.parse(raw) : null; } catch { j = null; }
  if (!j || typeof j !== 'object') return { ...FEEDBACK_DEFAULTS };
  return {
    btn: !!j.btn,
    pos: j.pos === 'bl' || j.pos === 're' ? j.pos : 'br',
    help: !!j.help,
    pages: Array.isArray(j.pages) ? j.pages.filter((p: unknown) => typeof p === 'string' && p.startsWith('/')).map((p: string) => p.slice(0, 120)).slice(0, 20) : [],
    q: typeof j.q === 'string' ? j.q.slice(0, 80) : '',
    look: j.look === 'site' ? 'site' : 'neutral',
    color: typeof j.color === 'string' && COLOR.test(j.color) ? j.color.toLowerCase() : FEEDBACK_DEFAULTS.color,
  };
}
export const feedbackOn = (s: FeedbackSettings) => s.btn || s.help;
/** "/help, /docs" or one per line → ['/help', '/docs']. */
export const pagesFrom = (text: string) => text.split(/[\s,]+/).map((p) => p.trim()).filter((p) => p.startsWith('/')).map((p) => p.slice(0, 120)).slice(0, 20);

export async function feedbackSettings(envId: string) {
  const row = await db().prepare('SELECT feedback FROM environments WHERE id = ?').bind(envId).first<{ feedback: string | null }>();
  return feedbackOf(row?.feedback);
}
export async function saveFeedbackSettings(envId: string, s: FeedbackSettings) {
  await db().prepare('UPDATE environments SET feedback = ? WHERE id = ?').bind(feedbackOn(s) ? JSON.stringify(s) : null, envId).run();
}
/** What the tracker gets: nothing more than it needs to draw the button and the question. */
export const feedbackConfig = (s: FeedbackSettings) =>
  feedbackOn(s) ? { on: 1, btn: s.btn ? 1 : 0, pos: s.pos, help: s.help ? 1 : 0, pages: s.pages, q: s.q, look: s.look, color: s.color } : { on: 0 };

export type FeedbackFilter = { show?: 'low' | 'text' | 'point'; page?: string };
export type FeedbackRow = {
  id: string; session_id: string; path: string; ts: number; kind: 'rate' | 'help'; rating: number | null; helpful: number | null;
  comment: string | null; label: string | null; device: string | null; country: string | null; has_session: number;
};
const one = async <T>(sql: string, ...b: unknown[]) => (await db().prepare(sql).bind(...b).first<T>())!;
const all = async <T>(sql: string, ...b: unknown[]) => (await db().prepare(sql).bind(...b).all<T>()).results;

function where(env: string, from: number, to: number, f: FeedbackFilter) {
  const w = ['f.env_id = ?', 'f.ts >= ?', 'f.ts < ?'], binds: unknown[] = [env, from, to];
  if (f.page) { w.push('f.path = ?'); binds.push(f.page); }
  if (f.show === 'low') w.push('(f.rating <= 2 OR f.helpful = 0)');
  if (f.show === 'text') w.push("f.comment IS NOT NULL AND f.comment <> ''");
  if (f.show === 'point') w.push('f.sel IS NOT NULL');
  return { where: w.join(' AND '), binds };
}
export async function feedbackSummary(env: string, from: number, to: number) {
  return one<{ total: number; rated: number; avg: number | null; helpAnswers: number; helpYes: number; comments: number }>(
    `SELECT COUNT(*) AS total, COUNT(f.rating) AS rated, AVG(f.rating) AS avg, COUNT(f.helpful) AS helpAnswers, COALESCE(SUM(f.helpful), 0) AS helpYes,
            COALESCE(SUM(CASE WHEN f.comment IS NOT NULL AND f.comment <> '' THEN 1 ELSE 0 END), 0) AS comments
       FROM feedback f WHERE f.env_id = ? AND f.ts >= ? AND f.ts < ?`, env, from, to);
}
export async function feedbackList(env: string, from: number, to: number, f: FeedbackFilter, limit: number, offset: number) {
  const q = where(env, from, to, f);
  return all<FeedbackRow>(
    `SELECT f.id, f.session_id, f.path, f.ts, f.kind, f.rating, f.helpful, f.comment, f.label, f.device, COALESCE(s.country, f.country) AS country,
            CASE WHEN s.id IS NULL THEN 0 ELSE 1 END AS has_session
       FROM feedback f LEFT JOIN sessions s ON s.id = f.session_id AND s.env_id = f.env_id
      WHERE ${q.where} ORDER BY f.ts DESC LIMIT ? OFFSET ?`, ...q.binds, limit, offset);
}
export async function feedbackCount(env: string, from: number, to: number, f: FeedbackFilter) {
  const q = where(env, from, to, f);
  return (await one<{ n: number }>(`SELECT COUNT(*) AS n FROM feedback f WHERE ${q.where}`, ...q.binds)).n;
}
export async function feedbackPages(env: string, from: number, to: number) {
  return all<{ path: string; n: number; avg: number | null; helpAnswers: number; helpYes: number }>(
    `SELECT f.path, COUNT(*) AS n, AVG(f.rating) AS avg, COUNT(f.helpful) AS helpAnswers, COALESCE(SUM(f.helpful), 0) AS helpYes
       FROM feedback f WHERE f.env_id = ? AND f.ts >= ? AND f.ts < ? GROUP BY f.path ORDER BY n DESC, f.path LIMIT 50`, env, from, to);
}
/** What one visit answered, for its session page. */
export async function feedbackOfSession(env: string, sid: string) {
  return all<FeedbackRow>(
    `SELECT f.id, f.session_id, f.path, f.ts, f.kind, f.rating, f.helpful, f.comment, f.label, f.device, f.country, 1 AS has_session
       FROM feedback f WHERE f.env_id = ? AND f.session_id = ? ORDER BY f.ts`, env, sid);
}
/** Removes one answer, for instance when a visitor wrote something personal in a comment. */
export async function deleteFeedback(env: string, id: string) {
  const r = await db().prepare('DELETE FROM feedback WHERE id = ? AND env_id = ?').bind(id, env).run();
  return !!r.meta.changes;
}
