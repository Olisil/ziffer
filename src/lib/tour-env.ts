// Which Probe environment a Viztus tour's visits are kept in.
// The viewer (viztus.com) sends every visit to one address. A tour environment in Probe can take tours of its own
// (Settings → Tours); their visits are then kept there instead. Nothing in the viewer or the tour's files changes.
import { accessRow, appUrl, type Tour } from './intus';
import { db } from './server';
import { originAllowed, type SiteEnv } from './site-env';
import type { User } from './users';

const viewerHost = () => new URL(appUrl()).hostname;
/** Where the published tours' files can be read (titles, room names and floor plans), as the viewer's page names it. */
const TOUR_FILES = 'https://pub-3e4122c4b21f4bbda45a2627f41fe31d.r2.dev';

/** The environment a visit belongs in. Only visits from the Viztus viewer are moved: elsewhere the same link name can be another tour. */
export async function envForVisit(named: SiteEnv, origin: string | null, tour: string, sid: string): Promise<SiteEnv> {
  if (!originAllowed(origin, viewerHost())) return named;
  // A visit already under way stays where it began, also when the tour is moved meanwhile.
  const row = await db().prepare(`SELECT e.id, e.domain, e.kind, e.verified_at, e.project_id FROM environments e
      WHERE e.kind = 'tour' AND e.game = 0 AND e.id = COALESCE((SELECT env_id FROM tour_visits WHERE sid = ?1 AND tour = ?2), (SELECT stats_env FROM intus_tours WHERE id = ?2))`)
    .bind(sid, tour).first<SiteEnv>();
  return row ?? named;
}

type Row = Pick<Tour, 'id' | 'title' | 'subtitle' | 'stats_env'> & { env_name: string | null; project_name: string | null };

/**
 * The Viztus tours this person may put in a Probe environment: their own, and their company's. (Not every tour the
 * service owner can open in Studio: those include other customers' tours.)
 */
export async function myTours(u: User) {
  const company = (await accessRow(u.id).catch(() => null))?.company ?? null;
  return (await db().prepare(`SELECT t.id, t.title, t.subtitle, t.stats_env, e.name AS env_name, p.name AS project_name FROM intus_tours t
      LEFT JOIN environments e ON e.id = t.stats_env LEFT JOIN projects p ON p.id = e.project_id
      WHERE t.owner_id = ?1 OR (?2 IS NOT NULL AND t.company = ?2) ORDER BY t.title`).bind(u.id, company).all<Row>()).results;
}

/** The tours kept in this environment. */
export async function toursIn(envId: string) {
  return (await db().prepare('SELECT id, title, subtitle FROM intus_tours WHERE stats_env = ? ORDER BY title').bind(envId).all<Pick<Tour, 'id' | 'title' | 'subtitle'>>()).results;
}

/** Puts one of the person's tours in this tour environment (the caller has checked they may edit it). With `move`, its earlier visits come along. */
export async function addTour(u: User, envId: string, tourId: string, move: boolean) {
  const t = (await myTours(u)).find((x) => x.id === tourId);
  if (!t) throw new Error('Choose one of your tours in Viztus Studio.');
  const D = db();
  const todo = [
    D.prepare('UPDATE intus_tours SET stats_env = ? WHERE id = ?').bind(envId, tourId),
    D.prepare("UPDATE environments SET tours_base = ? WHERE id = ? AND COALESCE(tours_base, '') = ''").bind(TOUR_FILES, envId),
  ];
  // Earlier visits come from the environments that get theirs from the Viztus viewer, in projects the person can edit.
  if (move) todo.push(D.prepare(`UPDATE tour_visits SET env_id = ?1 WHERE tour = ?2 AND env_id <> ?1 AND env_id IN (
      SELECT e.id FROM environments e JOIN project_members m ON m.project_id = e.project_id AND m.user_id = ?3 AND m.access = 'pro'
      WHERE e.kind = 'tour' AND e.game = 0 AND (e.domain IS NULL OR e.domain = ?4))`).bind(envId, tourId, u.id, viewerHost()));
  const r = await D.batch(todo);
  return { title: t.title, moved: move ? r[2].meta.changes : 0 };
}

/** Takes a tour out of this environment. New visits go to the shared one again; those already here stay. */
export async function removeTour(envId: string, tourId: string) {
  await db().prepare('UPDATE intus_tours SET stats_env = NULL WHERE id = ? AND stats_env = ?').bind(tourId, envId).run();
}

/** Where a tour's visits are kept, for its page in Studio. */
export async function statsEnvOf(tourId: string) {
  return db().prepare(`SELECT e.id, e.name, p.name AS project FROM intus_tours t JOIN environments e ON e.id = t.stats_env JOIN projects p ON p.id = e.project_id
      WHERE t.id = ?`).bind(tourId).first<{ id: string; name: string; project: string }>();
}
