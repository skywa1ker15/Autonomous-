import { Color, Scene, Vector3, WebGLRenderer } from 'three';
import type { CommunityView, FrameMsg, HostMsg, LayersMsg } from '../host/protocol.ts';
import { Bodies } from './bodies.ts';
import { Rig } from './camera.ts';
import { Fields } from './fields.ts';
import { createShared } from './glsl.ts';
import { Ground, Layers } from './ground.ts';
import { Labels } from './labels.ts';
import { Marks } from './marks.ts';
import { Matter } from './matter.ts';
import { INK, LENS, type Lens } from './palette.ts';
import { Post } from './post.ts';
import { Pulses, type PlacedEvent } from './pulses.ts';
import { Relief, SUN_AZIMUTH } from './relief.ts';
import { Ties } from './ties.ts';
import { Weather } from './weather.ts';

export { LENS, TEMP_RANGE, communityStyle } from './palette.ts';
export type { Lens, LensStyle } from './palette.ts';
export type { PlacedEvent } from './pulses.ts';
export type Overlay = 'ties' | 'communities' | 'events' | 'names';
export type Quality = 'auto' | 'high' | 'low';
export interface Picked { entity?: number; cell?: number; community?: number }
export interface Hovered { entity?: number; cell?: number; x: number; y: number }

export interface WorldViewOptions {
  reducedMotion?: boolean;
  /** Text for the 'names' overlay. Without it an individual is shown by its id and a community by its id and size. */
  nameOf?: (id: number) => string;
  communityNameOf?: (c: CommunityView) => string;
}
export interface WorldView {
  handle(m: HostMsg): void;
  setLens(l: Lens): void;
  setOverlay(o: Overlay, on: boolean): void;
  select(id: number | null): void;
  /** Index into the latest GraphMsg.communities; the choice then follows that community's stable id. */
  selectCommunity(index: number | null): void;
  /** Rings a place on the ground. */
  selectCell(cell: number | null): void;
  focus(target: Picked, opts?: { follow?: boolean }): void;
  showEvents(e: PlacedEvent[]): void;
  onPick(fn: (p: Picked | null) => void): void;
  /** Coordinates are css pixels relative to the container; they are also passed separately. */
  onHover(fn: (p: Hovered | null, x: number, y: number) => void): void;
  resetCamera(): void;
  setQuality(q: Quality): void;
  /** Css pixels covered by interface at each edge. The world stays full-bleed; its centre moves to the middle of what is left. */
  setInsets(i: { left?: number; top?: number; right?: number; bottom?: number }): void;
  stats(): { fps: number; calls: number };
  dispose(): void;
}

/** pixel ratio cap, MSAA samples, bloom + grain, low-cost shaders */
const TIERS = [
  { dpr: 0.75, samples: 0, fancy: false, low: true },
  { dpr: 1, samples: 0, fancy: false, low: true },
  { dpr: 1.5, samples: 2, fancy: true, low: false },
  { dpr: 2, samples: 4, fancy: true, low: false },
] as const;
const WRAP_S = 4096; // shader time restarts here, before 32-bit floats grow coarse
const LABELS = 16;

/** Throws if the browser offers no WebGL2; the caller decides what to say about it. */
export function createWorldView(container: HTMLElement, opts: WorldViewOptions = {}): WorldView {
  const reduced = opts.reducedMotion ?? matchMedia('(prefers-reduced-motion: reduce)').matches;
  const renderer = new WebGLRenderer({ antialias: false, alpha: false, stencil: false, powerPreference: 'high-performance' });
  renderer.info.autoReset = false;
  const canvas = renderer.domElement;
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'application');
  canvas.setAttribute('aria-label', 'Three-dimensional view of the world. Drag to orbit, right-drag or W A S D to move, Q and E to turn, scroll or plus and minus to zoom, Home to reset.');
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;user-select:none;-webkit-user-select:none;';
  if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
  container.appendChild(canvas);

  const scene = new Scene();
  const shared = createShared();
  shared.uMotion.value = reduced ? 0 : 1;
  const blanks = [shared.uRelief.value, shared.uAux.value, shared.uLayA.value, shared.uLayB.value, shared.uLayC.value, shared.uLight.value];
  const layers = new Layers(shared);
  const ground = new Ground(scene, shared);
  const matter = new Matter(scene, shared);
  const bodies = new Bodies(scene, shared);
  const store = bodies.store;
  const ties = new Ties(scene, shared);
  const fields = new Fields(ground.communityUniforms);
  const weather = new Weather(scene, shared);
  const pulses = new Pulses(scene, shared);
  const marks = new Marks(scene, shared);
  const post = new Post(renderer);
  const rig = new Rig(canvas, reduced);
  const labels = new Labels(container);

  let relief: Relief | null = null;
  let heldLayers: LayersMsg | null = null;
  let communities: CommunityView[] = [];
  let lens: Lens = 'natural';
  let names = false;
  let selected = -1, chosen = -1, lostX = NaN, lostZ = NaN, followed = -1;
  let hovered = -1;
  let pick: (p: Picked | null) => void = () => {};
  let hover: (p: Hovered | null, x: number, y: number) => void = () => {};
  let disposed = false, lost = false, raf = 0;

  // ── light ────────────────────────────────────────────────────────────────────────────────
  let dayGoal = 1, day = 1, seasonGoal = 0, season = 0;
  const DAY_SUN = new Color('#f4eee6'), LOW_SUN = new Color('#ffc99a'), MOON = new Color('#8fb0e0');
  const DAY_SKY = new Color('#a2aec4'), NIGHT_SKY = new Color('#465576');
  const light = (dt: number): void => {
    // A fast world would strobe; the light follows with a lag, so a rushing day settles into its mean.
    const k = 1 - Math.exp(-dt / (reduced ? 6 : 1.1));
    day += (dayGoal - day) * k; season += (seasonGoal - season) * k;
    const d = day * day * (3 - 2 * day);
    shared.uDay.value = d;
    const tan = 0.20 + 0.42 * d + 0.07 * season;
    shared.uSunTan.value = tan;
    const l = 1 / Math.sqrt(1 + tan * tan);
    shared.uSunDir.value.set(SUN_AZIMUTH[0] * l, tan * l, SUN_AZIMUTH[1] * l);
    const dusk = 4 * d * (1 - d);
    shared.uSunCol.value.copy(MOON).lerp(DAY_SUN, Math.min(1, d * 1.6)).lerp(LOW_SUN, dusk * 0.6).multiplyScalar(2.9 + 1.9 * d);
    shared.uSkyCol.value.copy(NIGHT_SKY).lerp(DAY_SKY, d).multiplyScalar(2.5 - 1.1 * d);
    shared.uBounce.value.copy(NIGHT_SKY).lerp(DAY_SKY, 0.35).multiplyScalar(0.7 + 0.2 * d);
  };

  // ── size and quality ─────────────────────────────────────────────────────────────────────
  let quality: Quality = 'auto', tier = 2, cssW = 1, cssH = 1, drops = 0;
  const software = /swiftshader|llvmpipe|software|basic render/i.test(gpuName(renderer));
  if (software) tier = 1; else if (window.devicePixelRatio > 1.25 && !matchMedia('(pointer: coarse)').matches) tier = 3;
  const layout = (): void => {
    cssW = Math.max(1, container.clientWidth); cssH = Math.max(1, container.clientHeight);
    const t = TIERS[quality === 'auto' ? tier : quality === 'high' ? 3 : 1];
    const dpr = Math.min(window.devicePixelRatio || 1, t.dpr);
    renderer.setPixelRatio(dpr);
    renderer.setSize(cssW, cssH, false);
    const w = renderer.domElement.width, h = renderer.domElement.height;
    post.configure(w, h, t.samples, t.fancy);
    ground.setLow(t.low);
    shared.uView.value.set(w, h);
    shared.uDpr.value = dpr;
    rig.resize(cssW, cssH);
    shared.uPx.value = h / (2 * Math.tan((rig.cam.fov * Math.PI) / 360));
    labels.resize(cssW, cssH);
  };
  const sizer = new ResizeObserver(() => { layout(); if (!raf) draw(performance.now()); });
  sizer.observe(container);

  // ── time ─────────────────────────────────────────────────────────────────────────────────
  let clock = 0, last = 0, frameAt = -1e9, interval = 0.12, frames = 0;
  let fps = 0, calls = 0, winT = 0, winN = 0, settled = 0, good = 0;
  const progress = (): number => Math.min(1, (performance.now() / 1000 - frameAt) / interval);

  const measure = (dt: number): void => {
    winT += dt; winN++;
    if (winT < 1.5) return;
    fps = winN / winT;
    winT = 0; winN = 0;
    if (quality !== 'auto' || settled++ < 1) return; // the first window includes shader compilation
    if (fps < 40 && tier > 0) { tier--; drops++; settled = 0; good = 0; layout(); }
    else if (fps > 57 && tier < 3 && drops < 2 && !software) { if (++good >= 5) { tier++; good = 0; settled = 0; layout(); } } else good = 0;
  };

  const at = { x: 0, z: 0 };
  const locate = (id: number): boolean => {
    const s = store.find(id);
    if (s < 0) return false;
    store.position(s, shared.uMix.value, at);
    return true;
  };

  // ── labels ───────────────────────────────────────────────────────────────────────────────
  const labelId = new Int32Array(LABELS).fill(-1), labelD = new Float32Array(LABELS), labelText: string[] = new Array<string>(LABELS).fill('');
  let labelClock = 1;
  const chooseLabels = (): void => {
    const f = rig.now;
    let n = 0;
    labelId.fill(-1);
    for (let s = 0; s < store.high; s++) {
      if (!store.isLive(s)) continue;
      const dx = store.move[s * 4 + 2] - f.x, dz = store.move[s * 4 + 3] - f.z, d = store.id[s] === selected ? -1 : dx * dx + dz * dz;
      if (n === LABELS && d >= labelD[n - 1]) continue;
      let i = n < LABELS ? n++ : n - 1;
      while (i > 0 && labelD[i - 1] > d) { labelD[i] = labelD[i - 1]; labelId[i] = labelId[i - 1]; i--; }
      labelD[i] = d; labelId[i] = store.id[s];
    }
    for (let i = 0; i < n; i++) labelText[i] = opts.nameOf ? opts.nameOf(labelId[i]) : `#${labelId[i]}`;
  };
  const writeLabels = (dt: number): void => {
    labels.begin();
    if (names && relief) {
      const close = 1 - Math.min(1, Math.max(0, (rig.now.dist - 34) / 14));
      if (close > 0.02) {
        labelClock += dt;
        if (labelClock > 0.3) { labelClock = 0; chooseLabels(); }
        for (let i = 0; i < LABELS; i++) {
          if (labelId[i] < 0 || !locate(labelId[i])) continue;
          const me = labelId[i] === selected;
          labels.put(rig.cam, at.x, relief.surface(at.x, at.z) + 1, at.z, labelText[i], me ? INK.blue : '#c9ced8', me ? 1 : 0.75 * close, false);
        }
      }
      if (close < 0.98) for (let i = 0; i < communities.length; i++) {
        const c = communities[i];
        const x = c.centroid[0] + 0.5 - relief.half, z = c.centroid[1] + 0.5 - relief.half;
        labels.put(rig.cam, x, relief.surface(x, z) + 2.4 + c.radius * 0.35, z, communityText[i], '#e6e9ef', (1 - close) * (selectedCommunity() >= 0 && selectedCommunity() !== i ? 0.45 : 0.95), true);
      }
    }
    labels.end();
  };
  let communityText: string[] = [];
  const selectedCommunity = (): number => { for (let i = 0; i < communities.length; i++) if (communities[i].id === fields.selected) return i; return -1; };

  // ── the loop ─────────────────────────────────────────────────────────────────────────────
  const step = (now: number): void => {
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0.016;
    if (last) measure((now - last) / 1000);
    last = now;
    draw(now, dt);
  };
  const draw = (_now: number, dt = 0): void => {
    if (lost || disposed) return;
    clock += dt;
    if (clock > WRAP_S) { clock -= WRAP_S; pulses.clearTransient(); }
    shared.uTime.value = clock;
    shared.uMix.value = progress();
    light(dt);
    if (relief) {
      layers.update(dt);
      fields.update(dt, store);
      weather.update(dt, relief.maxY);
      const present = selected >= 0 && locate(selected);
      if (present) { lostX = at.x; lostZ = at.z; }
      if (selected >= 0 && !Number.isNaN(lostX)) {
        marks.select(lostX, lostZ, present ? 1 : 0.35); // once gone, the reticle stays, faint, where it was last seen
      }
      if (selected < 0 && chosen >= 0) marks.select(relief.cellX(chosen), relief.cellZ(chosen), 0.85);
      if (followed >= 0 && locate(followed)) rig.hold(at.x, at.z);
      if (hovered >= 0 && hovered !== selected && locate(hovered)) marks.hover(at.x, at.z, 1); else marks.hover(0, 0, 0);
      pulses.update(clock);
    }
    rig.update(dt);
    shared.uCamDist.value = rig.now.dist;
    shared.uFocus.value.set(rig.now.x, rig.now.y, rig.now.z);
    matter.tufts.visible = relief !== null && rig.now.dist < 60;

    renderer.info.reset();
    if (relief) bodies.renderLamps(renderer, rig.cam);
    renderer.setRenderTarget(post.target);
    renderer.setClearColor(0x000000, 1);
    renderer.clear();
    if (relief) renderer.render(scene, rig.cam);
    post.render(reduced ? 0 : (frames++ % 64) / 64);
    calls = renderer.info.render.calls;
    writeLabels(dt);
  };
  const tick = (now: number): void => { raf = requestAnimationFrame(tick); step(now); };
  const wake = (): void => {
    const run = !document.hidden && !lost && !disposed;
    if (run && !raf) { last = 0; winT = 0; winN = 0; raf = requestAnimationFrame(tick); } else if (!run && raf) { cancelAnimationFrame(raf); raf = 0; }
  };
  document.addEventListener('visibilitychange', wake);
  const onLost = (e: Event): void => { e.preventDefault(); lost = true; wake(); };
  const onRestored = (): void => { lost = false; layout(); wake(); };
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);

  // ── picking ──────────────────────────────────────────────────────────────────────────────
  const eye = new Vector3(), p3 = new Vector3();
  /** Nearest visible body to a pixel: by its drawn size, but never harder to hit than a fingertip allows. */
  const bodyAt = (px: number, py: number, slack: number): number => {
    if (!relief) return -1;
    const cam = rig.cam, unit = cssH / (2 * Math.tan((cam.fov * Math.PI) / 360));
    eye.setFromMatrixPosition(cam.matrixWorld);
    let best = -1, bestD = Infinity;
    for (let s = 0; s < store.high; s++) {
      if (!store.isLive(s)) continue;
      store.position(s, shared.uMix.value, at);
      const y = relief.surface(at.x, at.z) + 0.45;
      p3.set(at.x, y, at.z).project(cam);
      if (p3.z > 1 || p3.z < -1) continue;
      const dx = (p3.x * 0.5 + 0.5) * cssW - px, dy = (0.5 - p3.y * 0.5) * cssH - py;
      if (Math.abs(dx) > 200 || Math.abs(dy) > 200) continue;
      const dist = Math.hypot(at.x - eye.x, y - eye.y, at.z - eye.z), size = unit / dist;
      // measured against the body's own upright outline
      const ex = Math.max(0, Math.abs(dx) - 0.2 * size), ey = Math.max(0, Math.abs(dy) - 0.48 * size), d = Math.hypot(ex, ey);
      if (d > slack) continue;
      const score = d + dist * 0.02;
      if (score >= bestD) continue;
      const t = relief.raycast(eye.x, eye.y, eye.z, (at.x - eye.x) / dist, (y + 0.4 - eye.y) / dist, (at.z - eye.z) / dist, dist);
      if (t >= 0 && t < dist - 0.8) continue; // behind a ridge
      best = store.id[s]; bestD = score;
    }
    return best;
  };
  const probe = (x: number, y: number, slack: number): Picked | null => {
    if (!relief) return null;
    const out: Picked = {};
    const id = bodyAt(x, y, slack);
    if (id >= 0) { out.entity = id; const s = store.find(id); if (s >= 0) out.cell = store.cell[s]; }
    else { const g = rig.ground(x, y); const c = g ? relief.cellAt(g.x, g.z) : -1; if (c >= 0) out.cell = c; }
    if (out.cell !== undefined) { const f = fields.at(out.cell); if (f >= 0 && f < communities.length) out.community = f; }
    return out.cell === undefined && out.entity === undefined ? null : out;
  };
  const coarse = matchMedia('(pointer: coarse)');
  rig.onClick = (x, y) => pick(probe(x, y, coarse.matches ? 22 : 9));
  rig.onPan = () => { followed = -1; };
  let hoverQueued = false, hx = 0, hy = 0;
  rig.onMove = (x, y) => {
    hx = x; hy = y;
    if (hoverQueued) return;
    hoverQueued = true;
    requestAnimationFrame(() => {
      hoverQueued = false;
      if (disposed || rig.dragging) return;
      const p = probe(hx, hy, 7);
      hovered = p?.entity ?? -1;
      canvas.style.cursor = hovered >= 0 ? 'pointer' : 'default';
      hover(p ? { entity: p.entity, cell: p.cell, x: hx, y: hy } : null, hx, hy);
    });
  };
  rig.onLeave = () => { hovered = -1; canvas.style.cursor = rig.dragging ? 'grabbing' : 'default'; hover(null, hx, hy); };

  // ── messages ─────────────────────────────────────────────────────────────────────────────
  const onFrame = (m: FrameMsg): void => {
    if (!relief) return;
    const now = performance.now() / 1000, gap = now - frameAt, mix = progress();
    const snap = frameAt < 0 || gap > 3;
    interval = snap ? 0.12 : Math.max(0.05, Math.min(1.2, interval + (gap * 1.08 - interval) * 0.25));
    frameAt = now;
    bodies.frame(m, relief, mix, snap);
    shared.uMix.value = 0;
    dayGoal = m.daylight; seasonGoal = m.season * 2 - 1;
    if (snap) { day = m.daylight; season = seasonGoal; }
    weather.frame(m, relief.half);
    fields.touch();
    ties.sync(store);
    if (selected >= 0) { const s = store.find(selected); if (s >= 0) marks.trail(store, s, relief); }
  };
  const applyLens = (): void => {
    const on = LENS[lens].on;
    ground.setLens(lens);
    bodies.setLens(lens);
    shared.uGroundLens.value = on === 'ground' ? 1 : 0;
    shared.uBodyLens.value = on === 'bodies' ? 1 : 0;
  };

  layout(); applyLens(); light(0); wake();

  return {
    handle(m) {
      if (disposed) return;
      switch (m.t) {
        case 'terrain': {
          if (relief?.same(m)) break; // a reconnection to the same world keeps camera, selection and trails
          relief?.dispose();
          relief = new Relief(m);
          shared.uSize.value = m.size;
          shared.uRelief.value = relief.map; shared.uAux.value = relief.aux;
          ground.build(relief);
          layers.resize(m.size); fields.resize(m.size); bodies.resize(m.size);
          matter.clear(); ties.clear(); weather.reset(); pulses.clear(); marks.clear();
          communities = []; communityText = []; fields.selected = -1; selected = -1; chosen = -1; ties.selected = -1; followed = -1; hovered = -1; frameAt = -1e9; lostX = NaN;
          rig.setRelief(relief);
          if (heldLayers && heldLayers.flora.length === m.size * m.size) { layers.set(heldLayers); matter.set(heldLayers, relief); }
          heldLayers = null;
          break;
        }
        case 'layers':
          if (!relief) { heldLayers = m; break; }
          if (m.flora.length !== relief.size * relief.size) break;
          layers.set(m); matter.set(m, relief);
          break;
        case 'frame': onFrame(m); break;
        case 'graph': {
          communities = m.communities;
          const ids = new Int32Array(m.communities.length);
          for (let i = 0; i < ids.length; i++) ids[i] = m.communities[i].id;
          communityText = m.communities.map((c) => (opts.communityNameOf ? opts.communityNameOf(c) : `C${c.id} · ${c.size}`));
          bodies.setCommunities(ids); fields.graph(ids);
          ties.graph(m.edges); ties.sync(store);
          break;
        }
        case 'pulse': if (relief && !document.hidden) pulses.emit(m, relief, clock); break;
        default: break;
      }
    },
    setLens(l) { lens = l; applyLens(); },
    setOverlay(o, on) {
      if (o === 'ties') { ties.on = on; ties.sync(store); }
      else if (o === 'communities') { fields.on = on; fields.touch(); }
      else if (o === 'events') pulses.setPins(on);
      else names = on;
    },
    select(id) {
      selected = id ?? -1; ties.selected = selected; lostX = NaN; labelClock = 1;
      if (followed !== selected) followed = -1;
      marks.clearSelection();
      const s = selected >= 0 ? store.find(selected) : -1;
      if (s >= 0 && relief) marks.trail(store, s, relief);
      ties.sync(store);
    },
    selectCommunity(index) { fields.selected = index === null ? -1 : (communities[index]?.id ?? -1); fields.touch(); },
    selectCell(cell) { chosen = cell ?? -1; if (selected < 0) marks.clearSelection(); },
    focus(t, o) {
      if (!relief) return;
      followed = -1;
      if (t.entity !== undefined) {
        if (!locate(t.entity)) return;
        rig.fly({ x: at.x, z: at.z, dist: Math.min(rig.goal.dist, 24), pitch: Math.min(rig.goal.pitch, 0.6) });
        if (o?.follow) followed = t.entity;
      } else if (t.community !== undefined) {
        const c = communities[t.community];
        if (c) rig.fly({ x: c.centroid[0] + 0.5 - relief.half, z: c.centroid[1] + 0.5 - relief.half, dist: Math.max(26, Math.min(relief.size * 1.6, c.radius * 6 + 14)) });
      } else if (t.cell !== undefined && t.cell >= 0 && t.cell < relief.size * relief.size) {
        rig.fly({ x: relief.cellX(t.cell), z: relief.cellZ(t.cell), dist: Math.min(rig.goal.dist, 34) });
      }
    },
    showEvents(e) { pulses.showEvents(e, relief); },
    onPick(fn) { pick = fn; },
    onHover(fn) { hover = fn; },
    resetCamera() { followed = -1; rig.home(); },
    setQuality(q) { quality = q; settled = 0; good = 0; layout(); },
    setInsets(i) { rig.setInsets(i.left ?? 0, i.top ?? 0, i.right ?? 0, i.bottom ?? 0); },
    stats: () => ({ fps: Math.round(fps * 10) / 10, calls }),
    dispose() {
      if (disposed) return;
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', wake);
      canvas.removeEventListener('webglcontextlost', onLost); canvas.removeEventListener('webglcontextrestored', onRestored);
      sizer.disconnect(); rig.dispose(); labels.dispose(); marks.dispose(); pulses.dispose(); weather.dispose(); ties.dispose();
      fields.dispose(); bodies.dispose(); matter.dispose(); ground.dispose(); layers.dispose(); relief?.dispose(); post.dispose();
      for (const b of blanks) b.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}

function gpuName(r: WebGLRenderer): string {
  const gl = r.getContext(), x = gl.getExtension('WEBGL_debug_renderer_info');
  return String(gl.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
}
