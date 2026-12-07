// The tour page in Viztus Studio: uploads in parts, live processing progress with pictures per step, copy link.
const api = (op: string, q = '') => location.pathname.replace(/\/studio\/o\/[^/]+\/?$/, '/studio/api/') + op + (q ? `?${q}` : '');
const tourId = () => decodeURIComponent(location.pathname.match(/\/studio\/o\/([^/]+)/)?.[1] || '');

async function call(op: string, body?: unknown, method = 'POST') {
  const r = await fetch(api(op), { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
  return j;
}

const fmtSize = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : `${(n / 1e6).toFixed(1)} MB`);
// The page is translated on the server; the few words written here follow the page's language.
const SV = document.documentElement.lang === 'sv';
const T = SV
  ? { of: 'av', left: (m: number) => `cirka ${m} min kvar`, uploaded: 'uppladdad', starting: 'Startar…', remove: 'Ta bort filen?', copied: 'Kopierad', waiting: 'Väntar på ett grafikkort…', starting2: 'Startar', unreachable: (h: string) => `Kommer inte fram till ${h}. Kontrollera anslutningen och försök igen.` }
  : { of: 'of', left: (m: number) => `about ${m} min left`, uploaded: 'uploaded', starting: 'Starting…', remove: 'Remove this file?', copied: 'Copied', waiting: 'Waiting for a GPU…', starting2: 'Starting', unreachable: (h: string) => `Cannot reach ${h}. Check the connection and try again.` };

// Labels of the step pictures (the server sends them in English).
const PREVIEW_SV: Record<string, string> = {
  frames: 'Bildrutor', masks: 'Det som tas bort', cameras: 'Kamerapositioner ovanifrån', depth: 'Djup och normaler',
  training: 'Splatten ovanifrån', tour: 'Den uppladdade splatten ovanifrån',
};

/** Loads the page again as a plain GET: location.reload() would send the form that started processing again. */
const refresh = () => location.replace(location.pathname + location.search.replace(/([?&])done=[^&]*&?/, '$1').replace(/[?&]$/, ''));

let busy = 0;
window.addEventListener('beforeunload', (e) => { if (busy) { e.preventDefault(); e.returnValue = ''; } });

async function uploadFile(file: File, row: HTMLElement) {
  const bar = row.querySelector('i') as HTMLElement, note = row.querySelector('small') as HTMLElement;
  const start = await call('upload-start', { tour: tourId(), name: file.name, size: file.size, type: file.type });
  const { id, partSize, parts } = start as { id: string; partSize: number; parts: number };
  // The parts go straight to the store's own address with a ticket for this one upload, not through the app's
  // public address. (In local development there is no ticket and the parts stay on the local address.)
  let direct = (start as { direct?: { url: string; token: string } | null }).direct ?? null;
  const put = async (n: number, blob: Blob) => {
    if (!direct) {
      const r = await fetch(api('upload-part', `id=${encodeURIComponent(id)}&n=${n}`), { method: 'PUT', body: blob });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
      return j as { n: number; etag: string };
    }
    for (let renewed = false; ; renewed = true) {
      let r: Response;
      try {
        r = await fetch(`${direct.url}?id=${encodeURIComponent(id)}&n=${n}`, { method: 'PUT', body: blob, headers: { authorization: `Bearer ${direct.token}`, 'content-type': 'application/octet-stream' } });
      } catch { throw new Error(T.unreachable(new URL(direct.url).hostname)); }
      const j = await r.json().catch(() => ({}));
      if (r.ok) return j as { n: number; etag: string };
      if (r.status !== 401 || renewed) throw new Error(j.error || `Error ${r.status}`);
      direct = (await call('upload-ticket', { id })).direct;     // a long upload outlives its first ticket
      if (!direct) throw new Error(j.error || `Error ${r.status}`);
    }
  };
  const done: { n: number; etag: string }[] = [];
  let sent = 0, next = 1;
  const t0 = Date.now();
  const worker = async () => {
    while (next <= parts) {
      const n = next++;
      const blob = file.slice((n - 1) * partSize, Math.min(file.size, n * partSize));
      for (let attempt = 1; ; attempt++) {
        try {
          const j = await put(n, blob);
          done.push({ n: j.n, etag: j.etag });
          break;
        } catch (e) {
          if (attempt >= 5) throw e;
          await new Promise((res) => setTimeout(res, 1500 * attempt));
        }
      }
      sent += blob.size;
      const pct = sent / file.size, secs = (Date.now() - t0) / 1000, rate = sent / Math.max(1, secs);
      bar.style.width = `${Math.round(pct * 100)}%`;
      note.textContent = `${fmtSize(sent)} ${T.of} ${fmtSize(file.size)} · ${Math.round(pct * 100)}% · ${T.left(Math.max(1, Math.round((file.size - sent) / rate / 60)))}`;
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  await call('upload-complete', { id, parts: done });
  note.textContent = `${fmtSize(file.size)} · ${T.uploaded}`;
  row.classList.add('done');
}

async function uploadAll(files: FileList | File[]) {
  const queue = document.querySelector('[data-queue]') as HTMLElement;
  queue.hidden = false;
  const list = Array.from(files);
  busy += list.length;
  let failed = 0;
  for (const file of list) {
    const row = document.createElement('div');
    row.className = 'z-intus-qrow';
    row.innerHTML = `<b></b><div class="z-intus-bar"><i></i></div><small class="muted">${T.starting}</small>`;
    (row.querySelector('b') as HTMLElement).textContent = file.name;
    queue.append(row);
    try { await uploadFile(file, row); } catch (e: any) {
      failed++;
      row.classList.add('bad');
      (row.querySelector('small') as HTMLElement).textContent = e?.message || String(e);
    } finally { busy--; }
  }
  if (!failed) refresh();
}

function initUploads() {
  const zone = document.querySelector('[data-drop]') as HTMLElement | null;
  const input = document.querySelector('[data-files]') as HTMLInputElement | null;
  if (zone && input) {
    input.addEventListener('change', () => { if (input.files?.length) uploadAll(input.files); });
    zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('over'));
    zone.addEventListener('drop', (e) => { e.preventDefault(); zone.classList.remove('over'); if (e.dataTransfer?.files.length) uploadAll(e.dataTransfer.files); });
  }
  document.querySelectorAll<HTMLButtonElement>('[data-remove]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm(T.remove)) return;
    b.disabled = true;
    try { await call('upload-remove', { id: b.dataset.remove }); b.closest('li')?.remove(); } catch (e: any) { alert(e.message); b.disabled = false; }
  }));
}

function initJob() {
  const box = document.querySelector('[data-job]') as HTMLElement | null;
  if (!box) return;
  const steps = Array.from(box.querySelectorAll<HTMLElement>('[data-step]'));
  const tick = async () => {
    try {
      const r = await fetch(api('status', `tour=${encodeURIComponent(tourId())}`), { cache: 'no-store' });
      const d = await r.json();
      const j = d.job;
      if (!j || j.id !== box.dataset.job || !['queued', 'running'].includes(j.status)) { refresh(); return; }
      (box.querySelector('[data-bar]') as HTMLElement).style.width = `${Math.round(j.progress * 100)}%`;
      const idx = steps.findIndex((s) => s.dataset.step === j.step);
      steps.forEach((s, i) => { s.classList.toggle('done', idx > i); s.classList.toggle('now', idx === i); });
      (box.querySelector('[data-state]') as HTMLElement).textContent = j.status === 'queued' ? T.waiting : `${steps[Math.max(0, idx)]?.textContent ?? T.starting2} · ${Math.round(j.progress * 100)}%`;
      const log = box.querySelector('[data-log]') as HTMLElement;
      if (log) log.textContent = j.log || '';
      showPreviews(box, j.id, j.previews || []);
    } catch { /* try again on the next tick */ }
    setTimeout(tick, 4000);
  };
  setTimeout(tick, 4000);
}

/** Adds new step pictures and swaps in newer ones (the splat picture is refreshed while training runs). */
function showPreviews(box: HTMLElement, jobId: string, list: { step: string; label: string; t: number }[]) {
  const wrap = box.querySelector('[data-previews]') as HTMLElement | null;
  if (!wrap) return;
  for (const p of list) {
    const src = api('preview', `job=${encodeURIComponent(jobId)}&step=${encodeURIComponent(p.step)}&t=${p.t}`);
    let a = wrap.querySelector<HTMLAnchorElement>(`[data-preview="${p.step}"]`);
    if (!a) {
      a = document.createElement('a');
      a.target = '_blank'; a.rel = 'noopener'; a.dataset.preview = p.step;
      a.innerHTML = '<img alt="" /><span></span>';
      (a.querySelector('span') as HTMLElement).textContent = SV ? PREVIEW_SV[p.step] || p.label : p.label;
      wrap.append(a);
    }
    if (a.getAttribute('href') !== src) {
      a.href = src;
      (a.querySelector('img') as HTMLImageElement).src = src;
    }
  }
}

function initCopy() {
  document.querySelectorAll<HTMLButtonElement>('[data-copy]').forEach((b) => b.addEventListener('click', async () => {
    await navigator.clipboard.writeText(b.dataset.copy || '');
    const was = b.textContent; b.textContent = T.copied; setTimeout(() => { b.textContent = was; }, 1500);
  }));
}

// A copy whose files are still being copied: ask for the next batch until all are there, then show the finished copy.
function initCopying() {
  const el = document.querySelector<HTMLElement>('[data-copying]');
  if (!el) return;
  const n = el.querySelector<HTMLElement>('[data-copying-n]');
  let fails = 0;
  const step = async () => {
    try {
      const r = await call('copy-step', { tour: tourId() });
      fails = 0;
      if (n && r.total) n.textContent = `${r.have} / ${r.total}`;
      if (r.done) { location.replace(location.pathname + '?copied=1'); return; }
    } catch { if (++fails > 20) { if (n) n.textContent = '…'; return; } }
    setTimeout(step, fails ? 3000 : 200);
  };
  step();
}

export function initTourPage() { initUploads(); initJob(); initCopy(); initCopying(); }
