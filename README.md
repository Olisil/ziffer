# Probe app

The signed-in Probe app (dashboard, sessions, heatmaps, settings) and the cookieless tracker. Built with Astro on Webflow Cloud and mounted at `/app` on the Probe site. Sign-in uses Clerk; data is stored in Webflow Cloud SQLite (D1).

## Environment variables (Webflow Cloud → Environment)
- `PUBLIC_CLERK_PUBLISHABLE_KEY` — `pk_…`
- `CLERK_SECRET_KEY` — `sk_…` (add it as a secret; never commit it)

## Local development
```
npm install
echo "ZIFFER_DEV_USER=dev_user" > .dev.vars   # skips Clerk locally
npm run db:migrate:local
npm run dev
```

## Install on a site
`<script defer src="https://probe.nassau.se/app/z.js" data-site="zs_…"></script>`. The site key is under **Settings** for each environment.

## Viztus Studio

People with Viztus choose between **Viztus Studio** and **Probe** after signing in (`/start`); the waffle menu at the top left switches between them. Viztus Studio lives at `/app/intus` in this app and uses the same sign-in, database and design system.

- **Who has it:** the service owner always. Others get it under **Admin → People & plans → (person) → Viztus**, where company, country, graphic profile and the Spirula versions they may use are set too. People in the same company see each other's tours.
- **Spirula versions:** **Admin → Viztus**. Each version is a worker image (`ghcr.io/olisil/intus-worker:spirula-<tag>`) and, on the GPU cloud, an endpoint. *testing* versions are only offered to the owner and to people who have been given them.
- **Tours:** made before Viztus Studio (with intus studio) appear automatically for the service owner, read from the tour store.
- **Statistics:** the viewer sends every visit to one Probe environment (`intus-stats` in its page). In Probe, a tour environment’s **Settings → Tours** takes tours of one’s own; `/api/tour/<key>/collect` then keeps its visits there (`src/lib/tour-env.ts`).
- **Processing:** a new tour gets its videos/photos uploaded in 32 MB parts to the EU upload store, then a job is queued. A GPU worker (the `worker/` folder in the Viztus repo) claims it through `/app/api/intus-worker/*`, runs Spirula and `publish_tour.py`, and writes the tour files into the tour store. Processing an existing tour again keeps its rooms (they come from its current `tour.json`).

### Setup on Cloudflare (probe-app)
1. `cloudflare/setup.mjs` creates the EU upload store `intus-uploads-eu` and binds it as `INTUS_UPLOADS`, and binds the existing tour store `intus-tours` as `TOURS`. The migration `0015_intus.sql` runs on deploy.
2. Secret `INTUS_WORKER_KEY`: a random value of 24+ characters (e.g. `openssl rand -hex 24`). The GPU workers get the same value.
3. Optional variable `INTUS_APP_URL` if the viewer moves (default `https://nassauweb.webflow.io/intus`).
4. GPU cloud (RunPod serverless): secret `RUNPOD_API_KEY`, and the endpoint id of each version under Admin → Viztus. Without an endpoint, a job waits for any polling worker of that version.

Large files do not go through the public address (probe.nassau.se passes through Webflow, where bandwidth is counted): GPU workers use `https://cloud.viztus.com/app/api/intus-worker` (set as `INTUS_API` on the GPU endpoint), and the browser sends the parts of an uploaded video to `/app/api/intus-upload/part` on the same address with a ticket from `upload-start`. `cloud.viztus.com` is a custom domain on the Cloudflare deployment (see `cloudflare/setup.mjs`) and answers only those two paths; set `PROBE_DIRECT` to override it.

Admin → Viztus shows which of these are connected. The Webflow Cloud deployment has no access to the tour store, so Viztus Studio needs the Cloudflare one.
