// Intus admin became Viztus Studio and moved from /intus to /studio. Old links and bookmarks are sent on.
import type { APIRoute } from 'astro';
import { url } from '../../lib/server';

export const ALL: APIRoute = ({ params, url: at, request }) => {
  const rest = String(params.path || '').replace(/^\/+/, '');
  const to = `${url(rest ? `studio/${rest}` : 'studio')}${at.search}`;
  // 308 keeps the method, so a form sent from a page that was open during the move still arrives
  return new Response(null, { status: request.method === 'GET' || request.method === 'HEAD' ? 301 : 308, headers: { location: to } });
};
