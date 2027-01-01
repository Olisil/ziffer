import type { APIRoute } from 'astro';
import widget from '../tracker/fb.js?raw';

// The tracker loads this only on sites that have switched feedback on in Probe.
export const GET: APIRoute = () =>
  new Response(widget, {
    headers: {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'public, max-age=600',
      'Access-Control-Allow-Origin': '*',
      'X-Content-Type-Options': 'nosniff',
    },
  });
