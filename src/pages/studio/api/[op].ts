// Viztus Studio's own calls from the browser (signed in, same origin).
//   POST upload-start    { tour, name, size, type }  → { id, partSize, parts }
//   PUT  upload-part     ?id&n   (body = the part)    → { n, etag }   (local development; otherwise parts go to api/intus-upload)
//   POST upload-ticket   { id }                       → { direct } a fresh ticket for an upload that is still going
//   POST upload-complete { id, parts: [{ n, etag }] }
//   POST upload-remove   { id }
//   GET  status          ?tour                        → the tour, its latest job (with its previews) and its uploads (for live progress)
//   GET  preview         ?job&step                    → a job's picture of one step (JPEG)
//   GET  tour-json       ?tour                        → the published tour.json (for the room editor)
//   GET  tour-file       ?tour&file                   → one of the tour's pictures (the plan of a storey)
//   POST tour-map        { tour, map }                → saves the rooms drawn in the room editor; live right away
//   POST copy-step       { tour }                     → { done, have, total } copies some more of a copy's files (called until done)
import type { APIRoute } from 'astro';
import { copyStep, completeUpload, failStaleJobs, renewTicket, getPreview, getTour, hasIntus, latestJob, listPreviews, listUploads, readTourJson, removeUpload, saveMap, startUpload, tourPicture, uploadPart } from '../../../lib/intus';
import { me } from '../../../lib/users';

const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export const ALL: APIRoute = async (ctx) => {
  const u = await me(ctx);
  if (!u || !(await hasIntus(u))) return json({ error: 'No access to Viztus Studio.' }, 403);
  const op = String(ctx.params.op || ''), m = ctx.request.method, sp = ctx.url.searchParams;
  try {
    if (op === 'copy-step' && m === 'POST') {
      const b: any = await ctx.request.json();
      return json(await copyStep(u, String(b.tour || '')));
    }
    if (op === 'upload-start' && m === 'POST') {
      const b: any = await ctx.request.json();
      return json(await startUpload(u, String(b.tour || ''), { name: String(b.name || ''), size: Number(b.size), type: b.type ? String(b.type).slice(0, 80) : undefined }));
    }
    if (op === 'upload-part' && m === 'PUT') {
      const body = ctx.request.headers.get('content-length') ? ctx.request.body! : await ctx.request.arrayBuffer();
      return json(await uploadPart(u, String(sp.get('id') || ''), Number(sp.get('n')), body));
    }
    if (op === 'upload-ticket' && m === 'POST') {
      const b: any = await ctx.request.json();
      return json(await renewTicket(u, String(b.id || '')));
    }
    if (op === 'upload-complete' && m === 'POST') {
      const b: any = await ctx.request.json();
      await completeUpload(u, String(b.id || ''), (Array.isArray(b.parts) ? b.parts : []).map((p: any) => ({ n: Number(p.n), etag: String(p.etag) })));
      return json({ ok: true });
    }
    if (op === 'upload-remove' && m === 'POST') {
      const b: any = await ctx.request.json();
      await removeUpload(u, String(b.id || ''));
      return json({ ok: true });
    }
    if (op === 'status' && m === 'GET') {
      const t = await getTour(u, String(sp.get('tour') || ''));
      if (!t) return json({ error: 'Tour not found.' }, 404);
      await failStaleJobs();
      const j = await latestJob(t.id);
      const ups = await listUploads(t.id);
      return json({
        tour: { id: t.id, status: t.status, published: !!t.published },
        job: j && { id: j.id, status: j.status, step: j.step, progress: j.progress, error: j.error, log: j.log.split('\n').slice(-40).join('\n'), started: j.started, finished: j.finished, version: j.version_id, previews: await listPreviews(j.id).catch(() => []) },
        uploads: ups.map((x) => ({ id: x.id, name: x.name, size: x.size, status: x.status })),
      });
    }
    if (op === 'preview' && m === 'GET') {
      const o = await getPreview(u, String(sp.get('job') || ''), String(sp.get('step') || ''));
      if (!o) return json({ error: 'No such picture.' }, 404);
      return new Response(o.body, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=31536000, immutable' } });
    }
    if (op === 'tour-json' && m === 'GET') {
      const t = await getTour(u, String(sp.get('tour') || ''));
      const tj = t?.published ? await readTourJson(t.id) : null;
      if (!tj) return json({ error: 'This tour is not published yet.' }, 404);
      return json({ tour: tj });
    }
    if (op === 'tour-file' && m === 'GET') {
      const o = await tourPicture(u, String(sp.get('tour') || ''), String(sp.get('file') || ''));
      if (!o) return json({ error: 'No such picture.' }, 404);
      return new Response(o.body, { headers: { 'content-type': o.httpMetadata?.contentType || 'image/webp', 'cache-control': 'private, max-age=60' } });
    }
    if (op === 'tour-map' && m === 'POST') {
      const b: any = await ctx.request.json();
      return json({ ok: true, ...(await saveMap(u, String(b.tour || ''), b.map)) });
    }
    return json({ error: 'Unknown call.' }, 404);
  } catch (e: any) {
    return json({ error: e?.message || String(e) }, 400);
  }
};
