// Which Probe environment a Viztus tour's visits are kept in.
// The viewer (viztus.com) sends every visit to one address. A tour can have an environment of its own, chosen on its
// page in Viztus Studio; its visits are then kept there instead. Nothing in the viewer or the tour's files changes.
import { appUrl, getTour } from './intus';
import { db } from './server';
import { originAllowed, type SiteEnv } from './site-env';
import { isServiceOwner, type User } from './users';

const viewerHost = () => new URL(appUrl()).hostname;
/** Where the published tours' files can be read (titles, room names and floor plans), as the viewer's page names it. */
const TOUR_FILES = 'https://pub-3e4122c4b21f4bbda45a2627f41fe31d.r2.dev';

/** The environment a visit belongs in. Only visits from the Viztus viewer are moved: elsewhere the same link name can be another tour. */
export async function envForVisit(named: SiteEnv, origin: string | null, tour: string, sid: string): Promise<SiteEnv> {
  if (!originAllowed(origin, viewerHost())) return named;
  // A visit already under way stays where it began, also when the choice is changed meanwhile.
  const row = await db().prepare(`SELECT e.id, e.domain, e.kind, e.verified_at, e.project_id FROM environments e
      WHERE e.kind = 'tour' AND e.id = COALESCE((SELECT env_id FROM tour_visits WHERE sid = ?1 AND tour = ?2), (SELECT stats_env FROM intus_tours WHERE id = ?2))`)
    .bind(sid, tour).first<SiteEnv>();
  return row ?? named;
}

export type TourEnv = { id: string; name: string; project: string };

/** Virtual tour environments this person may choose: those in projects they can edit. */
export async function tourEnvsFor(u: User) {
  return (await db().prepare(`SELECT e.id, e.name, p.name AS project FROM environments e JOIN projects p ON p.id = e.project_id
      LEFT JOIN project_members m ON m.project_id = p.id AND m.user_id = ?1
      WHERE e.kind = 'tour' AND (m.access = 'pro' OR ?2 = 1) ORDER BY p.name, e.name`).bind(u.id, isServiceOwner(u) ? 1 : 0).all<TourEnv>()).results;
}

/** Keeps the tour's visits in this environment from now on ('' = the viewer's own). With `move`, its earlier visits come along. */
export async function setTourEnv(u: User, tourId: string, envId: string, move: boolean) {
  const t = await getTour(u, tourId);
  if (!t) throw new Error('Tour not found.');
  const mine = await tourEnvsFor(u);
  if (envId && !mine.some((e) => e.id === envId)) throw new Error('Choose one of your virtual tour environments in Probe.');
  const D = db();
  const todo = [D.prepare('UPDATE intus_tours SET stats_env = ? WHERE id = ?').bind(envId || null, tourId)];
  if (envId) {
    todo.push(D.prepare("UPDATE environments SET tours_base = ? WHERE id = ? AND COALESCE(tours_base, '') = ''").bind(TOUR_FILES, envId));
    // Visits only come from environments the person can edit, and that get theirs from the Viztus viewer.
    if (move) todo.push(D.prepare(`UPDATE tour_visits SET env_id = ?1 WHERE tour = ?2 AND env_id <> ?1 AND env_id IN (
        SELECT e.id FROM environments e LEFT JOIN project_members m ON m.project_id = e.project_id AND m.user_id = ?3
        WHERE e.kind = 'tour' AND (e.domain IS NULL OR e.domain = ?5) AND (m.access = 'pro' OR ?4 = 1))`)
      .bind(envId, tourId, u.id, isServiceOwner(u) ? 1 : 0, viewerHost()));
  }
  const r = await D.batch(todo);
  return move && envId ? r[2].meta.changes : 0;
}
