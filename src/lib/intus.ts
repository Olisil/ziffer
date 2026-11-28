// Intus admin: access, Spirula versions, tours, uploaded material and processing jobs.
//
// Storage:
//   TOURS          the public tour store (R2 bucket intus-tours) — <tour>/tour.json, tour.sog, collision.glb …
//   INTUS_UPLOADS  uploaded videos and photos (R2 bucket intus-uploads-eu, EU jurisdiction) — <tour>/<upload id>/<file>
// Processing runs on GPU workers outside Cloudflare; they talk to /api/intus-worker (see pages/api/intus-worker).
import { env } from 'cloudflare:workers';
import { APP_HOME, BASE, db, id as newId } from './server';
import { isServiceOwner, type User } from './users';

const E = env as any;
export const toursBucket = (): R2Bucket | null => E.TOURS ?? null;
export const uploadsBucket = (): R2Bucket | null => E.INTUS_UPLOADS ?? null;
/** The public Intus viewer; a tour opens at <app>?t=<id>. */
export const appUrl = () => String(E.INTUS_APP_URL || 'https://nassauweb.webflow.io/intus').replace(/\/+$/, '');
export const tourLink = (id: string) => `${appUrl()}?t=${encodeURIComponent(id)}`;
export const workerApi = () => `${APP_HOME}${BASE}/api/intus-worker`;

const all = async <T>(sql: string, ...b: unknown[]) => (await db().prepare(sql).bind(...b).all<T>()).results;
const one = async <T>(sql: string, ...b: unknown[]) => db().prepare(sql).bind(...b).first<T>();

// ---------------------------------------------------------------- access

export type Brand = { eyebrow?: string; color?: string; logo?: string };
export type IntusAccess = {
  user_id: string; enabled: number; country: string | null; company: string | null;
  brand: string | null; versions: string | null; created: number; updated: number;
};
export const brandOf = (a: Pick<IntusAccess, 'brand'> | null): Brand => { try { return a?.brand ? JSON.parse(a.brand) : {}; } catch { return {}; } };
export const versionListOf = (a: Pick<IntusAccess, 'versions'> | null): string[] | null => {
  try { const v = a?.versions ? JSON.parse(a.versions) : null; return Array.isArray(v) ? v.map(String) : null; } catch { return null; }
};

export async function accessRow(userId: string) {
  return one<IntusAccess>('SELECT * FROM intus_access WHERE user_id = ?', userId);
}

/** Whether this person may use Intus admin. The service owner always may. */
export async function hasIntus(u: User | null): Promise<boolean> {
  if (!u) return false;
  if (isServiceOwner(u)) return true;
  const a = await accessRow(u.id).catch(() => null);
  return !!a?.enabled;
}

export async function setAccess(admin: User, userId: string, f: { enabled: boolean; country?: string; company?: string; brand?: Brand; versions?: string[] | null }) {
  if (!isServiceOwner(admin)) throw new Error('Only the service owner can change Intus access.');
  const now = Date.now();
  const country = (f.country || '').trim().toUpperCase().slice(0, 2) || null;
  const company = (f.company || '').trim().slice(0, 120) || null;
  const brand = f.brand ? JSON.stringify({
    eyebrow: (f.brand.eyebrow || '').trim().slice(0, 80) || undefined,
    color: /^#[0-9a-f]{6}$/i.test(f.brand.color || '') ? f.brand.color : undefined,
    logo: /^https:\/\/\S+$/i.test(f.brand.logo || '') ? f.brand.logo!.slice(0, 500) : undefined,
  }) : null;
  const versions = f.versions && f.versions.length ? JSON.stringify(f.versions) : null;
  await db().prepare(`INSERT INTO intus_access (user_id, enabled, country, company, brand, versions, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (user_id) DO UPDATE SET enabled = excluded.enabled, country = excluded.country, company = excluded.company,
        brand = excluded.brand, versions = excluded.versions, updated = excluded.updated`)
    .bind(userId, f.enabled ? 1 : 0, country, company, brand, versions, now, now).run();
}

// ---------------------------------------------------------------- Spirula versions

export type SpirulaVersion = { id: string; label: string; image: string | null; endpoint: string | null; status: 'active' | 'testing' | 'retired'; is_default: number; notes: string | null; created: number };
export const VERSION_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;

export const listVersions = () => all<SpirulaVersion>('SELECT * FROM spirula_versions ORDER BY is_default DESC, created DESC');

/** The versions this person may pick when processing. The owner sees everything not retired. */
export async function versionsFor(u: User): Promise<SpirulaVersion[]> {
  const vs = (await listVersions()).filter((v) => v.status !== 'retired');
  if (isServiceOwner(u)) return vs;
  const allowed = versionListOf(await accessRow(u.id));
  const out = allowed ? vs.filter((v) => allowed.includes(v.id)) : vs.filter((v) => v.is_default);
  return out.length ? out : vs.filter((v) => v.is_default);
}

export async function saveVersion(admin: User, f: { id: string; label: string; image?: string; endpoint?: string; status: string; isDefault: boolean; notes?: string }) {
  if (!isServiceOwner(admin)) throw new Error('Only the service owner can change Spirula versions.');
  if (!VERSION_RE.test(f.id)) throw new Error('A version id is letters, digits, dots and dashes, e.g. v2026.11.12.');
  const status = ['active', 'testing', 'retired'].includes(f.status) ? f.status : 'testing';
  const D = db(), now = Date.now();
  const stmts = [];
  if (f.isDefault) stmts.push(D.prepare('UPDATE spirula_versions SET is_default = 0'));
  stmts.push(D.prepare(`INSERT INTO spirula_versions (id, label, image, endpoint, status, is_default, notes, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET label = excluded.label, image = excluded.image, endpoint = excluded.endpoint, status = excluded.status,
        is_default = excluded.is_default, notes = excluded.notes`)
    .bind(f.id, (f.label || f.id).slice(0, 80), (f.image || '').trim() || null, (f.endpoint || '').trim() || null, status, f.isDefault ? 1 : 0, (f.notes || '').trim().slice(0, 500) || null, now));
  await D.batch(stmts);
  // There is always exactly one default while any version is usable.
  const def = await one<{ n: number }>("SELECT COUNT(*) AS n FROM spirula_versions WHERE is_default = 1 AND status <> 'retired'");
  if (!def?.n) await D.prepare("UPDATE spirula_versions SET is_default = 1 WHERE id = (SELECT id FROM spirula_versions WHERE status = 'active' ORDER BY created DESC LIMIT 1)").run();
}

// ---------------------------------------------------------------- processing settings

// The published tour holds about 2 million splats for computers (32 MB) and at most 600 000 for phones. A splat
// trained with more is thinned to fit, and thinning makes plain walls blotchy: 3 million thinned to a third
// looked worse than 1 million published whole. So the presets stay near what is published.
export const QUALITY = {
  standard: { label: 'Standard', splats: 1_000_000, steps: 30_000, note: '1 million splats. Quickest; published whole.' },
  high: { label: 'High (recommended)', splats: 2_000_000, steps: 50_000, note: '2 million splats. Sharper details; still published whole on computers.' },
  ultra: { label: 'Ultra', splats: 3_000_000, steps: 80_000, note: '3 million splats. Most detail in training, but thinned to fit: plain walls can look blotchier on phones.' },
} as const;
export type Quality = keyof typeof QUALITY;

export type Settings = {
  quality: Quality; removePeople: boolean; removeText: string; fps: number; adaptive: boolean; skipBlurry: boolean;
  depth: boolean; floaters: 'off' | 'mild' | 'moderate'; lite: number; crop: number; eyeHeight: number; start: string; end: string; maxMb?: number; thin?: 'adaptive' | 'uniform'; liteMax?: number;
};
export const DEFAULT_SETTINGS: Settings = {
  quality: 'high', removePeople: true, removeText: 'person; shadow of a person; hand; selfie stick', fps: 3, adaptive: true, skipBlurry: true,
  depth: true, floaters: 'mild', lite: 30, crop: 5, eyeHeight: 1.6, start: '', end: '',
};
const clamp = (n: number, lo: number, hi: number, d: number) => (Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d);
const TIME_RE = /^(\d{1,2}:)?\d{1,2}(:\d{1,2})?(\.\d+)?$/;
export function cleanSettings(f: Record<string, unknown>): Settings {
  const d = DEFAULT_SETTINGS, s = (k: string) => (f[k] === undefined || f[k] === null ? '' : String(f[k]));
  const bool = (k: keyof Settings) => (f[k] === undefined ? (d[k] as boolean) : f[k] === true || f[k] === 'on' || f[k] === '1' || f[k] === 'true');
  return {
    quality: (s('quality') in QUALITY ? s('quality') : d.quality) as Quality,
    removePeople: bool('removePeople'),
    removeText: s('removeText').replace(/[^\p{L}\p{N} ;,'-]/gu, '').slice(0, 200).trim() || d.removeText,
    fps: clamp(Number(s('fps')), 1, 6, d.fps),
    adaptive: bool('adaptive'),
    skipBlurry: bool('skipBlurry'),
    depth: bool('depth'),
    floaters: (['off', 'mild', 'moderate'].includes(s('floaters')) ? s('floaters') : d.floaters) as Settings['floaters'],
    lite: clamp(Number(s('lite')), 15, 60, d.lite),
    crop: clamp(Number(s('crop')), 2, 20, d.crop),
    eyeHeight: clamp(Number(s('eyeHeight')), 1.2, 2, d.eyeHeight),
    start: TIME_RE.test(s('start').trim()) ? s('start').trim() : '',
    end: TIME_RE.test(s('end').trim()) ? s('end').trim() : '',
    // not in the form yet: size limit of the published full version in MB (0 = keep every splat; worker default 32),
    // how splats are thinned to fit it, and the most splats in the light version (worker default 600 000)
    ...(f.maxMb !== undefined && Number.isFinite(Number(f.maxMb)) ? { maxMb: Math.min(200, Math.max(0, Number(f.maxMb))) } : {}),
    ...(f.thin === 'adaptive' || f.thin === 'uniform' ? { thin: f.thin as 'adaptive' | 'uniform' } : {}),
    ...(f.liteMax !== undefined && Number.isFinite(Number(f.liteMax)) ? { liteMax: Math.min(3_000_000, Math.max(100_000, Math.round(Number(f.liteMax)))) } : {}),
  };
}
export const settingsOf = (json: string | null | undefined): Settings => { try { return cleanSettings(json ? JSON.parse(json) : {}); } catch { return DEFAULT_SETTINGS; } };

// ---------------------------------------------------------------- tours

export type Tour = {
  id: string; owner_id: string; company: string | null; title: string; subtitle: string | null; eyebrow: string | null; lang: string;
  status: 'draft' | 'queued' | 'processing' | 'ready' | 'failed'; version_id: string | null; settings: string | null;
  published: number; imported: number; created: number; updated: number;
};
export const TOUR_ID_RE = /^[a-z0-9][a-z0-9-]{0,59}$/;

export function slugify(s: string) {
  return s.toLowerCase().normalize('NFKD').replace(/[åä]/g, 'a').replace(/ö/g, 'o').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'tour';
}

/** Tours this person can see: their own, their company's, or all of them for the service owner. */
export async function listTours(u: User) {
  if (isServiceOwner(u)) return all<Tour & { owner_name: string | null }>('SELECT t.*, COALESCE(u.name, u.email) AS owner_name FROM intus_tours t LEFT JOIN users u ON u.id = t.owner_id ORDER BY t.updated DESC');
  const company = (await accessRow(u.id))?.company;
  return all<Tour & { owner_name: string | null }>(
    `SELECT t.*, COALESCE(u.name, u.email) AS owner_name FROM intus_tours t LEFT JOIN users u ON u.id = t.owner_id
      WHERE t.owner_id = ? OR (? IS NOT NULL AND t.company = ?) ORDER BY t.updated DESC`, u.id, company ?? null, company ?? null);
}

export async function getTour(u: User, tourId: string) {
  if (!TOUR_ID_RE.test(tourId)) return null;
  const t = await one<Tour>('SELECT * FROM intus_tours WHERE id = ?', tourId);
  if (!t) return null;
  if (isServiceOwner(u) || t.owner_id === u.id) return t;
  const company = (await accessRow(u.id))?.company;
  return company && t.company === company ? t : null;
}

async function freeId(base: string) {
  const bucket = toursBucket();
  for (let i = 0; i < 50; i++) {
    const cand = i ? `${base}-${i + 1}` : base;
    const taken = await one('SELECT 1 FROM intus_tours WHERE id = ?', cand);
    if (taken) continue;
    if (bucket && (await bucket.head(`${cand}/tour.json`))) continue;
    return cand;
  }
  return `${base}-${newId(4)}`;
}

export async function createTour(u: User, f: { title: string; subtitle?: string; eyebrow?: string; lang?: string; name?: string }) {
  const title = (f.title || '').trim().slice(0, 120);
  if (!title) throw new Error('Give the tour a title.');
  const a = await accessRow(u.id);
  const tid = await freeId(slugify(f.name || title));
  const now = Date.now();
  await db().prepare(`INSERT INTO intus_tours (id, owner_id, company, title, subtitle, eyebrow, lang, status, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)`)
    .bind(tid, u.id, a?.company ?? null, title, (f.subtitle || '').trim().slice(0, 160) || null,
      ((f.eyebrow ?? brandOf(a).eyebrow) || '').trim().slice(0, 80) || null, f.lang === 'en' ? 'en' : 'sv', now, now).run();
  return tid;
}

// tour.json in the tour store
export async function readTourJson(tourId: string): Promise<any | null> {
  const o = await toursBucket()?.get(`${tourId}/tour.json`);
  if (!o) return null;
  try { return await o.json(); } catch { return null; }
}
async function writeTourJson(tourId: string, t: unknown) {
  await toursBucket()!.put(`${tourId}/tour.json`, JSON.stringify(t, null, 2), {
    httpMetadata: { contentType: 'application/json; charset=utf-8', cacheControl: 'no-cache' },
  });
}

/** Changes the visible texts; a published tour gets them in its tour.json right away. */
export async function updateTour(u: User, tourId: string, f: { title: string; subtitle: string; eyebrow: string; lang: string }) {
  const t = await getTour(u, tourId);
  if (!t) throw new Error('Tour not found.');
  const fields = {
    title: f.title.trim().slice(0, 120) || t.title, subtitle: f.subtitle.trim().slice(0, 160), eyebrow: f.eyebrow.trim().slice(0, 80), lang: f.lang === 'en' ? 'en' : 'sv',
  };
  await db().prepare('UPDATE intus_tours SET title = ?, subtitle = ?, eyebrow = ?, lang = ?, updated = ? WHERE id = ?')
    .bind(fields.title, fields.subtitle || null, fields.eyebrow || null, fields.lang, Date.now(), tourId).run();
  if (t.published && toursBucket()) {
    const tj = await readTourJson(tourId);
    if (tj) await writeTourJson(tourId, { ...tj, ...fields });
  }
}

/** Files of a published tour, for the details page. */
export async function tourFiles(tourId: string) {
  const b = toursBucket();
  if (!b) return [];
  const out: { name: string; size: number; uploaded: number }[] = [];
  let cursor: string | undefined;
  do {
    const r = await b.list({ prefix: `${tourId}/`, cursor });
    for (const o of r.objects) out.push({ name: o.key.slice(tourId.length + 1), size: o.size, uploaded: o.uploaded.getTime() });
    cursor = r.truncated ? r.cursor : undefined;
  } while (cursor);
  return out.filter((f) => !f.name.startsWith('_work/'));
}

/**
 * Copies a tour under a new link name: its row and, when published, every file in the tour store
 * (tour.json gets the new title). The uploaded video stays with the original.
 */
export async function cloneTour(u: User, tourId: string, f: { name: string; title: string }) {
  const t = await getTour(u, tourId);
  if (!t) throw new Error('Tour not found.');
  const title = (f.title || '').trim().slice(0, 120) || `${t.title} (copy)`;
  const want = slugify(f.name || title);
  const nid = await freeId(want);
  const now = Date.now();
  await db().prepare(`INSERT INTO intus_tours (id, owner_id, company, title, subtitle, eyebrow, lang, status, version_id, settings, published, imported, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`)
    .bind(nid, t.owner_id, t.company, title, t.subtitle, t.eyebrow, t.lang, t.published ? 'ready' : 'draft', t.version_id, t.settings, t.published, now, now).run();
  const b = toursBucket();
  if (t.published && b) {
    for (const file of await tourFiles(tourId)) {
      if (file.name === 'tour.json') continue;
      const o = await b.get(`${tourId}/${file.name}`);
      if (!o) continue;
      const { readable, writable } = new FixedLengthStream(o.size);
      const piped = o.body.pipeTo(writable);
      await b.put(`${nid}/${file.name}`, readable, { httpMetadata: o.httpMetadata });
      await piped;
    }
    const tj = await readTourJson(tourId);
    if (tj) await writeTourJson(nid, { ...tj, title });
  }
  return { id: nid, renamed: nid !== want };
}

/**
 * Tours made before Intus admin live only in the tour store. The service owner gets each of them as an
 * imported tour the first time Intus admin is opened (and whenever a new one appears there).
 */
export async function importFromStore(owner: User) {
  const b = toursBucket();
  if (!b || !isServiceOwner(owner)) return 0;
  const prefixes: string[] = [];
  let cursor: string | undefined;
  do {
    const r = await b.list({ delimiter: '/', cursor });
    prefixes.push(...r.delimitedPrefixes.map((p) => p.replace(/\/$/, '')));
    cursor = r.truncated ? r.cursor : undefined;
  } while (cursor);
  const known = new Set((await all<{ id: string }>('SELECT id FROM intus_tours')).map((r) => r.id));
  let added = 0;
  for (const p of prefixes) {
    if (known.has(p) || !TOUR_ID_RE.test(p)) continue;
    const tj = await readTourJson(p);
    if (!tj) continue;
    const head = await b.head(`${p}/tour.json`);
    const at = head?.uploaded.getTime() ?? Date.now();
    await db().prepare(`INSERT OR IGNORE INTO intus_tours (id, owner_id, title, subtitle, eyebrow, lang, status, published, imported, created, updated)
        VALUES (?, ?, ?, ?, ?, ?, 'ready', 1, 1, ?, ?)`)
      .bind(p, owner.id, String(tj.title || p).slice(0, 120), tj.subtitle ? String(tj.subtitle).slice(0, 160) : null,
        tj.eyebrow ? String(tj.eyebrow).slice(0, 80) : null, tj.lang === 'en' ? 'en' : 'sv', at, at).run();
    added++;
  }
  return added;
}

// ---------------------------------------------------------------- uploads

export type Upload = { id: string; tour_id: string; name: string; size: number; type: string | null; r2_key: string; upload_id: string | null; status: 'uploading' | 'done'; created: number };
export const PART_SIZE = 32 * 1024 * 1024; // every part but the last is exactly this size (R2 needs equal parts)
export const MAX_UPLOAD = 40 * 1024 ** 3;
const ACCEPT = /\.(osv|insv|360|mp4|mov|m4v|mkv|avi|lrv|jpg|jpeg|png|tif|tiff|heic|dng|webp|ply)$/i;
/** With a finished splat (.ply) come the cameras of its dataset: sparse/0 and the training run's scene_transform.json. */
export const CAMERA_FILES = ['images.bin', 'images.txt', 'cameras.bin', 'cameras.txt', 'points3D.bin', 'points3D.txt', 'gauge.txt', 'scene_transform.json'];
export const isSplatFile = (name: string) => /\.ply$/i.test(name);
const acceptable = (name: string) => ACCEPT.test(name) || CAMERA_FILES.includes(name);

export const listUploads = (tourId: string) => all<Upload>('SELECT * FROM intus_uploads WHERE tour_id = ? ORDER BY created', tourId);

export async function startUpload(u: User, tourId: string, f: { name: string; size: number; type?: string }) {
  const t = await getTour(u, tourId);
  if (!t) throw new Error('Tour not found.');
  const b = uploadsBucket();
  if (!b) throw new Error('The upload store is not connected yet (INTUS_UPLOADS).');
  const name = String(f.name || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 160);
  if (!name || !acceptable(name)) throw new Error(`${name || 'This file'}: only videos, photos, or a finished splat (.ply) with images.bin and scene_transform.json can be uploaded.`);
  const size = Number(f.size);
  if (!(size > 0) || size > MAX_UPLOAD) throw new Error(`${name}: files up to 40 GB.`);
  const uid = newId(10), key = `${tourId}/${uid}/${name}`;
  const mp = await b.createMultipartUpload(key, { httpMetadata: { contentType: f.type || 'application/octet-stream' } });
  await db().prepare(`INSERT INTO intus_uploads (id, tour_id, name, size, type, r2_key, upload_id, status, created) VALUES (?, ?, ?, ?, ?, ?, ?, 'uploading', ?)`)
    .bind(uid, tourId, name, size, f.type || null, key, mp.uploadId, Date.now()).run();
  return { id: uid, partSize: PART_SIZE, parts: Math.ceil(size / PART_SIZE) };
}

async function ownUpload(u: User, uploadId: string) {
  const up = await one<Upload>('SELECT * FROM intus_uploads WHERE id = ?', uploadId);
  if (!up || !(await getTour(u, up.tour_id))) throw new Error('Upload not found.');
  return up;
}

export async function uploadPart(u: User, uploadId: string, n: number, body: ReadableStream | ArrayBuffer) {
  const up = await ownUpload(u, uploadId);
  if (up.status !== 'uploading' || !up.upload_id) throw new Error('This upload is already finished.');
  if (!(n >= 1 && n <= 10000)) throw new Error('Bad part number.');
  const part = await uploadsBucket()!.resumeMultipartUpload(up.r2_key, up.upload_id).uploadPart(n, body);
  return { n: part.partNumber, etag: part.etag };
}

export async function completeUpload(u: User, uploadId: string, parts: { n: number; etag: string }[]) {
  const up = await ownUpload(u, uploadId);
  if (up.status === 'done') return;
  const mp = uploadsBucket()!.resumeMultipartUpload(up.r2_key, up.upload_id!);
  await mp.complete(parts.sort((a, b) => a.n - b.n).map((p) => ({ partNumber: p.n, etag: p.etag })));
  await db().prepare("UPDATE intus_uploads SET status = 'done', upload_id = NULL WHERE id = ?").bind(uploadId).run();
  await db().prepare('UPDATE intus_tours SET updated = ? WHERE id = ?').bind(Date.now(), up.tour_id).run();
}

export async function removeUpload(u: User, uploadId: string) {
  const up = await ownUpload(u, uploadId);
  const b = uploadsBucket();
  if (b) {
    if (up.status === 'uploading' && up.upload_id) await b.resumeMultipartUpload(up.r2_key, up.upload_id).abort().catch(() => {});
    else await b.delete(up.r2_key).catch(() => {});
  }
  await db().prepare('DELETE FROM intus_uploads WHERE id = ?').bind(uploadId).run();
}

// ---------------------------------------------------------------- jobs

export type Job = {
  id: string; tour_id: string; version_id: string; settings: string; status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  step: string | null; progress: number; log: string; worker: string | null; dispatch: string | null; error: string | null; result: string | null;
  created_by: string; created: number; started: number | null; heartbeat: number | null; finished: number | null;
};
export const STEPS = [
  ['frames', 'Frames'], ['masks', 'Masks'], ['cameras', 'Camera positions'], ['depth', 'Depth and normals'],
  ['training', 'Training'], ['tour', 'Building the tour'], ['upload', 'Publishing'],
] as const;
/** A running job whose worker has been silent this long has stopped. */
export const STALE_MS = 20 * 60e3;

export async function failStaleJobs() {
  const now = Date.now();
  const stale = await all<{ id: string; tour_id: string }>("SELECT id, tour_id FROM intus_jobs WHERE status = 'running' AND COALESCE(heartbeat, started, created) < ?", now - STALE_MS);
  for (const j of stale) {
    await db().batch([
      db().prepare("UPDATE intus_jobs SET status = 'failed', error = 'The processing computer stopped answering.', finished = ? WHERE id = ? AND status = 'running'").bind(now, j.id),
      db().prepare("UPDATE intus_tours SET status = 'failed', updated = ? WHERE id = ? AND status IN ('queued', 'processing')").bind(now, j.tour_id),
    ]);
  }
}

export const latestJob = (tourId: string) => one<Job>('SELECT * FROM intus_jobs WHERE tour_id = ? ORDER BY created DESC LIMIT 1', tourId);
export const jobsOf = (tourId: string) => all<Job>('SELECT * FROM intus_jobs WHERE tour_id = ? ORDER BY created DESC LIMIT 20', tourId);

export async function startJob(u: User, tourId: string, versionId: string, settings: Settings) {
  const t = await getTour(u, tourId);
  if (!t) throw new Error('Tour not found.');
  const v = (await versionsFor(u)).find((x) => x.id === versionId);
  if (!v) throw new Error('That Spirula version is not available to you.');
  const ups = (await listUploads(tourId)).filter((x) => x.status === 'done');
  if (!ups.length) throw new Error('Upload the video or photos first.');
  if (ups.length < (await listUploads(tourId)).length) throw new Error('Wait until every file has finished uploading.');
  const running = await one("SELECT 1 FROM intus_jobs WHERE tour_id = ? AND status IN ('queued', 'running')", tourId);
  if (running) throw new Error('This tour is already being processed.');
  const jid = newId(12), now = Date.now();
  await db().batch([
    db().prepare('INSERT INTO intus_jobs (id, tour_id, version_id, settings, status, created_by, created) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(jid, tourId, v.id, JSON.stringify(settings), 'queued', u.id, now),
    db().prepare("UPDATE intus_tours SET status = 'queued', version_id = ?, settings = ?, updated = ? WHERE id = ?").bind(v.id, JSON.stringify(settings), now, tourId),
  ]);
  const dispatch = await dispatchToCloud(v, jid).catch((e) => `error: ${String(e?.message || e).slice(0, 200)}`);
  if (dispatch) await db().prepare('UPDATE intus_jobs SET dispatch = ? WHERE id = ?').bind(dispatch, jid).run();
  return jid;
}

export async function cancelJob(u: User, jobId: string) {
  const j = await one<Job>('SELECT * FROM intus_jobs WHERE id = ?', jobId);
  if (!j || !(await getTour(u, j.tour_id))) throw new Error('Job not found.');
  if (j.status !== 'queued' && j.status !== 'running') return;
  const now = Date.now();
  await db().batch([
    db().prepare("UPDATE intus_jobs SET status = 'cancelled', finished = ? WHERE id = ?").bind(now, jobId),
    db().prepare("UPDATE intus_tours SET status = CASE WHEN published = 1 THEN 'ready' ELSE 'draft' END, updated = ? WHERE id = ?").bind(now, j.tour_id),
  ]);
  const v = await one<SpirulaVersion>('SELECT * FROM spirula_versions WHERE id = ?', j.version_id);
  if (v?.endpoint && j.dispatch && !j.dispatch.startsWith('error') && E.RUNPOD_API_KEY)
    await fetch(`https://api.runpod.ai/v2/${v.endpoint}/cancel/${j.dispatch}`, { method: 'POST', headers: { authorization: `Bearer ${E.RUNPOD_API_KEY}` } }).catch(() => {});
}

/**
 * Starts a GPU for the job when the version has a cloud endpoint (RunPod serverless). The worker then claims
 * exactly this job. Without an endpoint the job waits for any polling worker that runs this version.
 */
async function dispatchToCloud(v: SpirulaVersion, jobId: string): Promise<string | null> {
  if (!v.endpoint || !E.RUNPOD_API_KEY) return null;
  const r = await fetch(`https://api.runpod.ai/v2/${v.endpoint}/run`, {
    method: 'POST',
    headers: { authorization: `Bearer ${E.RUNPOD_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ input: { job: jobId, api: workerApi() } }),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || !j.id) throw new Error(`GPU cloud answered ${r.status}: ${JSON.stringify(j).slice(0, 160)}`);
  return String(j.id);
}

// ---------------------------------------------------------------- the worker side (called from /api/intus-worker)

/** Checks a worker's key (Authorization: Bearer <INTUS_WORKER_KEY>). */
export function workerAuthorized(req: Request) {
  const key = String(E.INTUS_WORKER_KEY || '');
  const got = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (key.length < 24 || got.length !== key.length) return false;
  let diff = 0;
  for (let i = 0; i < key.length; i++) diff |= key.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

/** Hands the oldest queued job (or the named one) to a worker that runs one of the given versions. */
export async function claimJob(worker: string, versions: string[], jobId?: string) {
  await failStaleJobs();
  const now = Date.now();
  const cand = jobId
    ? await one<Job>("SELECT * FROM intus_jobs WHERE id = ? AND status = 'queued'", jobId)
    : versions.length
      ? await one<Job>(`SELECT * FROM intus_jobs WHERE status = 'queued' AND version_id IN (${versions.map(() => '?').join(',')}) ORDER BY created LIMIT 1`, ...versions)
      : null;
  if (!cand) return null;
  const r = await db().prepare("UPDATE intus_jobs SET status = 'running', worker = ?, started = ?, heartbeat = ? WHERE id = ? AND status = 'queued'")
    .bind(worker.slice(0, 80), now, now, cand.id).run();
  if (!r.meta.changes) return null; // another worker was quicker
  await db().prepare("UPDATE intus_tours SET status = 'processing', updated = ? WHERE id = ?").bind(now, cand.tour_id).run();
  const t = (await one<Tour>('SELECT * FROM intus_tours WHERE id = ?', cand.tour_id))!;
  const inputs = (await listUploads(cand.tour_id)).filter((x) => x.status === 'done').map((x) => ({ id: x.id, name: x.name, size: x.size, type: x.type }));
  return {
    id: cand.id, version: cand.version_id, settings: settingsOf(cand.settings), inputs,
    tour: { id: t.id, title: t.title, subtitle: t.subtitle ?? '', eyebrow: t.eyebrow ?? '', lang: t.lang, published: !!t.published },
    quality: QUALITY[settingsOf(cand.settings).quality],
  };
}

export async function runningJob(jobId: string, worker: string) {
  const j = await one<Job>('SELECT * FROM intus_jobs WHERE id = ?', jobId);
  if (!j || j.worker !== worker.slice(0, 80)) return null;
  return j;
}

/** Progress from the worker. Returns whether the job was cancelled, so the worker can stop. */
export async function reportProgress(j: Job, f: { step?: string; progress?: number; log?: string }) {
  if (j.status !== 'running') return { cancel: true };
  const log = (j.log + (f.log ? `${f.log.replace(/\r/g, '')}\n` : '')).split('\n').slice(-200).join('\n');
  await db().prepare('UPDATE intus_jobs SET step = COALESCE(?, step), progress = ?, log = ?, heartbeat = ? WHERE id = ?')
    .bind(f.step && STEPS.some(([k]) => k === f.step) ? f.step : null, clamp(Number(f.progress), 0, 1, j.progress), log, Date.now(), j.id).run();
  return { cancel: false };
}

export async function finishJob(j: Job, f: { ok: boolean; error?: string; result?: unknown }) {
  const now = Date.now();
  if (j.status !== 'running') return;
  if (f.ok) {
    await db().batch([
      db().prepare("UPDATE intus_jobs SET status = 'done', progress = 1, result = ?, finished = ?, heartbeat = ? WHERE id = ?").bind(JSON.stringify(f.result ?? {}).slice(0, 4000), now, now, j.id),
      db().prepare("UPDATE intus_tours SET status = 'ready', published = 1, updated = ? WHERE id = ?").bind(now, j.tour_id),
    ]);
  } else {
    await db().batch([
      db().prepare("UPDATE intus_jobs SET status = 'failed', error = ?, finished = ?, heartbeat = ? WHERE id = ?").bind(String(f.error || 'Processing failed.').slice(0, 1000), now, now, j.id),
      db().prepare("UPDATE intus_tours SET status = CASE WHEN published = 1 THEN 'ready' ELSE 'failed' END, updated = ? WHERE id = ?").bind(now, j.tour_id),
    ]);
  }
}

/** Where a worker may write: only the tour's own folder, plain file names (plan-0.webp, tour.sog …). */
export const OUTPUT_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
export const OUTPUT_TYPES: Record<string, string> = {
  '.json': 'application/json; charset=utf-8', '.sog': 'application/octet-stream', '.ply': 'application/octet-stream',
  '.glb': 'model/gltf-binary', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg',
};
export const outputType = (name: string) => OUTPUT_TYPES[(name.match(/\.[a-z0-9]+$/i)?.[0] || '').toLowerCase()] || 'application/octet-stream';

// ---------------------------------------------------------------- previews (pictures per step, in the EU upload store)

export const PREVIEW_STEPS = [
  ['frames', 'Frames'], ['masks', 'What is removed'], ['cameras', 'Camera positions from above'], ['depth', 'Depth and normals'],
  ['training', 'The splat from above'], ['tour', 'The uploaded splat from above'],
] as const;
export const PREVIEW_MAX = 3 * 1024 * 1024;
export const isPreviewStep = (s: string) => PREVIEW_STEPS.some(([k]) => k === s);
export const previewKey = (jobId: string, step: string) => `previews/${jobId}/${step}.jpg`;

/** The pictures a job has sent, in step order, with when each was last replaced. */
export async function listPreviews(jobId: string) {
  const b = uploadsBucket();
  if (!b) return [];
  const r = await b.list({ prefix: `previews/${jobId}/` });
  const at = new Map(r.objects.map((o) => [o.key.slice(`previews/${jobId}/`.length).replace(/\.jpg$/, ''), o.uploaded.getTime()]));
  return PREVIEW_STEPS.filter(([k]) => at.has(k)).map(([k, label]) => ({ step: k, label, t: at.get(k)! }));
}

/** A job's preview for the browser, if this person can see the job's tour. */
export async function getPreview(u: User, jobId: string, step: string) {
  if (!isPreviewStep(step)) return null;
  const j = await one<Job>('SELECT * FROM intus_jobs WHERE id = ?', jobId);
  if (!j || !(await getTour(u, j.tour_id))) return null;
  return uploadsBucket()?.get(previewKey(jobId, step)) ?? null;
}

// ---------------------------------------------------------------- pages

/** For Intus admin pages: the signed-in person with access, or a redirect / 404. */
export async function requireIntus(Astro: import('astro').AstroGlobal): Promise<User | Response> {
  const { me } = await import('./users');
  const { url } = await import('./server');
  const u = await me(Astro);
  if (!u) return Astro.redirect(url('sign-in'));
  if (!(await hasIntus(u))) return new Response('Not found', { status: 404 });
  return u;
}

export const STATUS_LABEL: Record<Tour['status'], string> = { draft: 'Draft', queued: 'Queued', processing: 'Processing', ready: 'Ready', failed: 'Failed' };
