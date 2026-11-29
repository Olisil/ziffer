// Prepares Probe's own Cloudflare account for a deploy (run by .github/workflows/cloudflare.yml).
// Makes sure the EU-locked database and file store and the session store exist, then writes the
// wrangler.jsonc that the build and deploy use. Safe to run again: it only creates what is missing.
//
// A jurisdiction can only be set when a database or bucket is created, so this script refuses to
// continue if one with the right name exists without the EU lock.
import { writeFileSync } from 'node:fs';

const token = (process.env.CLOUDFLARE_API_TOKEN || '').trim(), account = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
// Messages starting with ::error:: and ::notice:: show up on the run's summary page in GitHub.
const stop = (msg) => { console.log(`::error title=Cloudflare setup::${msg.replace(/\r?\n/g, ' ')}`); process.exit(1); };
if (!token) stop('The repository secret CLOUDFLARE_API_TOKEN is missing or empty.');
if (!account) stop('The repository secret CLOUDFLARE_ACCOUNT_ID is missing or empty.');
if (!/^[0-9a-f]{32}$/i.test(account.trim())) stop('CLOUDFLARE_ACCOUNT_ID should be the 32-character account ID from the Cloudflare dashboard (letters a-f and digits), not a name or an email.');

const DIRECT_HOST = 'cloud.viztus.com';
const STUDIO_HOST = 'studio.viztus.com'; // a short way in: sends people to Viztus Studio on the public address
const VIEWER_ORIGINS = ['https://viztus.com', 'https://www.viztus.com']; // where the tour viewer is served (see the viewer job in the workflow)
const NAME = { worker: 'probe-app', db: 'probe-eu', bucket: 'probe-files-eu', kv: 'probe-app-session', tours: 'intus-tours', uploads: 'intus-uploads-eu' };
const api = async (method, path, body, headers = {}) => {
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}${path}`, {
    method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok && json.success !== false, status: res.status, result: json.result, errors: json.errors };
};
const fail = (what, r) => stop(`${what} failed (HTTP ${r.status}): ${JSON.stringify(r.errors ?? r.result ?? '').slice(0, 400)}`);

// First find out whether the token works at all and can see the account, so a failure names the real cause.
{
  const v = await fetch('https://api.cloudflare.com/client/v4/user/tokens/verify', { headers: { authorization: `Bearer ${token}` } });
  const vj = await v.json().catch(() => ({}));
  if (!v.ok || vj.result?.status !== 'active') stop(`Cloudflare does not accept the value in CLOUDFLARE_API_TOKEN (HTTP ${v.status}, ${JSON.stringify(vj.errors ?? vj.result ?? '').slice(0, 200)}). ${/^[0-9a-f]{32}$/i.test(token) ? 'The value looks like an account ID, not a token. ' : ''}Paste the current token value again; after a roll the old value stops working.`);
  const a = await api('GET', '');
  if (!a.ok) stop(`The token is valid but cannot open the account in CLOUDFLARE_ACCOUNT_ID (HTTP ${a.status}). Either the ID belongs to another account, or the token's Account policy does not include this account.`);
}

// Database, locked to the EU
let r = await api('GET', `/d1/database?name=${NAME.db}&per_page=100`);
if (!r.ok) stop(`The token works and can see the account, but may not use D1 (HTTP ${r.status}). Edit the token and give its Account policy D1 with Edit.`);
let db = (r.result || []).find((d) => d.name === NAME.db);
if (!db) {
  r = await api('POST', '/d1/database', { name: NAME.db, jurisdiction: 'eu' });
  if (!r.ok) fail('Creating the database', r);
  db = r.result; console.log(`Created database ${NAME.db} (EU).`);
}
const dbInfo = await api('GET', `/d1/database/${db.uuid}`);
const jurisdiction = dbInfo.result?.jurisdiction ?? db.jurisdiction;
if (jurisdiction !== 'eu') stop(`Database ${NAME.db} exists but is not locked to the EU (jurisdiction: ${jurisdiction ?? 'none'}). Remove it or change NAME.db.`);

// File store, locked to the EU
const EU = { 'cf-r2-jurisdiction': 'eu' };
r = await api('GET', `/r2/buckets/${NAME.bucket}`, null, EU);
if (r.status === 404) {
  r = await api('POST', '/r2/buckets', { name: NAME.bucket }, EU);
  if (!r.ok) fail('Creating the file store', r);
  console.log(`Created file store ${NAME.bucket} (EU).`);
} else if (!r.ok) fail('Reading the file store', r);

// Intus: uploaded videos and photos, locked to the EU
r = await api('GET', `/r2/buckets/${NAME.uploads}`, null, EU);
if (r.status === 404) {
  r = await api('POST', '/r2/buckets', { name: NAME.uploads }, EU);
  if (!r.ok) fail('Creating the Intus upload store', r);
  console.log(`Created upload store ${NAME.uploads} (EU).`);
} else if (!r.ok) fail('Reading the Intus upload store', r);

// Intus: the public tour store already exists (made with intus studio); only check that it is there
r = await api('GET', `/r2/buckets/${NAME.tours}`);
const haveTours = r.ok;
if (!haveTours) console.log(`::notice title=Cloudflare setup::The tour store ${NAME.tours} was not found; Intus admin runs without it until it exists.`);

// The viewer's browser reads tour files straight from the tour store, so the store must allow the viewer's address.
// Rules that are already there (older viewer addresses) are kept.
if (haveTours) {
  const c = await api('GET', `/r2/buckets/${NAME.tours}/cors`);
  console.log(`Tour store CORS now (HTTP ${c.status}): ${JSON.stringify(c.result ?? c.errors ?? '').slice(0, 900)}`);
  const rules = c.ok && Array.isArray(c.result?.rules) ? c.result.rules : c.status === 404 ? [] : null;
  if (!rules) console.log(`::warning title=Cloudflare setup::Could not read the tour store's CORS rules (HTTP ${c.status}); the viewer on viztus.com may be refused.`);
  else {
    const gets = rules.filter((x) => (x.allowed?.methods ?? []).includes('GET')).flatMap((x) => x.allowed?.origins ?? []);
    const missing = gets.includes('*') ? [] : VIEWER_ORIGINS.filter((o) => !gets.includes(o));
    if (missing.length) {
      const p = await api('PUT', `/r2/buckets/${NAME.tours}/cors`, { rules: [...rules, { id: 'viztus-viewer', allowed: { origins: VIEWER_ORIGINS, methods: ['GET', 'HEAD'], headers: ['*'] }, maxAgeSeconds: 86400 }] });
      console.log(p.ok ? `::notice title=Cloudflare setup::The tour store now allows ${missing.join(' and ')}.` : `::warning title=Cloudflare setup::Could not let the tour store allow ${missing.join(' and ')} (HTTP ${p.status}): ${JSON.stringify(p.errors ?? '').slice(0, 300)}`);
    }
  }
}

// Session store
r = await api('GET', '/storage/kv/namespaces?per_page=100');
if (!r.ok) fail('Listing key-value stores', r);
let kv = (r.result || []).find((n) => n.title === NAME.kv);
if (!kv) {
  r = await api('POST', '/storage/kv/namespaces', { title: NAME.kv });
  if (!r.ok) fail('Creating the session store', r);
  kv = r.result; console.log(`Created session store ${NAME.kv}.`);
}

writeFileSync('wrangler.jsonc', JSON.stringify({
  $schema: 'node_modules/wrangler/config-schema.json',
  name: NAME.worker,
  compatibility_date: '2026-11-01',
  compatibility_flags: ['nodejs_compat'],
  workers_dev: true,
  // The app's own address at Cloudflare for large files (Intus uploads and the GPU workers). The public address,
  // probe.nassau.se, passes through Webflow, where bandwidth is counted. Cloudflare makes the DNS record and the
  // certificate itself; the token needs Zone > Workers Routes > Edit for viztus.com.
  routes: [{ pattern: DIRECT_HOST, custom_domain: true }, { pattern: STUDIO_HOST, custom_domain: true }],
  keep_vars: true, // secrets and variables are set in the Cloudflare dashboard and must survive deploys
  d1_databases: [{ binding: 'DB', database_name: NAME.db, database_id: db.uuid, migrations_dir: 'migrations' }],
  kv_namespaces: [{ binding: 'SESSION', id: kv.id }],
  r2_buckets: [
    { binding: 'RECORDINGS', bucket_name: NAME.bucket, jurisdiction: 'eu' },
    { binding: 'INTUS_UPLOADS', bucket_name: NAME.uploads, jurisdiction: 'eu' },
    ...(haveTours ? [{ binding: 'TOURS', bucket_name: NAME.tours }] : []),
  ],
  browser: { binding: 'BROWSER' }, // headless browser for the accessibility and privacy audits
  observability: { enabled: true },
}, null, 2));
console.log(`::notice title=Cloudflare setup::Ready: database ${db.uuid} (eu), file store ${NAME.bucket} (eu), session store ${kv.id}.`);
