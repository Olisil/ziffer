// The parts of an uploaded video, sent by the browser straight to this deployment's own address.
// (The public address passes through Webflow, where every gigabyte counts against the site's bandwidth.)
// There is no sign-in cookie here: each call carries the ticket that upload-start gave for that one upload.
//
//   PUT part  ?id&n   Authorization: Bearer <ticket>   body = the part   → { n, etag }
import type { APIRoute } from 'astro';
import { uploadPartWithTicket } from '../../../lib/intus';
import { APP_HOME } from '../../../lib/server';

export const ALL: APIRoute = async ({ request, params, url }) => {
  // only pages of the app itself may send parts from a browser
  const origin = request.headers.get('Origin') || '';
  const cors = { 'access-control-allow-origin': origin === APP_HOME || (import.meta.env.DEV && origin) ? origin : APP_HOME, vary: 'Origin', 'cache-control': 'no-store' };
  const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { ...cors, 'content-type': 'application/json' } });
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { ...cors, 'access-control-allow-methods': 'PUT, OPTIONS', 'access-control-allow-headers': 'authorization, content-type', 'access-control-max-age': '86400' } });
  }
  if (params.op !== 'part' || request.method !== 'PUT') return json({ error: 'Unknown call.' }, 404);
  const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  try {
    const body = request.headers.get('content-length') ? request.body! : await request.arrayBuffer();
    return json(await uploadPartWithTicket(String(url.searchParams.get('id') || ''), token, Number(url.searchParams.get('n')), body));
  } catch (e: any) {
    return json({ error: e?.message || 'The part could not be stored.' }, Number(e?.status) || 400);
  }
};
