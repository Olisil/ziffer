// Shared by the companies API: JSON answers with CORS for Nassau's services, and the role check.
import { cors } from '../../../lib/services';
export const json = (req: Request, status: number, body: unknown) =>
  cors(req, new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } }));
export const bodyOf = async (req: Request) => (await req.json().catch(() => ({}))) as Record<string, unknown>;
