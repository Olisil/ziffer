// Map of a game level: where players spent time on foot and in the air, what they looked at, and their routes.
// Coordinates are metres in the level's own axes: X to the right, Y downwards (Unreal seen from above).
type Route = { sid: string; dur: number; path: [number, number, number, number][] };
type Props = { cell: number; foot: [string, number][]; air: [string, number][]; look: [string, number][]; routes: Route[]; bounds: number[] | null; map: { url: string; b: number[] } | null; focus: string | null };

const RAMPS: Record<string, number[][]> = {
  foot: [[246, 214, 138], [240, 140, 60], [240, 80, 60], [212, 34, 74]],
  air: [[150, 240, 200], [60, 200, 190], [40, 150, 220], [40, 90, 200]],
  look: [[143, 227, 255], [90, 170, 255], [106, 92, 255], [190, 70, 255]],
};
const LAYERS = ['foot', 'air', 'look'] as const;

function start(root: HTMLElement) {
  const props: Props = JSON.parse(root.querySelector('script[type="application/json"]')!.textContent || '{}');
  const stage = root.querySelector<HTMLElement>('.z-tplan-stage')!;
  const [bg, heat, top] = ['bg', 'heat', 'top'].map((n) => root.querySelector<HTMLCanvasElement>(`.z-tplan-${n}`)!);
  const scaleEl = root.querySelector<HTMLElement>('.z-gmap-scale');
  const on: Record<string, boolean> = { foot: true, air: true, look: false, path: false, map: true };
  root.querySelectorAll<HTMLInputElement>('input[data-layer]').forEach((i) => { on[i.dataset.layer!] = i.checked; i.addEventListener('change', () => { on[i.dataset.layer!] = i.checked; draw(); }); });

  // What to show at first: the map picture when there is one, else everywhere players have been.
  const b = props.map?.b ?? props.bounds ?? [-100, -100, 100, 100];
  const pad = props.map ? 0 : Math.max(20, (b[2] - b[0]) * 0.08, (b[3] - b[1]) * 0.08);
  const world = { x0: b[0] - pad, y0: b[1] - pad, x1: b[2] + pad, y1: b[3] + pad };
  let view = { cx: (world.x0 + world.x1) / 2, cy: (world.y0 + world.y1) / 2, ppm: 1 }; // centre (m) and pixels per metre
  let W = 0, H = 0, dpr = 1;
  const fit = () => { view = { cx: (world.x0 + world.x1) / 2, cy: (world.y0 + world.y1) / 2, ppm: Math.min(W / (world.x1 - world.x0), H / (world.y1 - world.y0)) }; };
  const sx = (x: number) => (x - view.cx) * view.ppm + W / 2, sy = (y: number) => (y - view.cy) * view.ppm + H / 2;

  const img = new Image();
  let imgOk = false;
  if (props.map) { img.onload = () => { imgOk = true; draw(); }; img.src = props.map.url; }

  const css = (n: string) => getComputedStyle(root).getPropertyValue(n).trim();
  const scratch = document.createElement('canvas');

  function drawHeat(name: (typeof LAYERS)[number], cells: [string, number][], g: CanvasRenderingContext2D) {
    if (!cells.length) return;
    // A single pass is faint; a spot only turns hot when players stay or return (at least a few seconds, or a few looks).
    const sorted = cells.map((c) => c[1]).sort((x, y) => x - y), max = Math.max(name === 'look' ? 4 : 5, sorted[Math.floor(sorted.length * 0.97)]);
    scratch.width = heat.width; scratch.height = heat.height;
    const s = scratch.getContext('2d', { willReadFrequently: true })!;
    s.setTransform(dpr, 0, 0, dpr, 0, 0);
    const size = props.cell * view.ppm, r = Math.max(5, size * 1.6);
    for (const [k, v] of cells) {
      const i = k.indexOf(','), x = sx((Number(k.slice(0, i)) + 0.5) * props.cell), y = sy((Number(k.slice(i + 1)) + 0.5) * props.cell);
      if (x < -r || y < -r || x > W + r || y > H + r) continue;
      const a = Math.min(1, 0.10 + 0.90 * Math.sqrt(v / max));
      const gr = s.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, `rgba(0,0,0,${a})`); gr.addColorStop(1, 'rgba(0,0,0,0)');
      s.fillStyle = gr; s.fillRect(x - r, y - r, r * 2, r * 2);
    }
    const px = s.getImageData(0, 0, scratch.width, scratch.height), d = px.data, st = RAMPS[name];
    for (let i = 0; i < d.length; i += 4) {
      const a = d[i + 3]; if (!a) continue;
      const t = Math.min(1, a / 255) * (st.length - 1), j = Math.min(st.length - 2, Math.floor(t)), f = t - j;
      d[i] = st[j][0] + (st[j + 1][0] - st[j][0]) * f; d[i + 1] = st[j][1] + (st[j + 1][1] - st[j][1]) * f; d[i + 2] = st[j][2] + (st[j + 1][2] - st[j][2]) * f;
      d[i + 3] = Math.min(235, 60 + a * 0.75);
    }
    s.putImageData(px, 0, 0);
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(scratch, 0, 0); g.restore();
  }

  function draw() {
    for (const c of [bg, heat, top]) { const g = c.getContext('2d')!; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H); }
    const g0 = bg.getContext('2d')!, text = css('--_theme---text') || '#111', muted = css('--_theme---text-muted') || '#777', border = css('--_theme---border') || '#ccc';
    if (imgOk && on.map && props.map) {
      const m = props.map.b;
      g0.globalAlpha = 0.9; g0.drawImage(img, sx(m[0]), sy(m[1]), (m[2] - m[0]) * view.ppm, (m[3] - m[1]) * view.ppm); g0.globalAlpha = 1;
    } else {
      // A quiet grid, so distances can be read without a picture.
      const steps = [10, 50, 100, 500, 1000, 5000], step = steps.find((s) => s * view.ppm >= 70) ?? 10000;
      g0.strokeStyle = border; g0.lineWidth = 1; g0.beginPath();
      for (let x = Math.ceil((view.cx - W / 2 / view.ppm) / step) * step; sx(x) < W; x += step) { g0.moveTo(Math.round(sx(x)) + 0.5, 0); g0.lineTo(Math.round(sx(x)) + 0.5, H); }
      for (let y = Math.ceil((view.cy - H / 2 / view.ppm) / step) * step; sy(y) < H; y += step) { g0.moveTo(0, Math.round(sy(y)) + 0.5); g0.lineTo(W, Math.round(sy(y)) + 0.5); }
      g0.stroke();
    }
    const g1 = heat.getContext('2d')!;
    for (const n of LAYERS) if (on[n]) drawHeat(n, props[n], g1);
    const g2 = top.getContext('2d')!;
    const routes = props.focus ? props.routes.filter((r) => r.sid === props.focus) : on.path ? props.routes : [];
    for (const r of routes) {
      for (const air of [false, true]) {
        g2.beginPath(); g2.lineWidth = props.focus ? 2.5 : 1.3; g2.lineJoin = 'round';
        g2.strokeStyle = air ? 'rgba(40,150,220,.9)' : text; g2.globalAlpha = props.focus ? 1 : 0.45; g2.setLineDash(air ? [6, 5] : []);
        let pen = false;
        for (let i = 1; i < r.path.length; i++) {
          const p = r.path[i - 1], q = r.path[i];
          if ((q[3] === 1) !== air || q[0] - p[0] > 12) { pen = false; continue; }
          if (!pen) { g2.moveTo(sx(p[1]), sy(p[2])); pen = true; }
          g2.lineTo(sx(q[1]), sy(q[2]));
        }
        g2.stroke();
      }
      g2.setLineDash([]); g2.globalAlpha = 1;
      if (props.focus && r.path.length) {
        const a = r.path[0], z = r.path[r.path.length - 1];
        for (const [p, fill] of [[a, '#2fbf71'], [z, '#d4224a']] as const) { g2.beginPath(); g2.arc(sx(p[1]), sy(p[2]), 5, 0, 7); g2.fillStyle = fill; g2.fill(); g2.strokeStyle = '#fff'; g2.lineWidth = 1.5; g2.stroke(); }
      }
    }
    if (scaleEl) {
      const nice = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000], len = nice.find((n) => n * view.ppm >= 80) ?? 10000;
      scaleEl.style.width = `${len * view.ppm}px`; scaleEl.textContent = len >= 1000 ? `${len / 1000} km` : `${len} m`;
    }
    void muted;
  }

  function resize() {
    const first = W === 0;
    dpr = Math.min(2, window.devicePixelRatio || 1); W = stage.clientWidth; H = stage.clientHeight;
    for (const c of [bg, heat, top]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    if (first) fit();
    draw();
  }
  new ResizeObserver(resize).observe(stage);

  // Drag to move, wheel or the buttons to zoom.
  let drag: { x: number; y: number } | null = null;
  const zoom = (f: number, px = W / 2, py = H / 2) => {
    const wx = view.cx + (px - W / 2) / view.ppm, wy = view.cy + (py - H / 2) / view.ppm;
    view.ppm = Math.max(0.01, Math.min(60, view.ppm * f));
    view.cx = wx - (px - W / 2) / view.ppm; view.cy = wy - (py - H / 2) / view.ppm; draw();
  };
  stage.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; stage.setPointerCapture(e.pointerId); stage.style.cursor = 'grabbing'; });
  stage.addEventListener('pointermove', (e) => { if (!drag) return; view.cx -= (e.clientX - drag.x) / view.ppm; view.cy -= (e.clientY - drag.y) / view.ppm; drag = { x: e.clientX, y: e.clientY }; draw(); });
  const end = () => { drag = null; stage.style.cursor = 'grab'; };
  stage.addEventListener('pointerup', end); stage.addEventListener('pointercancel', end);
  stage.addEventListener('wheel', (e) => { e.preventDefault(); const r = stage.getBoundingClientRect(); zoom(e.deltaY < 0 ? 1.2 : 1 / 1.2, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  root.querySelector('[data-zoom="in"]')?.addEventListener('click', () => zoom(1.5));
  root.querySelector('[data-zoom="out"]')?.addEventListener('click', () => zoom(1 / 1.5));
  root.querySelector('[data-zoom="fit"]')?.addEventListener('click', () => { fit(); draw(); });
  stage.style.cursor = 'grab'; stage.style.touchAction = 'none';
  new MutationObserver(draw).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
}

document.querySelectorAll<HTMLElement>('[data-game-map]').forEach(start);
