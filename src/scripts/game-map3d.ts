// A game level in 3D: where players spent time on foot and in the air, what they looked at, and their routes,
// on top of a model of the level. Positions are metres in Unreal's axes (X, Y sideways, Z up); on screen Y becomes depth.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';

type Route = { sid: string; dur: number; path: number[][] };   // t, x, y, mode, z
type Props = { cell: number; cellZ: number; foot: [string, number][]; air: [string, number][]; look: [string, number][]; routes: Route[]; focus: string | null; map: { url: string; b: number[] } | null; model: string | null };

const RAMPS: Record<string, number[][]> = {
  foot: [[246, 214, 138], [240, 140, 60], [240, 80, 60], [212, 34, 74]],
  air: [[150, 240, 200], [60, 200, 190], [40, 150, 220], [40, 90, 200]],
  look: [[143, 227, 255], [90, 170, 255], [106, 92, 255], [190, 70, 255]],
};
const LAYERS = ['foot', 'air', 'look'] as const;
const P = (x: number, y: number, z: number) => new THREE.Vector3(x, z, y);

function start(root: HTMLElement) {
  const props: Props = JSON.parse(root.querySelector('script[type="application/json"]')!.textContent || '{}');
  const stage = root.querySelector<HTMLElement>('.z-g3d-stage')!, holder = root.querySelector<HTMLElement>('.z-g3d-view')!;
  const note = (name: string, show: boolean) => { const el = root.querySelector<HTMLElement>(`[data-g3d="${name}"]`); if (el) el.hidden = !show; };
  let renderer: THREE.WebGLRenderer;
  try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); } catch { note('nowebgl', true); return; }
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  holder.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x7c8794, 1.25));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(0.45, 1, 0.3); scene.add(sun);
  const camera = new THREE.PerspectiveCamera(42, 1, 1, 100000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = false; controls.zoomToCursor = true; controls.screenSpacePanning = false; controls.maxPolarAngle = Math.PI * 0.96;

  const on: Record<string, boolean> = { foot: true, air: true, look: false, path: false, map: true, model: true, xray: false };
  const css = (n: string) => getComputedStyle(root).getPropertyValue(n).trim();
  let dirty = true;
  const redraw = () => { dirty = true; };

  /* ---------- heat: one block per cell ---------- */
  const data = new THREE.Box3();
  const box = new THREE.BoxGeometry(1, 1, 1);
  const heat: Record<string, THREE.InstancedMesh | null> = { foot: null, air: null, look: null };
  for (const name of LAYERS) {
    const cells = props[name];
    if (!cells.length) continue;
    // A single pass is faint and small; a spot only turns hot when players stay or return.
    const sorted = cells.map((c) => c[1]).sort((a, b) => a - b), max = Math.max(name === 'look' ? 4 : 5, sorted[Math.floor(sorted.length * 0.97)]);
    const mesh = new THREE.InstancedMesh(box, new THREE.MeshBasicMaterial({ transparent: true, opacity: name === 'look' ? 0.72 : 0.86, depthWrite: false }), cells.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color(), st = RAMPS[name];
    cells.forEach(([k, v], i) => {
      const [ix, iy, iz] = k.split(',').map(Number), t = Math.min(1, Math.sqrt(v / max)), s = 0.3 + 0.7 * t;
      const p = P((ix + 0.5) * props.cell, (iy + 0.5) * props.cell, (iz + 0.5) * props.cellZ);
      m.compose(p, q, new THREE.Vector3(props.cell * s, props.cellZ * s, props.cell * s)); mesh.setMatrixAt(i, m);
      const f = t * (st.length - 1), j = Math.min(st.length - 2, Math.floor(f)), g = f - j;
      c.setRGB((st[j][0] + (st[j + 1][0] - st[j][0]) * g) / 255, (st[j][1] + (st[j + 1][1] - st[j][1]) * g) / 255, (st[j][2] + (st[j + 1][2] - st[j][2]) * g) / 255, THREE.SRGBColorSpace);
      mesh.setColorAt(i, c);
      if (name !== 'look') data.expandByPoint(p);
    });
    mesh.renderOrder = 2; mesh.frustumCulled = false;
    // From far away a block is smaller than a pixel, so every cell is also a dot of a fixed size on screen.
    const pos = new Float32Array(cells.length * 3), col = new Float32Array(cells.length * 3), v3 = new THREE.Vector3();
    for (let i = 0; i < cells.length; i++) { mesh.getMatrixAt(i, m); v3.setFromMatrixPosition(m).toArray(pos, i * 3); mesh.getColorAt(i, c); c.toArray(col, i * 3); }
    const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); dg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const dots = new THREE.Points(dg, new THREE.PointsMaterial({ size: 3.2, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false }));
    dots.renderOrder = 2; dots.frustumCulled = false; mesh.add(dots);
    heat[name] = mesh; scene.add(mesh);
  }

  /* ---------- routes ---------- */
  const lineMats: LineMaterial[] = [];
  function routeLines(routes: Route[], width: number, opacity: number) {
    const pos: number[] = [], col: number[] = [];
    const ground = new THREE.Color(css('--_theme---text') || '#111'), sky = new THREE.Color('#2896dc');
    for (const r of routes) for (let i = 1; i < r.path.length; i++) {
      const a = r.path[i - 1], b = r.path[i];
      if (a[4] === undefined || b[4] === undefined || b[0] - a[0] > 12) continue;
      const pa = P(a[1], a[2], a[4]), pb = P(b[1], b[2], b[4]), k = b[3] === 1 ? sky : ground;
      pos.push(pa.x, pa.y, pa.z, pb.x, pb.y, pb.z); col.push(k.r, k.g, k.b, k.r, k.g, k.b);
      data.expandByPoint(pa); data.expandByPoint(pb);
    }
    if (!pos.length) return null;
    const g = new LineSegmentsGeometry(); g.setPositions(pos); g.setColors(col);
    const mat = new LineMaterial({ linewidth: width, vertexColors: true, transparent: true, opacity, depthWrite: false }); lineMats.push(mat);
    const l = new LineSegments2(g, mat); l.renderOrder = 3; l.frustumCulled = false; return l;
  }
  const focusRoute = props.focus ? props.routes.filter((r) => r.sid === props.focus) : [];
  const all = props.focus ? null : routeLines(props.routes, 1.6, 0.55);
  const one = props.focus ? routeLines(focusRoute, 3.2, 1) : null;
  if (all) scene.add(all);
  if (one) {
    scene.add(one);
    // Where the session began (green) and ended (red).
    const dot = (hex: string) => { const cv = document.createElement('canvas'); cv.width = cv.height = 64; const g = cv.getContext('2d')!; g.beginPath(); g.arc(32, 32, 24, 0, 7); g.fillStyle = hex; g.fill(); g.lineWidth = 6; g.strokeStyle = '#fff'; g.stroke(); return new THREE.CanvasTexture(cv); };
    const pts = focusRoute[0].path.filter((p) => p[4] !== undefined);
    for (const [p, hex] of [[pts[0], '#2fbf71'], [pts[pts.length - 1], '#d4224a']] as const) {
      if (!p) continue;
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: dot(hex), sizeAttenuation: false, depthTest: false })); s.scale.set(0.028, 0.028, 1); s.position.copy(P(p[1], p[2], p[4])); s.renderOrder = 5; scene.add(s);
    }
  }
  if (data.isEmpty()) data.set(new THREE.Vector3(-100, 0, -100), new THREE.Vector3(100, 20, 100));

  /* ---------- the level: a model, else the map picture or a grid on the ground ---------- */
  const level = new THREE.Group(); scene.add(level);
  const materials: THREE.MeshLambertMaterial[] = [];
  let ground: THREE.Object3D | null = null;
  const whole = data.clone();
  if (props.model) {
    note('loading', true);
    new GLTFLoader().load(props.model, (g) => {
      g.scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const old = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
        const mat = new THREE.MeshLambertMaterial({ color: old?.color ?? 0xb9bec6, vertexColors: !!mesh.geometry.getAttribute('color'), flatShading: true, side: THREE.DoubleSide });
        mesh.material = mat; materials.push(mat);
      });
      level.add(g.scene); whole.union(new THREE.Box3().setFromObject(g.scene));
      note('loading', false); apply(); redraw();
    }, undefined, () => { note('loading', false); note('badmodel', true); });
  } else if (props.map) {
    const b = props.map.b, tex = new THREE.TextureLoader().load(props.map.url, redraw); tex.colorSpace = THREE.SRGBColorSpace;
    ground = new THREE.Mesh(new THREE.PlaneGeometry(b[2] - b[0], b[3] - b[1]), new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.92, side: THREE.DoubleSide }));
    ground.rotation.x = -Math.PI / 2; ground.position.set((b[0] + b[2]) / 2, data.min.y - 1.5, (b[1] + b[3]) / 2);
    level.add(ground); whole.expandByPoint(new THREE.Vector3(b[0], data.min.y, b[1])).expandByPoint(new THREE.Vector3(b[2], data.min.y, b[3]));
  } else {
    const size = Math.max(200, Math.ceil(Math.max(data.max.x - data.min.x, data.max.z - data.min.z) * 1.6 / 100) * 100), c = data.getCenter(new THREE.Vector3());
    const border = new THREE.Color(css('--_theme---border') || '#ccc');
    ground = new THREE.GridHelper(size, Math.min(100, size / (size > 2000 ? 100 : 10)), border, border); ground.position.set(Math.round(c.x / 100) * 100, data.min.y - 1.5, Math.round(c.z / 100) * 100); level.add(ground);
  }

  function apply() {
    for (const n of LAYERS) if (heat[n]) heat[n]!.visible = on[n];
    if (all) all.visible = on.path;
    if (ground && props.map) ground.visible = on.map;
    if (props.model) level.visible = on.model;
    // See-through: the level fades but still hides its own far side, and the heat shows through it.
    for (const m of materials) { m.transparent = on.xray; m.opacity = on.xray ? 0.5 : 1; m.needsUpdate = true; }
    for (const n of LAYERS) heat[n]?.traverse((o) => { const mat = (o as THREE.Mesh).material as THREE.Material | undefined; if (mat) { mat.depthTest = !on.xray; mat.needsUpdate = true; } });
    for (const m of lineMats) { m.depthTest = !on.xray; m.needsUpdate = true; }
    redraw();
  }
  root.querySelectorAll<HTMLInputElement>('input[data-layer]').forEach((i) => { on[i.dataset.layer!] = i.checked; i.addEventListener('change', () => { on[i.dataset.layer!] = i.checked; apply(); }); });

  /* ---------- the camera ---------- */
  function look(from: THREE.Vector3) {
    const s = data.getBoundingSphere(new THREE.Sphere()), r = Math.max(30, s.radius);
    controls.target.copy(s.center);
    camera.position.copy(s.center).addScaledVector(from.normalize(), (r / Math.sin((camera.fov * Math.PI) / 360)) * 1.15);
    controls.update(); redraw();
  }
  const fit = () => look(new THREE.Vector3(0.45, 0.62, 1));       // from the south, half way up
  const dolly = (f: number) => { camera.position.sub(controls.target).multiplyScalar(f).add(controls.target); controls.update(); redraw(); };
  root.querySelector('[data-zoom="in"]')?.addEventListener('click', () => dolly(1 / 1.4));
  root.querySelector('[data-zoom="out"]')?.addEventListener('click', () => dolly(1.4));
  root.querySelector('[data-zoom="fit"]')?.addEventListener('click', fit);
  root.querySelector('[data-zoom="top"]')?.addEventListener('click', () => look(new THREE.Vector3(0, 1, 0.0005)));
  controls.addEventListener('change', redraw);

  // Double-click a spot to turn around it.
  const ray = new THREE.Raycaster();
  renderer.domElement.addEventListener('dblclick', (e) => {
    const r = renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
    const targets: THREE.Object3D[] = [level, ...LAYERS.map((n) => heat[n]).filter((m): m is THREE.InstancedMesh => !!m && m.visible)];
    const hit = ray.intersectObjects(targets, true)[0];
    if (!hit) return;
    const off = camera.position.clone().sub(controls.target);
    controls.target.copy(hit.point); camera.position.copy(hit.point).add(off); controls.update(); redraw();
  });

  function resize() {
    const first = !camera.userData.ready, W = stage.clientWidth, H = stage.clientHeight;
    if (!W || !H) return;
    renderer.setSize(W, H, false); camera.aspect = W / H; camera.updateProjectionMatrix();
    for (const m of lineMats) m.resolution.set(W, H);
    if (first) { camera.userData.ready = true; fit(); }
    redraw();
  }
  new ResizeObserver(resize).observe(stage);
  new MutationObserver(redraw).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

  const size = new THREE.Vector3();
  (function frame() {
    requestAnimationFrame(frame);
    if (!dirty) return;
    dirty = false;
    // Near and far follow the distance, so both a single room and a whole landscape stay sharp.
    const d = camera.position.distanceTo(controls.target), span = whole.getSize(size).length();
    camera.near = Math.max(0.3, d / 200); camera.far = d + span * 2 + 1000; camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  })();
  apply();
  stage.style.touchAction = 'none';
  // For checks from outside (tests): the scene is drawn and what it holds.
  (root as any).g3d = { scene, camera, controls, data, whole, redraw };
}

document.querySelectorAll<HTMLElement>('[data-game-map3d]').forEach(start);
