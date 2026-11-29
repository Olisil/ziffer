// The tour list in Viztus Studio: tiles or a table, sorted and searched in the browser. The choice of view and
// sorting is remembered on this device.
type Prefs = { view?: 'tiles' | 'list'; sort?: string; dir?: 'asc' | 'desc' };
const KEY = 'intus-list';
const NUMERIC = new Set(['created', 'updated', 'status']);
const SV = document.documentElement.lang === 'sv';

export function initTourList() {
  const root = document.querySelector<HTMLElement>('[data-tours]');
  if (!root) return;
  let prefs: Prefs = {};
  try { prefs = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { /* first visit, or storage is off */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* not remembered then */ } };

  const tiles = root.querySelector<HTMLElement>('[data-tiles]')!, tbody = root.querySelector<HTMLElement>('[data-table] tbody')!;
  const select = root.querySelector<HTMLSelectElement>('[data-sort]')!, search = root.querySelector<HTMLInputElement>('[data-search]')!;
  const count = root.querySelector<HTMLElement>('[data-count]')!, nohits = root.querySelector<HTMLElement>('[data-nohits]')!;
  const collate = new Intl.Collator(SV ? 'sv' : 'en', { numeric: true, sensitivity: 'base' });

  function setView(v: 'tiles' | 'list') {
    root!.dataset.view = v;
    root!.querySelectorAll<HTMLButtonElement>('[data-view-btn]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.viewBtn === v)));
  }
  function compare(key: string, dir: 'asc' | 'desc') {
    const sign = dir === 'desc' ? -1 : 1;
    return (a: HTMLElement, b: HTMLElement) => {
      const x = a.dataset[key] || '', y = b.dataset[key] || '';
      if (!x || !y) return x ? -1 : y ? 1 : 0;                       // tours without a value (no last day) come last either way
      const c = NUMERIC.has(key) ? Number(x) - Number(y) : collate.compare(x, y);
      return c * sign || Number(b.dataset.updated) - Number(a.dataset.updated);
    };
  }
  function sort(key: string, dir: 'asc' | 'desc') {
    for (const box of [tiles, tbody]) {
      const items = Array.from(box.querySelectorAll<HTMLElement>(':scope > [data-item]'));
      items.sort(compare(key, dir)).forEach((el) => box.append(el));
    }
    root!.querySelectorAll<HTMLElement>('th[data-col]').forEach((th) => th.setAttribute('aria-sort', th.dataset.col === key ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'));
    const opt = `${key}:${dir}`;
    select.value = Array.from(select.options).some((o) => o.value === opt) ? opt : '';
  }
  function filter() {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0, total = 0;
    for (const box of [tiles, tbody]) {
      for (const el of box.querySelectorAll<HTMLElement>(':scope > [data-item]')) {
        const hit = words.every((w) => (el.dataset.text || '').includes(w));
        el.hidden = !hit;
        if (box === tbody) { total++; if (hit) shown++; }
      }
    }
    const n = (k: number) => (SV ? `${k} ${k === 1 ? 'visning' : 'visningar'}` : `${k} ${k === 1 ? 'tour' : 'tours'}`);
    count.textContent = shown === total ? n(total) : SV ? `${shown} av ${n(total)}` : `${shown} of ${n(total)}`;
    nohits.hidden = shown > 0;
  }

  root.querySelectorAll<HTMLButtonElement>('[data-view-btn]').forEach((b) => b.addEventListener('click', () => {
    prefs.view = b.dataset.viewBtn as 'tiles' | 'list'; save(); setView(prefs.view);
  }));
  select.addEventListener('change', () => {
    const [key, dir] = select.value.split(':') as [string, 'asc' | 'desc'];
    if (!key) return;
    prefs.sort = key; prefs.dir = dir; save(); sort(key, dir);
  });
  root.querySelectorAll<HTMLButtonElement>('[data-sort-col]').forEach((b) => b.addEventListener('click', () => {
    const key = b.dataset.sortCol!;
    // a second click on the same column turns the order round; dates start with the newest
    const first = key === 'created' || key === 'updated' ? 'desc' : 'asc';
    const dir = prefs.sort === key ? (prefs.dir === 'asc' ? 'desc' : 'asc') : first;
    prefs.sort = key; prefs.dir = dir; save(); sort(key, dir);
  }));
  search.addEventListener('input', filter);
  // the whole row opens the tour; links inside it (Open, Delete) keep their own target
  tbody.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('a, button, input, select') || getSelection()?.toString()) return;
    const row = t.closest<HTMLElement>('tr[data-href]');
    if (!row) return;
    if (e.metaKey || e.ctrlKey) { window.open(row.dataset.href!, '_blank', 'noopener'); return; }
    (window as any).probeLoading?.show();
    location.href = row.dataset.href!;
  });

  setView(prefs.view === 'list' ? 'list' : 'tiles');
  if (!prefs.sort) { prefs.sort = 'updated'; prefs.dir = 'desc'; }
  sort(prefs.sort, prefs.dir || 'desc');
  filter();
}
