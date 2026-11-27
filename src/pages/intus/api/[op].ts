// Intus admin's own calls from the browser (signed in, same origin).
//   POST upload-start    { tour, name, size, type }  → { id, partSize, parts }
//   PUT  upload-part     ?id&n   (body = the part)    → { n, etag }
//   POST upload-complete { id, parts: [{ n, etag }] }
//   POST upload-remove   { id }
//   GET  status          ?tour                        → the tour, its latest job and its uploads (for live progress)
import type { APIRoute } from 'astro';
import { completeUpload, failStaleJobs, getTour, hasIntus, latestJob, listUploads, removeUpload, startUpload, uploadPart } from '../../../lib/intus';
import { me } from '../../../lib/users';

const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export const ALL: APIRoute = async (ctx) => {
  const u = await me(ctx);
  if (!u || !(await hasIntus(u))) return json({ error: 'No access to Intus.' }, 403);
  const op = String(ctx.params.op || ''), m = ctx.request.method, sp = ctx.url.searchParams;
  try {
    if (op === 'upload-start' && m === 'POST') {
      const b: any = await ctx.request.json();
      return json(await startUpload(u, String(b.tour || ''), { name: String(b.name || ''), size: Number(b.size), type: b.type ? String(b.type).slice(0, 80) : undefined }));
    }
    if (op === 'upload-part' && m === 'PUT') {
      const body = ctx.request.headers.get('content-length') ? ctx.request.body! : await ctx.request.arrayBuffer();
      return json(await uploadPart(u, String(sp.get('id') || ''), Number(sp.get('n')), body));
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
        job: j && { id: j.id, status: j.status, step: j.step, progress: j.progress, error: j.error, log: j.log.split('\n').slice(-40).join('\n'), started: j.started, finished: j.finished, version: j.version_id },
        uploads: ups.map((x) => ({ id: x.id, name: x.name, size: x.size, status: x.status })),
      });
    }
    return json({ error: 'Unknown call.' }, 404);
  } catch (e: any) {
    return json({ error: e?.message || String(e) }, 400);
  }
};
