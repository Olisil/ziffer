import { clerkMiddleware } from '@clerk/astro/server';
import { env } from 'cloudflare:workers';
import type { MiddlewareHandler } from 'astro';
import { APP_HOME, BASE, DIRECT_HOME } from './lib/server';
import { LANG_COOKIE, pickLang, translateResponse } from './lib/i18n';
import { relay, relayed, shouldRelay } from './lib/relay';
import { allowedOrigin, cors, isServicesApi } from './lib/services';

// Public, cookieless tracker endpoints never touch Clerk.
// (the game sessions the Probe package for Unreal sends, which carry the environment's key, and Stripe’s webhook, which is verified by its signature, the MCP endpoint, which takes an agent key,
// the Viztus GPU workers, which carry the worker key, the Blender add-on, which carries a personal token, and the parts of an Viztus upload, which carry a ticket)
const isTracker = (p: string) => p === `${BASE}/z.js` || p === `${BASE}/fb.js` || p === `${BASE}/api/feedback` || p === `${BASE}/api/collect` || p === `${BASE}/api/snap` || p === `${BASE}/favicon.svg` || p === `${BASE}/api/stripe/webhook` || p.startsWith(`${BASE}/api/tour/`) || p.startsWith(`${BASE}/api/game/`) || p === `${BASE}/api/mcp` || p.startsWith(`${BASE}/api/mcp/`) || p === `${BASE}/api/migrate/export` || p.startsWith(`${BASE}/api/intus-worker/`) || p.startsWith(`${BASE}/api/intus-upload/`) || p.startsWith(`${BASE}/api/addon/`);
const PUBLIC = [`${BASE}/sign-in`, `${BASE}/sign-up`];
const isPublic = (p: string) => PUBLIC.some((x) => p === x || p.startsWith(x + '/')) || isServicesApi(p, BASE);

const withClerk = clerkMiddleware((auth, context) => {
  const { userId } = auth();
  if (!userId && !isPublic(context.url.pathname)) {
    const back = context.url.pathname + context.url.search;
    return context.redirect(`${BASE}/sign-in?redirect_url=${encodeURIComponent(back)}`);
  }
});

// Local development without Clerk keys: `ZIFFER_DEV_USER=dev_user` in .dev.vars (ignored in production builds).
const devBypass: MiddlewareHandler = (context, next) => {
  (context.locals as any).auth = () => ({ userId: (env as any).ZIFFER_DEV_USER, orgId: null });
  return next();
};

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
// Behind Webflow Cloud's proxy the public host may only appear in the forwarded headers.
function sameOrigin(req: Request, u: URL) {
  const origin = req.headers.get('Origin');
  if (!origin) return false;
  let host: string;
  try { host = new URL(origin).host; } catch { return false; }
  const hosts = [u.host, req.headers.get('X-Forwarded-Host'), req.headers.get('Host')].filter(Boolean).map((h) => h!.split(',')[0].trim());
  return hosts.includes(host);
}

// The service moved from ziffer.webflow.io to probe.nassau.se. Old tracking snippets keep working (tracker
// endpoints are served on both hosts); people opening the app on the old address are sent to the new one.
const OLD_HOSTS = new Set(['ziffer.webflow.io']);
function publicHost(req: Request, u: URL) { return (req.headers.get('X-Forwarded-Host') || req.headers.get('Host') || u.host).split(',')[0].trim().toLowerCase(); }

// Swedish: pages are written in English and translated on the way out (see lib/i18n-sv.ts).
const localized: MiddlewareHandler = async (context, next) => {
  const res = await next();
  if (!(res.headers.get('content-type') || '').includes('text/html')) return res;
  const lang = pickLang(context.request, context.cookies.get(LANG_COOKIE)?.value, (context.locals as any).__me?.lang);
  if (lang !== 'sv') return res;
  const out = translateResponse(res);
  out.headers.set('Content-Language', 'sv');
  out.headers.append('Vary', 'Accept-Language, Cookie');
  return out;
};

// cloud.viztus.com exists for large files only (see DIRECT_HOME). Everything else belongs on the public address.
const DIRECT_HOST = new URL(DIRECT_HOME).hostname;
const onDirect = (p: string) => p.startsWith(`${BASE}/api/intus-worker/`) || p.startsWith(`${BASE}/api/intus-upload/`) || p.startsWith(`${BASE}/api/addon/`);

// studio.viztus.com is a short way in to Viztus Studio, which lives on the public address with the sign-in.
const STUDIO_HOST = 'studio.viztus.com';

const routed: MiddlewareHandler = (context, next) => {
  if (context.url.hostname === STUDIO_HOST) return Response.redirect(`${APP_HOME}${BASE}/studio`, 302);
  if (context.url.hostname === DIRECT_HOST && !onDirect(context.url.pathname)) {
    return context.request.method === 'GET' || context.request.method === 'HEAD'
      ? Response.redirect(`${APP_HOME}${context.url.pathname.startsWith(BASE) ? context.url.pathname : BASE}${context.url.search}`, 302)
      : new Response('Not found', { status: 404 });
  }
  if (isTracker(context.url.pathname)) return next();
  if ((context.request.method === 'GET' || context.request.method === 'HEAD') && OLD_HOSTS.has(publicHost(context.request, context.url)))
    return Response.redirect(`${APP_HOME}${context.url.pathname}${context.url.search}`, 301);
  // Other Nassau services (Chopper on nassau.se) ask about access from the browser: answer the CORS preflight here,
  // and accept their writes when they come from an allowed Nassau page with a sign-in token in the header
  // (a token a cross-site form can't send, so CSRF doesn't apply).
  const svc = isServicesApi(context.url.pathname, BASE);
  if (svc && context.request.method === 'OPTIONS') return cors(context.request, new Response(null, { status: 204 }));
  const bearerFromNassau = svc && allowedOrigin(context.request.headers.get('Origin')) && /^Bearer\s+\S+/i.test(context.request.headers.get('Authorization') || '');
  // CSRF: app forms and APIs only accept same-origin writes.
  if (UNSAFE.has(context.request.method) && !bearerFromNassau && !sameOrigin(context.request, context.url)) {
    return new Response('Cross-site request blocked', { status: 403 });
  }
  if (import.meta.env.DEV && (env as any).ZIFFER_DEV_USER) return devBypass(context, next);
  return withClerk(context, next);
};

export const onRequest: MiddlewareHandler = async (context, next) => {
  // After the move to the EU deployment this one only hands requests on (see lib/relay.ts).
  if (shouldRelay(context.request, context.url)) return relay(context.request, context.url);
  const res = await routed(context, () => localized(context, next));
  // Lets the public deployment's operator see that the shared key matched (the visitor details were trusted).
  if (relayed(context.request)) { try { res.headers.set('x-probe-relay-ok', '1'); } catch { /* fixed headers */ } }
  return res;
};
