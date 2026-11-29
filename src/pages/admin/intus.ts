// Admin → Intus is now Admin → Viztus.
import type { APIRoute } from 'astro';
import { url } from '../../lib/server';

export const GET: APIRoute = ({ url: at }) => new Response(null, { status: 301, headers: { location: `${url('admin/viztus')}${at.search}` } });
