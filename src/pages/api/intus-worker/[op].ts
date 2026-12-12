// The GPU workers' side of Viztus processing. Every call carries `Authorization: Bearer <INTUS_WORKER_KEY>`;
// a worker names itself (worker=…) when it claims a job and must use the same name for everything after.
//
//   POST claim            { worker, versions: [...], job? }      → the job, or 204 when there is none
//   GET  input            ?job&worker&file=<upload id>           → the uploaded file (Range requests work)
//   GET  existing         ?job&worker                            → the tour's current tour.json (keeps its rooms), or 404
//   POST progress         { job, worker, step, progress, log }   → { cancel }
//   PUT  output           ?job&worker&name                       → one tour file (up to 90 MB)
//   POST output-start     { job, worker, name }                  → { upload } for a larger file …
//   PUT  output-part      ?job&worker&name&upload&n              → { n, etag }
//   POST output-complete  { job, worker, name, upload, parts }
//   PUT  preview          ?job&worker&step  (body = JPEG)        → a picture of what a step produced (frames, masks …), up to 3 MB
//   GET  dataset          ?job&worker[&name=dataset.tar|base.tar|extras.tar] → a file saved after the cameras and depth (private; Range requests work), or 404
//   (output, output-start, output-part, output-complete take &kind=dataset: dataset.tar, base.tar or extras.tar is then kept privately, not published)
//   POST done             { job, worker, ok, error?, result? }   result.files = the tour's files; others are removed
import type { APIRoute } from 'astro';
import {
  claimJob, chainNext, finishJob, isPreviewStep, OUTPUT_PATH_RE, outputType, PREVIEW_MAX, previewKey, reportProgress, runningJob, toursBucket, uploadsBucket, workerAuthorized,
} from '../../../lib/intus';
import { db } from '../../../lib/server';

const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
const bad = (msg: string, status = 400) => json({ error: msg }, status);
const SINGLE_MAX = 90 * 1024 * 1024;
// The dataset (the photos taken out of a home video, the cameras, depth) is private: it goes to the upload store, never to the public tour store.
const DATASET_RE = /^(dataset|base|extras)\.tar$/;
const datasetKey = (tourId: string, name = 'dataset.tar') => `datasets/${tourId}/${DATASET_RE.test(name) ? name : 'dataset.tar'}`;

async function jobFrom(q: { job?: string | null; worker?: string | null }) {
  if (!q.job || !q.worker) return null;
  const j = await runningJob(String(q.job), String(q.worker));
  return j && j.status === 'running' ? j : null;
}

export const ALL: APIRoute = async ({ request, params, url }) => {
  if (!workerAuthorized(request)) return bad('not authorized', 401);
  const op = String(params.op || ''), m = request.method, sp = url.searchParams;
  const tours = toursBucket(), uploads = uploadsBucket();
  if (!tours || !uploads) return bad('tour store or upload store not connected', 503);
  const isData = sp.get('kind') === 'dataset';
  const target = (tourId: string, name: string) => (isData ? { bucket: uploads, key: datasetKey(tourId, name), ok: DATASET_RE.test(name) } : { bucket: tours, key: `${tourId}/${name}`, ok: OUTPUT_PATH_RE.test(name) });

  if (op === 'claim' && m === 'POST') {
    const b: any = await request.json().catch(() => ({}));
    const worker = String(b.worker || '').trim();
    if (!worker) return bad('name the worker');
    const job = await claimJob(worker, Array.isArray(b.versions) ? b.versions.map(String) : [], b.job ? String(b.job) : undefined);
    return job ? json(job) : new Response(null, { status: 204 });
  }

  if (op === 'input' && m === 'GET') {
    const j = await jobFrom({ job: sp.get('job'), worker: sp.get('worker') });
    if (!j) return bad('no such running job', 404);
    const up = await db().prepare("SELECT r2_key, name, size FROM intus_uploads WHERE id = ? AND tour_id = ? AND status = 'done'").bind(sp.get('file'), j.tour_id).first<{ r2_key: string; name: string; size: number }>();
    if (!up) return bad('no such file', 404);
    const range = request.headers.get('range')?.match(/^bytes=(\d+)-(\d*)$/);
    const offset = range ? Number(range[1]) : 0, end = range?.[2] ? Number(range[2]) : up.size - 1;
    const o = await uploads.get(up.r2_key, range ? { range: { offset, length: end - offset + 1 } } : undefined);
    if (!o || !('body' in o)) return bad('file missing in the upload store', 404);
    const h = new Headers({ 'content-type': 'application/octet-stream', 'accept-ranges': 'bytes', 'content-length': String(end - offset + 1) });
    if (range) h.set('content-range', `bytes ${offset}-${end}/${up.size}`);
    return new Response(o.body, { status: range ? 206 : 200, headers: h });
  }

  if (op === 'dataset' && m === 'GET') {
    const j = await jobFrom({ job: sp.get('job'), worker: sp.get('worker') });
    if (!j) return bad('no such running job', 404);
    const dname = String(sp.get('name') || 'dataset.tar');
    if (!DATASET_RE.test(dname)) return bad('bad file name');
    const head = await uploads.head(datasetKey(j.tour_id, dname));
    if (!head) return bad('no saved dataset', 404);
    const range = request.headers.get('range')?.match(/^bytes=(\d+)-(\d*)$/);
    const offset = range ? Number(range[1]) : 0, end = range?.[2] ? Number(range[2]) : head.size - 1;
    const o = await uploads.get(datasetKey(j.tour_id, dname), range ? { range: { offset, length: end - offset + 1 } } : undefined);
    if (!o || !('body' in o)) return bad('no saved dataset', 404);
    const h = new Headers({ 'content-type': 'application/x-tar', 'accept-ranges': 'bytes', 'content-length': String(end - offset + 1) });
    if (range) h.set('content-range', `bytes ${offset}-${end}/${head.size}`);
    return new Response(o.body, { status: range ? 206 : 200, headers: h });
  }

  if (op === 'existing' && m === 'GET') {
    const j = await jobFrom({ job: sp.get('job'), worker: sp.get('worker') });
    if (!j) return bad('no such running job', 404);
    // settings.editsFrom names another tour whose rooms and start points this one should take over
    // (e.g. the copy made before a new splat was put in); the worker lays them onto the new reconstruction
    let from = '';
    try { from = String(JSON.parse(j.settings || '{}').editsFrom || ''); } catch { /* none */ }
    const id = /^[^/.\s]{1,60}$/.test(from) ? from : j.tour_id;
    const o = await tours.get(`${id}/tour.json`);
    return o ? new Response(o.body, { headers: { 'content-type': 'application/json' } }) : bad('none', 404);
  }

  if (op === 'progress' && m === 'POST') {
    const b: any = await request.json().catch(() => ({}));
    const j = await runningJob(String(b.job || ''), String(b.worker || ''));
    if (!j) return bad('no such job', 404);
    return json(await reportProgress(j, { step: b.step, progress: b.progress, log: typeof b.log === 'string' ? b.log.slice(-8000) : undefined }));
  }

  if (op === 'output' && m === 'PUT') {
    const j = await jobFrom({ job: sp.get('job'), worker: sp.get('worker') });
    const name = String(sp.get('name') || '');
    if (!j) return bad('no such running job', 404);
    const t = target(j.tour_id, name);
    if (!t.ok) return bad('bad file name');
    const len = Number(request.headers.get('content-length') || 0);
    if (!len || len > SINGLE_MAX) return bad('send files over 90 MB in parts (output-start)', 413);
    await t.bucket.put(t.key, request.body!, { httpMetadata: { contentType: isData ? 'application/x-tar' : outputType(name), cacheControl: 'no-cache' } });
    return json({ ok: true });
  }

  if (op === 'output-start' && m === 'POST') {
    const b: any = await request.json().catch(() => ({}));
    const j = await jobFrom(b);
    if (!j) return bad('no such running job', 404);
    const t = target(j.tour_id, String(b.name || ''));
    if (!t.ok) return bad('bad file name');
    const mp = await t.bucket.createMultipartUpload(t.key, { httpMetadata: { contentType: isData ? 'application/x-tar' : outputType(b.name), cacheControl: 'no-cache' } });
    return json({ upload: mp.uploadId });
  }

  if (op === 'output-part' && m === 'PUT') {
    const j = await jobFrom({ job: sp.get('job'), worker: sp.get('worker') });
    const name = String(sp.get('name') || ''), n = Number(sp.get('n'));
    if (!j) return bad('no such running job', 404);
    const t = target(j.tour_id, name);
    if (!t.ok || !(n >= 1 && n <= 10000)) return bad('bad part');
    const part = await t.bucket.resumeMultipartUpload(t.key, String(sp.get('upload'))).uploadPart(n, request.body!);
    return json({ n: part.partNumber, etag: part.etag });
  }

  if (op === 'output-complete' && m === 'POST') {
    const b: any = await request.json().catch(() => ({}));
    const j = await jobFrom(b);
    if (!j) return bad('no such running job', 404);
    const t = target(j.tour_id, String(b.name || ''));
    if (!t.ok || !Array.isArray(b.parts)) return bad('bad request');
    await t.bucket.resumeMultipartUpload(t.key, String(b.upload))
      .complete(b.parts.map((p: any) => ({ partNumber: Number(p.n), etag: String(p.etag) })).sort((x: any, y: any) => x.partNumber - y.partNumber));
    return json({ ok: true });
  }

  if (op === 'preview' && m === 'PUT') {
    const j = await jobFrom({ job: sp.get('job'), worker: sp.get('worker') });
    const step = String(sp.get('step') || '');
    if (!j) return bad('no such running job', 404);
    if (!isPreviewStep(step)) return bad('unknown step');
    const len = Number(request.headers.get('content-length') || 0);
    if (!len || len > PREVIEW_MAX) return bad('a preview is a JPEG up to 3 MB', 413);
    await uploads.put(previewKey(j.id, step), request.body!, { httpMetadata: { contentType: 'image/jpeg' } });
    return json({ ok: true });
  }

  if (op === 'done' && m === 'POST') {
    const b: any = await request.json().catch(() => ({}));
    const j = await runningJob(String(b.job || ''), String(b.worker || ''));
    if (!j) return bad('no such job', 404);
    const files: string[] = Array.isArray(b.result?.files) ? b.result.files.map(String).filter((f: string) => OUTPUT_PATH_RE.test(f)) : [];
    let prep = false;
    try { const js = JSON.parse(j.settings || '{}'); prep = !!js.fixerPrep || !!js.lodOnly || js.chain === 'base'; } catch { /* normal job */ }
    if (b.ok && !prep && !files.includes('tour.json')) return bad('a finished tour needs its tour.json in result.files');
    await finishJob(j, { ok: !!b.ok, error: b.error, result: b.result });
    await chainNext(j, !!b.ok, b.error).catch(() => {});
    if (b.ok && !prep) {
      // Remove what an earlier processing left behind under the same name (older splat formats, work folders).
      const keep = new Set(files.map((f) => `${j.tour_id}/${f}`)), old: string[] = [];
      let cursor: string | undefined;
      do {
        const r = await tours.list({ prefix: `${j.tour_id}/`, cursor });
        old.push(...r.objects.map((o) => o.key).filter((k) => !keep.has(k)));
        cursor = r.truncated ? r.cursor : undefined;
      } while (cursor);
      if (old.length) await tours.delete(old);
    }
    return json({ ok: true });
  }

  return bad('unknown call', 404);
};
