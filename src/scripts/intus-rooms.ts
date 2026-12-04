// The room editor in Viztus Studio (what intus studio's "Rooms" did): name the rooms, fix their shapes on the plan
// of each storey, set where visitors start in each room and which room the tour opens in. Saving writes the
// published tour's tour.json, so it is live right away.
//
// Rooms are unions of rectangles in the plan frame of the tour (see intus-map.js): u, v in metres.
import { TourMap, toPlan, fromPlan, tightenRooms } from './intus-map.js';

type Rect = [number, number, number, number];
type Room = { id: string; name: string; level: number; kind?: string; rects: Rect[]; start?: { position: number[]; yaw: number }; hidden?: boolean; top?: number };
type Level = { y: number; height: number; bounds: Rect; image?: string };
type PlanMap = { angle?: number; levels: Level[]; rooms: Room[]; startRoom?: string | null };

const SV = document.documentElement.lang === 'sv';
const T = SV ? {
  floor: 'Våning', room: 'Rum', stairs: 'trappa', start: 'start', loading: 'Hämtar…', saving: 'Sparar…', saved: 'Sparat – visas i visningen nu',
  rooms: 'Rum', pick: 'Välj ett rum på planen eller i listan för att namnge det och bestämma var besökare börjar i det. Rita rum som saknas med + Nytt rum.',
  name: 'Namn', startHere: 'Besökare börjar visningen här', show: 'Visa på kartan', delArea: 'Ta bort markerad yta', merge: 'Slå ihop med…', delRoom: 'Ta bort rummet',
  helpMerge: 'Klicka på rummet som ska slås ihop med det markerade · Esc avbryter',
  helpDraw: 'Dra på planen för att rita ytan · Esc avbryter',
  help: 'Klicka på ett rum för att markera det · dra i hörn och kanter för att ändra storlek, inuti för att flytta · dra i pricken för att flytta startpunkten och i pilspetsen för att vrida den · scrolla för att zooma, dra i tomt utrymme för att flytta planen',
  helpTouch: 'Tryck på ett rum för att markera det · dra i hörn och kanter för att ändra storlek · dra i pricken för att flytta startpunkten',
  leave: 'Lämna utan att spara ändringarna i rummen?', none: 'Inga rum än. Rita det första med + Nytt rum.',
} : {
  floor: 'Floor', room: 'Room', stairs: 'stairs', start: 'start', loading: 'Loading…', saving: 'Saving…', saved: 'Saved – live in the tour now',
  rooms: 'Rooms', pick: 'Select a room on the plan or in the list to name it and set where visitors start in it. Draw missing rooms with + New room.',
  name: 'Name', startHere: 'Visitors start the tour here', show: 'Show on the map', delArea: 'Delete selected area', merge: 'Merge with…', delRoom: 'Delete room',
  helpMerge: 'Click the room to merge into the selected one · Esc to cancel',
  helpDraw: 'Drag on the plan to draw the area · Esc to cancel',
  help: 'Click a room to select it · drag corners and edges to resize, inside to move · drag the dot to move the start point, the arrow tip to turn it · scroll to zoom, drag empty space to pan',
  helpTouch: 'Tap a room to select it · drag corners and edges to resize · drag the dot to move the start point',
  leave: 'Leave without saving your room changes?', none: 'No rooms yet. Draw the first one with + New room.',
};
// Name suggestions follow the tour's language, since visitors read them.
const NAMES: Record<string, string[]> = {
  sv: ['Hall', 'Entré', 'Vardagsrum', 'Kök', 'Matplats', 'Sovrum', 'Badrum', 'WC', 'Tvättstuga', 'Arbetsrum', 'Allrum',
    'Gästrum', 'Barnrum', 'Klädkammare', 'Förråd', 'Trappa', 'Balkong', 'Altan'],
  en: ['Hall', 'Entrance', 'Living room', 'Kitchen', 'Dining', 'Bedroom', 'Bathroom', 'WC', 'Laundry', 'Study', 'Family room',
    'Guest room', "Kids' room", 'Walk-in closet', 'Storage', 'Stairs', 'Balcony', 'Terrace'],
};
const HUES = [28, 200, 140, 330, 50, 260, 170, 0, 90, 300, 220, 110];
const SNAP = 0.05;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export function initRooms() {
  const root = document.querySelector<HTMLElement>('[data-rooms]');
  if (!root) return;
  const q = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
  const tourId = root.dataset.tour!, apiBase = root.dataset.api!;
  const touch = matchMedia('(pointer: coarse)').matches;
  const cv = q<HTMLCanvasElement>('[data-canvas]');
  const el = {
    levels: q('[data-levels]'), neu: q<HTMLButtonElement>('[data-new]'), add: q<HTMLButtonElement>('[data-add]'), undo: q<HTMLButtonElement>('[data-undo]'),
    save: q<HTMLButtonElement>('[data-save]'), msg: q('[data-msg]'), help: q('[data-help]'), props: q('[data-props]'), list: q('[data-list]'),
    preview: q<HTMLCanvasElement>('[data-preview]'),
  };

  // editor state
  let map: PlanMap = { levels: [], rooms: [] };
  let path: number[][] = [];
  let lang = 'sv';
  let level = 0, sel: string | null = null, selRect: number | null = null, tool: 'new' | 'add' | 'merge' | null = null;
  let undo: string[] = [], dirty = false, hover: string | null = null, nameUndo: string | null = null;
  let view: { s: number; ox: number; oy: number } | null = null;
  let drag: any = null;
  let preview: any = null;
  let ready = false;
  const imgs: Record<string, HTMLImageElement> = {};

  const msg = (t: string, bad = false) => { el.msg.textContent = t; el.msg.classList.toggle('bad', bad); };
  const call = async (op: string, body?: unknown) => {
    const r = await fetch(apiBase + op, body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error(j.error || `Error ${r.status}`);
    return j;
  };

  // ------------------------------------------------------------ model helpers
  const room = (id: string | null) => map.rooms.find((r) => r.id === id);
  const lv = () => map.levels[level];
  const hue = (r: Room) => HUES[map.rooms.indexOf(r) % HUES.length];
  function change(fn: () => void) {
    undo.push(JSON.stringify(map)); if (undo.length > 60) undo.shift();
    fn(); dirty = true; refresh();
  }
  function newId() { let n = 1; while (room('r' + n)) n++; return 'r' + n; }
  function startOf(r: Room) {
    const [x, , z] = r.start?.position || [0, 0, 0];
    const [u, v] = toPlan(map.angle || 0, x, z);
    const yr = ((r.start?.yaw || 0) * Math.PI) / 180;
    const [du, dv] = toPlan(map.angle || 0, -Math.sin(yr), -Math.cos(yr));
    return { u, v, du, dv };
  }
  function setStart(r: Room, u: number, v: number, du: number, dv: number) {
    const a = map.angle || 0;
    const [x, z] = fromPlan(a, u, v);
    const [dx, dz] = fromPlan(a, du, dv);
    const y = map.levels[r.level]?.y ?? 0;
    r.start = { position: [+x.toFixed(3), +y.toFixed(3), +z.toFixed(3)], yaw: +((Math.atan2(-dx, -dz) * 180) / Math.PI).toFixed(1) };
  }

  // ------------------------------------------------------------ view
  function fit() {
    const L = lv(); if (!L) return;
    const [b0, b1, b2, b3] = L.bounds;
    const rs = map.rooms.filter((r) => r.level === level);
    let u0 = b0, v0 = b1, u1 = b2, v1 = b3;
    if (rs.length) {
      u0 = Math.min(...rs.flatMap((r) => r.rects.map((k) => k[0]))) - 1.5; v0 = Math.min(...rs.flatMap((r) => r.rects.map((k) => k[1]))) - 1.5;
      u1 = Math.max(...rs.flatMap((r) => r.rects.map((k) => k[2]))) + 1.5; v1 = Math.max(...rs.flatMap((r) => r.rects.map((k) => k[3]))) + 1.5;
    }
    const w = cv.clientWidth, h = cv.clientHeight;
    if (!w || !h) return;
    const s = Math.min(w / (u1 - u0), h / (v1 - v0));
    view = { s, ox: w / 2 - (s * (u0 + u1)) / 2, oy: h / 2 - (s * (v0 + v1)) / 2 };
  }
  const S = (u: number, v: number): [number, number] => [view!.ox + u * view!.s, view!.oy + v * view!.s];
  const P = (x: number, y: number): [number, number] => [(x - view!.ox) / view!.s, (y - view!.oy) / view!.s];
  const snap = (x: number) => Math.round(x / SNAP) * SNAP;
  function zoom(k: number, x = cv.clientWidth / 2, y = cv.clientHeight / 2) {
    if (!view) return;
    view.ox = x - (x - view.ox) * k; view.oy = y - (y - view.oy) * k; view.s *= k;
    draw();
  }

  function draw() {
    if (!ready || !view) return;
    const ctx = cv.getContext('2d')!, dpr = Math.min(2, devicePixelRatio || 1);
    const w = cv.clientWidth, h = cv.clientHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const L = lv();
    const img = L.image ? imgs[L.image] : null;
    if (img && img.complete && img.naturalWidth) {
      const [x0, y0] = S(L.bounds[0], L.bounds[1]), [x1, y1] = S(L.bounds[2], L.bounds[3]);
      ctx.globalAlpha = 0.9; ctx.drawImage(img, x0, y0, x1 - x0, y1 - y0); ctx.globalAlpha = 1;
    }
    // 1 m grid, faint
    ctx.strokeStyle = 'rgba(246,246,246,0.045)'; ctx.lineWidth = 1; ctx.beginPath();
    const [gu0, gv0] = P(0, 0), [gu1, gv1] = P(w, h);
    for (let u = Math.ceil(gu0); u < gu1; u++) { const [x] = S(u, 0); ctx.moveTo(x, 0); ctx.lineTo(x, h); }
    for (let v = Math.ceil(gv0); v < gv1; v++) { const [, y] = S(0, v); ctx.moveTo(0, y); ctx.lineTo(w, y); }
    ctx.stroke();
    // where the camera was carried on this storey: start points belong on or near it
    if (path.length) {
      const a = map.angle || 0, top = map.levels[level + 1]?.y ?? Infinity;
      ctx.fillStyle = 'rgba(246,246,246,0.28)';
      for (const p of path) {
        if (p[1] < L.y - 0.4 || p[1] >= top - 0.4) continue;
        const [u, v] = toPlan(a, p[0], p[2]); const [x, y] = S(u, v);
        ctx.fillRect(x - 1, y - 1, 2, 2);
      }
    }
    const rs = map.rooms.filter((r) => r.level === level);
    const order = [...rs.filter((r) => r.id !== sel), ...rs.filter((r) => r.id === sel)];
    for (const r of order) {
      const on = r.id === sel, hv = r.id === hover, H = hue(r);
      for (const [k, b] of r.rects.entries()) {
        const [x0, y0] = S(b[0], b[1]), [x1, y1] = S(b[2], b[3]);
        ctx.fillStyle = `hsla(${H},70%,62%,${on ? 0.3 : hv ? 0.22 : r.hidden ? 0.05 : 0.14})`;
        ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
        ctx.strokeStyle = `hsla(${H},80%,70%,${on ? 1 : 0.75})`;
        ctx.lineWidth = on ? 2 : 1.25;
        ctx.setLineDash(r.hidden ? [5, 4] : r.kind === 'stairs' ? [2, 3] : []);
        ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
        ctx.setLineDash([]);
        if (on) for (const [hx, hy] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) {
          ctx.fillStyle = k === selRect ? '#fff' : `hsl(${H},80%,72%)`;
          ctx.fillRect(hx - 4, hy - 4, 8, 8);
        }
      }
      // label
      const big = [...r.rects].sort((p, k) => (k[2] - k[0]) * (k[3] - k[1]) - (p[2] - p[0]) * (p[3] - p[1]))[0];
      if (big) {
        const [lx, ly] = S((big[0] + big[2]) / 2, (big[1] + big[3]) / 2);
        ctx.font = '500 12.5px Inter, system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        const t = (r.name || '') + (map.startRoom === r.id ? '  ★' : '');
        const tw = ctx.measureText(t).width + 16;
        ctx.fillStyle = on ? 'rgba(255,255,255,.95)' : 'rgba(13,13,14,.78)';
        ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(lx - tw / 2, ly - 25, tw, 22, 11); else ctx.rect(lx - tw / 2, ly - 25, tw, 22); ctx.fill();
        ctx.fillStyle = on ? '#141414' : '#f6f6f6'; ctx.fillText(t, lx, ly - 13.5);
      }
      // start point
      if (r.start) {
        const st = startOf(r), [sx, sy] = S(st.u, st.v);
        const len = on ? 34 : 18;
        ctx.strokeStyle = on ? '#fff' : `hsla(${H},80%,75%,.8)`; ctx.lineWidth = on ? 2.5 : 1.5;
        ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx + st.du * len, sy + st.dv * len); ctx.stroke();
        if (on) { ctx.beginPath(); ctx.arc(sx + st.du * len, sy + st.dv * len, 5, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); }
        ctx.beginPath(); ctx.arc(sx, sy, on ? 7 : 4.5, 0, Math.PI * 2);
        ctx.fillStyle = on ? '#fff' : `hsl(${H},80%,75%)`; ctx.fill();
        ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(13,13,14,.9)'; ctx.stroke();
      }
    }
    if (drag?.mode === 'draw') {
      const b = drag.rect as Rect; const [x0, y0] = S(b[0], b[1]), [x1, y1] = S(b[2], b[3]);
      ctx.setLineDash([6, 4]); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.strokeRect(x0, y0, x1 - x0, y1 - y0); ctx.setLineDash([]);
      ctx.fillStyle = '#fff'; ctx.font = '12px Inter, system-ui, sans-serif'; ctx.textAlign = 'left';
      ctx.fillText(`${(b[2] - b[0]).toFixed(2)} × ${(b[3] - b[1]).toFixed(2)} m`, x1 + 8, y1);
    }
  }

  // ------------------------------------------------------------ side panel
  function refresh() {
    if (!ready) return;
    [...el.levels.children].forEach((b, i) => b.classList.toggle('on', i === level));
    el.undo.disabled = !undo.length;
    el.save.disabled = !dirty;
    el.add.disabled = !sel;
    el.neu.classList.toggle('on', tool === 'new');
    el.add.classList.toggle('on', tool === 'add');
    el.help.textContent = tool === 'merge' ? T.helpMerge : tool ? T.helpDraw : touch ? T.helpTouch : T.help;
    const r = room(sel);
    if (!r) {
      el.props.innerHTML = `<h3>${T.rooms}</h3><p class="zr-note">${map.rooms.length ? T.pick : T.none}</p>`;
    } else {
      const names = NAMES[lang] || NAMES.sv;
      el.props.innerHTML = `
        <h3>${esc(r.name || T.room)}</h3>
        <label class="zr-f"><span>${T.name}</span><input type="text" data-name maxlength="60" value="${esc(r.name)}"></label>
        <div class="zr-chips">${names.map((n) => `<button type="button" data-n="${esc(n)}">${esc(n)}</button>`).join('')}</div>
        <label class="zr-check"><input type="checkbox" data-start ${map.startRoom === r.id ? 'checked' : ''}> ${T.startHere}</label>
        <label class="zr-check"><input type="checkbox" data-show ${r.hidden ? '' : 'checked'}> ${T.show}</label>
        <div class="zr-row">
          ${r.rects.length > 1 && selRect !== null ? `<button class="zr-btn small" type="button" data-delrect>${T.delArea}</button>` : ''}
          <button class="zr-btn small" type="button" data-merge>${T.merge}</button>
          <button class="zr-btn small danger" type="button" data-delroom>${T.delRoom}</button>
        </div>`;
      const nameIn = el.props.querySelector<HTMLInputElement>('[data-name]')!;
      nameIn.addEventListener('focus', () => { nameUndo = JSON.stringify(map); });
      nameIn.addEventListener('input', () => { r.name = nameIn.value; el.props.querySelector('h3')!.textContent = r.name || T.room; dirty = true; el.save.disabled = false; draw(); list(); syncPreview(); });
      nameIn.addEventListener('change', () => { if (nameUndo) { undo.push(nameUndo); nameUndo = null; el.undo.disabled = false; } });
      el.props.querySelector<HTMLElement>('.zr-chips')!.onclick = (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-n]'); if (b) change(() => { r.name = b.dataset.n!; }); };
      el.props.querySelector<HTMLInputElement>('[data-start]')!.onchange = (e) => change(() => { map.startRoom = (e.target as HTMLInputElement).checked ? r.id : null; });
      el.props.querySelector<HTMLInputElement>('[data-show]')!.onchange = (e) => change(() => { if ((e.target as HTMLInputElement).checked) delete r.hidden; else r.hidden = true; });
      const delRect = el.props.querySelector<HTMLElement>('[data-delrect]');
      if (delRect) delRect.onclick = () => change(() => { r.rects.splice(selRect!, 1); selRect = null; });
      el.props.querySelector<HTMLElement>('[data-merge]')!.onclick = () => { tool = 'merge'; refresh(); };
      el.props.querySelector<HTMLElement>('[data-delroom]')!.onclick = () => change(() => { map.rooms = map.rooms.filter((k) => k !== r); if (map.startRoom === r.id) map.startRoom = null; sel = null; });
    }
    list(); draw(); syncPreview();
  }
  function list() {
    const groups = map.levels.map((_, li) => map.rooms.filter((r) => r.level === li));
    el.list.innerHTML = groups.map((g, li) => `<p class="zr-grp">${T.floor} ${li + 1}</p>` + g.map((r) =>
      `<button type="button" class="zr-item ${r.id === sel ? 'on' : ''} ${r.hidden ? 'hid' : ''}" data-id="${esc(r.id)}"><i style="background:hsl(${hue(r)},70%,62%)"></i><span>${esc(r.name || '—')}</span>${map.startRoom === r.id ? `<small>${T.start}</small>` : ''}${r.kind === 'stairs' ? `<small>${T.stairs}</small>` : ''}</button>`).join('')).join('');
  }
  let prevT: ReturnType<typeof setTimeout> | undefined;
  function syncPreview() {
    clearTimeout(prevT);
    prevT = setTimeout(() => { if (!preview) return; preview.setMap(map); preview.current = sel; preview.draw(0); }, 60);
  }

  // ------------------------------------------------------------ interaction
  const GRAB = touch ? 16 : 9, EDGE = touch ? 12 : 6;
  function hit(x: number, y: number): any {
    const r = room(sel);
    if (r && r.level === level && r.start) {
      const st = startOf(r), [sx, sy] = S(st.u, st.v);
      if (Math.hypot(x - (sx + st.du * 34), y - (sy + st.dv * 34)) < GRAB) return { mode: 'turn', r };
      if (Math.hypot(x - sx, y - sy) < GRAB + 1) return { mode: 'start', r };
    }
    if (r && r.level === level) {
      for (const [k, b] of r.rects.entries()) {
        const [x0, y0] = S(b[0], b[1]), [x1, y1] = S(b[2], b[3]);
        const t = EDGE, inY = y > y0 - t && y < y1 + t, inX = x > x0 - t && x < x1 + t;
        const edges = { l: inY && Math.abs(x - x0) < t, r: inY && Math.abs(x - x1) < t, t: inX && Math.abs(y - y0) < t, b: inX && Math.abs(y - y1) < t };
        if (edges.l || edges.r || edges.t || edges.b) return { mode: 'resize', r, k, edges };
      }
    }
    const rs = map.rooms.filter((k) => k.level === level);
    const ordered = [...rs.filter((k) => k.id === sel), ...rs.filter((k) => k.id !== sel).reverse()];
    for (const k of ordered) for (const [i, b] of k.rects.entries()) {
      const [x0, y0] = S(b[0], b[1]), [x1, y1] = S(b[2], b[3]);
      if (x > x0 && x < x1 && y > y0 && y < y1) return { mode: 'move', r: k, k: i };
    }
    return { mode: 'pan' };
  }
  // snap a coordinate to 5 cm, and to nearby edges of other areas on the same storey (within 8 px)
  function snapEdge(val: number, axis: 'u' | 'v', skip?: Rect) {
    let best = snap(val), bd = 8 / view!.s;
    for (const r of map.rooms) if (r.level === level) for (const b of r.rects) {
      if (b === skip) continue;
      for (const e of axis === 'u' ? [b[0], b[2]] : [b[1], b[3]]) if (Math.abs(e - val) < bd) { bd = Math.abs(e - val); best = e; }
    }
    return best;
  }
  const pos = (e: PointerEvent | WheelEvent): [number, number] => { const b = cv.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };

  cv.addEventListener('pointerdown', (e) => {
    if (!ready || !view) return;
    const [x, y] = pos(e), [u, v] = P(x, y);
    cv.setPointerCapture(e.pointerId);
    if (tool === 'merge') {
      const t = hit(x, y), into = room(sel);
      if (t.r && into && t.r.id !== into.id) change(() => {
        into.rects.push(...t.r.rects.map((b: Rect) => [...b] as Rect));
        if (map.startRoom === t.r.id) map.startRoom = into.id;
        map.rooms = map.rooms.filter((k) => k !== t.r);
        tool = null;
      });
      else { tool = null; refresh(); }
      return;
    }
    if (tool) { drag = { mode: 'draw', x, y, u0: snapEdge(u, 'u'), v0: snapEdge(v, 'v'), rect: [u, v, u, v] }; return; }
    const h = hit(x, y);
    if (h.r && h.r.id !== sel) { sel = h.r.id; selRect = h.k ?? null; refresh(); }
    else if (h.k !== undefined) { selRect = h.k; }
    if (h.mode === 'pan' && !h.r) { if (sel) { sel = null; selRect = null; refresh(); } }
    drag = { ...h, x, y, u, v, before: JSON.stringify(map), orig: h.r && h.k !== undefined ? [...h.r.rects[h.k]] : null, ox: view.ox, oy: view.oy, moved: false };
    draw();
  });
  cv.addEventListener('pointermove', (e) => {
    if (!ready || !view) return;
    const [x, y] = pos(e), [u, v] = P(x, y);
    const d = drag;
    if (!d) {
      const h = hit(x, y);
      cv.style.cursor = tool === 'merge' ? (h.r && h.r.id !== sel ? 'copy' : 'not-allowed') : tool ? 'crosshair' : h.mode === 'turn' ? 'grab' : h.mode === 'start' ? 'move'
        : h.mode === 'resize' ? ((h.edges.l || h.edges.r) && (h.edges.t || h.edges.b) ? 'nwse-resize' : h.edges.l || h.edges.r ? 'ew-resize' : 'ns-resize')
          : h.mode === 'move' ? 'pointer' : 'grab';
      const hv = h.r?.id || null;
      if (hv !== hover) { hover = hv; draw(); }
      return;
    }
    if (Math.hypot(x - d.x, y - d.y) > 3) d.moved = true;
    if (!d.moved) return;
    if (d.mode === 'draw') {
      const u1 = snapEdge(u, 'u'), v1 = snapEdge(v, 'v');
      d.rect = [Math.min(d.u0, u1), Math.min(d.v0, v1), Math.max(d.u0, u1), Math.max(d.v0, v1)];
    } else if (d.mode === 'pan') {
      view.ox = d.ox + (x - d.x); view.oy = d.oy + (y - d.y);
    } else if (d.mode === 'move' && d.r.id === sel) {
      const b = d.r.rects[d.k], o = d.orig, w = o[2] - o[0], hh = o[3] - o[1];
      let nu = snapEdge(o[0] + (u - d.u), 'u', b), nv = snapEdge(o[1] + (v - d.v), 'v', b);
      const nu2 = snapEdge(o[2] + (u - d.u), 'u', b), nv2 = snapEdge(o[3] + (v - d.v), 'v', b);
      if (Math.abs(nu2 - (o[2] + u - d.u)) < Math.abs(nu - (o[0] + u - d.u))) nu = nu2 - w;
      if (Math.abs(nv2 - (o[3] + v - d.v)) < Math.abs(nv - (o[1] + v - d.v))) nv = nv2 - hh;
      b[0] = +nu.toFixed(3); b[1] = +nv.toFixed(3); b[2] = +(nu + w).toFixed(3); b[3] = +(nv + hh).toFixed(3);
      dirty = true;
    } else if (d.mode === 'resize') {
      const b = d.r.rects[d.k], m = 0.3;
      if (d.edges.l) b[0] = Math.min(snapEdge(u, 'u', b), b[2] - m);
      if (d.edges.r) b[2] = Math.max(snapEdge(u, 'u', b), b[0] + m);
      if (d.edges.t) b[1] = Math.min(snapEdge(v, 'v', b), b[3] - m);
      if (d.edges.b) b[3] = Math.max(snapEdge(v, 'v', b), b[1] + m);
      dirty = true;
    } else if (d.mode === 'start') {
      const st = startOf(d.r); setStart(d.r, u, v, st.du, st.dv); dirty = true;
    } else if (d.mode === 'turn') {
      const st = startOf(d.r), du = u - st.u, dv = v - st.v, len = Math.hypot(du, dv) || 1;
      setStart(d.r, st.u, st.v, du / len, dv / len); dirty = true;
    }
    draw();
  });
  const endDrag = () => {
    if (!ready) return;
    const d = drag; drag = null;
    if (!d) return;
    if (d.mode === 'draw') {
      const b = d.rect as Rect;
      if (b[2] - b[0] >= 0.3 && b[3] - b[1] >= 0.3) {
        const rect = b.map((x) => +x.toFixed(3)) as Rect;
        change(() => {
          const into = room(sel);
          if (tool === 'add' && into) { into.rects.push(rect); selRect = into.rects.length - 1; }
          else {
            const n = map.rooms.filter((r) => r.kind !== 'stairs').length + 1;
            const r: Room = { id: newId(), name: `${(lang === 'en' ? 'Room' : 'Rum')} ${n}`, level, kind: 'room', rects: [rect] };
            const cu = (rect[0] + rect[2]) / 2, cv_ = (rect[1] + rect[3]) / 2;
            const along = rect[2] - rect[0] > rect[3] - rect[1];
            setStart(r, along ? rect[0] + 0.6 : cu, along ? cv_ : rect[1] + 0.6, along ? 1 : 0, along ? 0 : 1);
            map.rooms.push(r); sel = r.id; selRect = 0;
          }
          tool = null;
        });
        setTimeout(() => el.props.querySelector<HTMLInputElement>('[data-name]')?.select(), 0);
      } else { tool = null; refresh(); }
      return;
    }
    if (d.moved && d.mode !== 'pan') { undo.push(d.before); refresh(); }
  };
  cv.addEventListener('pointerup', endDrag);
  cv.addEventListener('pointercancel', endDrag);
  cv.addEventListener('wheel', (e) => {
    if (!ready || !view) return;
    e.preventDefault();
    const [x, y] = pos(e);
    zoom(Math.exp(-e.deltaY * 0.0015), x, y);
  }, { passive: false });
  new ResizeObserver(() => { if (ready) { if (!view) fit(); draw(); } }).observe(cv);

  root.querySelector<HTMLElement>('[data-zoom-in]')?.addEventListener('click', () => zoom(1.3));
  root.querySelector<HTMLElement>('[data-zoom-out]')?.addEventListener('click', () => zoom(1 / 1.3));
  root.querySelector<HTMLElement>('[data-zoom-fit]')?.addEventListener('click', () => { fit(); draw(); });
  el.levels.onclick = (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-l]'); if (!b || !ready) return; level = +b.dataset.l!; sel = null; selRect = null; fit(); refresh(); };
  el.list.onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-id]'); if (!b) return;
    const r = room(b.dataset.id!); if (!r) return;
    sel = r.id; selRect = null;
    if (r.level !== level) { level = r.level; fit(); }
    refresh();
  };
  el.neu.onclick = () => { if (!ready) return; tool = tool === 'new' ? null : 'new'; refresh(); };
  el.add.onclick = () => { if (!ready) return; tool = tool === 'add' ? null : 'add'; refresh(); };
  const doUndo = () => { if (!ready || !undo.length) return; map = JSON.parse(undo.pop()!); if (!room(sel)) sel = null; selRect = null; dirty = true; refresh(); };
  el.undo.onclick = doUndo;
  el.save.onclick = async () => {
    if (!ready) return;
    el.save.disabled = true; msg(T.saving);
    try {
      await call('tour-map', { tour: tourId, map: { rooms: map.rooms, startRoom: map.startRoom ?? null } });
      dirty = false; msg(T.saved);
    } catch (e: any) { msg(e.message, true); el.save.disabled = false; }
  };
  root.querySelectorAll<HTMLAnchorElement>('[data-leave]').forEach((a) => a.addEventListener('click', (e) => { if (dirty && !confirm(T.leave)) e.preventDefault(); else dirty = false; }));
  addEventListener('keydown', (e) => {
    if (!ready) return;
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '');
    if (e.key === 'Escape') { if (tool) { tool = null; refresh(); } else if (typing) (document.activeElement as HTMLElement).blur(); return; }
    if (typing) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); doUndo(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (dirty) el.save.click(); }
    const r = room(sel);
    if ((e.key === 'Delete' || e.key === 'Backspace') && r && selRect !== null && r.rects.length > 1) change(() => { r.rects.splice(selRect!, 1); selRect = null; });
  });
  addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

  // ------------------------------------------------------------ start
  (async () => {
    msg(T.loading);
    (window as any).probeLoading?.show();
    try {
      const { tour } = await call(`tour-json?tour=${encodeURIComponent(tourId)}`);
      lang = tour.lang === 'en' ? 'en' : 'sv';
      path = Array.isArray(tour.path) ? tour.path.filter((p: unknown) => Array.isArray(p) && p.length >= 3) : [];
      map = structuredClone(tour.map) as PlanMap;
      map.rooms = tightenRooms(map.rooms || []);  // close the gaps the detection leaves at the walls
      map.levels.forEach((l) => {
        if (!l.image) return;
        const im = new Image(); im.onload = () => draw();
        im.src = `${apiBase}tour-file?tour=${encodeURIComponent(tourId)}&file=${encodeURIComponent(l.image)}`;
        imgs[l.image] = im;
      });
      // the house as visitors see it on the start screen: drag to turn it, click a room to select it
      preview = new TourMap(el.preview, map, { onPick: (id: string | null) => {
        const r = room(id); if (!r) return;
        sel = r.id; selRect = null;
        if (r.level !== level) { level = r.level; fit(); }
        refresh();
      } });
      preview.mode = 'large';
      el.preview.addEventListener('pointermove', () => preview.draw(0));
      new ResizeObserver(() => preview.draw(0)).observe(el.preview);
      el.levels.innerHTML = map.levels.length > 1 ? map.levels.map((_, i) => `<button type="button" data-l="${i}">${T.floor} ${i + 1}</button>`).join('') : '';
      level = map.rooms[0]?.level ?? 0;
      ready = true;
      msg('');
      fit(); refresh();
    } catch (e: any) { msg(e.message, true); }
    (window as any).probeLoading?.hide();
  })();
}
