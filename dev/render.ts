/**
 * DEVELOPMENT HARNESS — NOT PART OF THE PRODUCT, NEVER IMPORTED BY IT.
 * Drives the world view without a running simulation: the land, water, climate and plants come from the
 * real World, but the bodies, ties, communities and pulses here are SYNTHETIC random walkers whose only
 * purpose is to exercise the renderer. Nothing shown on this page is a result.
 *
 * Query: ?seed=7&size=96&n=600&tps=6&day=0..1 (freeze daylight)&quality=high|low|auto&storm=1&still=1
 */
import '@fontsource-variable/geist/index.css';
import '@fontsource-variable/geist-mono/index.css';
import { makeConfig } from '../src/engine/config.ts';
import { hash01 } from '../src/engine/core/rng.ts';
import { ACT, EV, type ISim } from '../src/engine/types.ts';
import { World } from '../src/engine/world/World.ts';
import type { CommunityView, FrameMsg, HostMsg } from '../src/host/protocol.ts';
import { layersMsg, terrainMsg } from '../src/host/views.ts';
import { createWorldView, type Quality } from '../src/render/WorldView.ts';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number): number => (q.has(k) ? Number(q.get(k)) : d);
const size = num('size', 96), N = num('n', 600), tps = num('tps', 6), groups = num('groups', 7);
const cfg = makeConfig({ seed: num('seed', 7), size });
const world = new World(cfg, () => null);
for (let t = 1; t <= num('warm', 600); t++) world.step(t);

let k = 1;
const rnd = (): number => hash01(k++, 991);
const land: number[] = [];
for (let c = 0; c < size * size; c++) if (world.passable(c) && world.terrain[c] >= 2) land.push(c);
interface Walker { id: number; cell: number; prev: number; home: number; group: number; act: number; target: number; a: Uint8Array }
const homes = Array.from({ length: groups }, () => land[Math.floor(rnd() * land.length)]);
let nextId = 1;
const make = (): Walker => {
  const group = rnd() < 0.85 ? Math.floor(rnd() * groups) : -1;
  const home = group >= 0 ? homes[group] : land[Math.floor(rnd() * land.length)];
  const hue = group >= 0 ? group / groups : rnd();
  const tone = (o: number): number => Math.round(255 * Math.min(1, Math.max(0, 0.5 + 0.42 * Math.cos(6.283 * (hue + o)) + (rnd() - 0.5) * 0.25)));
  const age = Math.round(rnd() * 230);
  return { id: nextId++, cell: home, prev: home, home, group, act: 0, target: -1, a: new Uint8Array([120 + rnd() * 135, 40 + rnd() * 215, age, 0, tone(0), tone(0.33), tone(0.67), (rnd() < 0.05 ? 1 : 0) | (rnd() < 0.05 ? 2 : 0) | (age < 40 ? 4 : 0) | (rnd() < 0.1 ? 8 : 0)]) };
};
const pop = Array.from({ length: N }, make);
const x = (c: number): number => c % size, y = (c: number): number => Math.floor(c / size);
const move = (w: Walker): void => {
  w.prev = w.cell;
  const pull = Math.hypot(x(w.home) - x(w.cell), y(w.home) - y(w.cell)) > 5 && rnd() < 0.55;
  const dx = pull ? Math.sign(x(w.home) - x(w.cell)) : Math.floor(rnd() * 3) - 1, dy = pull ? Math.sign(y(w.home) - y(w.cell)) : Math.floor(rnd() * 3) - 1;
  const nx = x(w.cell) + dx, ny = y(w.cell) + dy, c = ny * size + nx;
  if (nx >= 0 && ny >= 0 && nx < size && ny < size && world.passable(c)) { w.cell = c; world.tread(c); world.tread(c); }
};
for (let i = 0; i < 160; i++) for (const w of pop) if (rnd() < 0.6) move(w);
for (let g = 0; g < groups; g++) for (let i = 0; i < 9; i++) {
  const c = homes[g] + Math.floor(rnd() * 7 - 3) + size * Math.floor(rnd() * 7 - 3);
  if (c < 0 || c >= size * size || !world.passable(c)) continue;
  if (i < 5) world.affix(c, world.mineralMat[i % world.mineralMat.length], 4 + rnd() * 60, 1, 1); else if (i < 7) world.addPile(c, world.floraMat[0], 2 + rnd() * 20, 1, 1); else world.mark(c, Math.floor(rnd() * 1024), 1, 1);
}
const fireAt = land[Math.floor(land.length * 0.37)];
if (num('fire', 1)) for (const d of [0, 1, size, size + 1, -1]) world.ignite(fireAt + d, 30);

let tick = 700;
const frame = (): FrameMsg => {
  const n = pop.length, attrs = new Uint8Array(n * 8);
  pop.forEach((w, i) => { attrs.set(w.a, i * 8); attrs[i * 8 + 3] = w.act; });
  return {
    t: 'frame', tick, n, season: 0.5 + 0.5 * Math.sin(tick / 200), daylight: num('day', 0.5 + 0.5 * Math.sin((tick / 20) * 6.283)),
    storm: num('storm', 0) ? [size * 0.62, size * 0.4, 13, 0.9] : null,
    ids: Uint32Array.from(pop, (w) => w.id), cells: Uint16Array.from(pop, (w) => w.cell), prev: Uint16Array.from(pop, (w) => w.prev), attrs,
    comm: Int16Array.from(pop, (w) => w.group), target: Int32Array.from(pop, (w) => w.target),
  };
};
const graph = (): HostMsg => {
  const communities = homes.map((h, i): CommunityView => {
    const m = pop.filter((w) => w.group === i), cx = m.reduce((s, w) => s + x(w.cell), 0) / Math.max(1, m.length), cy = m.reduce((s, w) => s + y(w.cell), 0) / Math.max(1, m.length);
    return { id: i + 1, size: m.length, founded: 0, centroid: [cx || x(h), cy || y(h)], radius: 5, cohesion: 0, hostilityOut: 0, kinship: 0, dialect: 0, sharedPractices: 0, influence: [], concentration: 0, holdings: 0, exchange: { gifts: 0, swaps: 0, seizures: 0 } };
  });
  const e: number[] = [];
  for (let i = 0; i < Math.min(2400, pop.length * 3); i++) {
    const a = pop[Math.floor(rnd() * pop.length)], b = pop[Math.floor(rnd() * pop.length)];
    if (a === b || (a.group !== b.group && rnd() < 0.96)) continue;
    e.push(a.id, b.id, Math.round(a.group === b.group ? 100 * rnd() - 15 : 60 - 150 * rnd()), Math.round(100 * rnd()));
  }
  return { t: 'graph', tick, communities, edges: Int32Array.from(e) };
};
const pulses = (): HostMsg => {
  const d: number[] = [], kinds = [EV.SIGNAL, EV.SIGNAL, EV.SIGNAL, EV.GIVE, EV.SWAP, EV.STRIKE, EV.SEIZE, EV.MATE, EV.STORY, EV.DISCOVERY, EV.BIRTH, EV.DEATH, EV.MARK];
  for (let i = 0; i < num('pulses', Math.max(2, N / 90)); i++) { const w = pop[Math.floor(rnd() * pop.length)], o = pop.find((v) => v.group === w.group && v !== w && Math.abs(x(v.cell) - x(w.cell)) < 4 && rnd() < 0.2); d.push(kinds[Math.floor(rnd() * kinds.length)], w.cell, o ? o.cell : -1, 100); }
  return { t: 'pulse', tick, data: Int32Array.from(d) };
};

const view = createWorldView(document.getElementById('world')!, {});
view.setQuality((q.get('quality') ?? 'auto') as Quality);
view.handle(terrainMsg(world));
const layers = (): void => view.handle(layersMsg({ world, tick } as unknown as ISim));
layers(); view.handle(frame()); view.handle(graph());
const step = (): void => {
  tick++;
  if (!q.has('warm0')) world.step(tick);
  for (const w of pop) {
    w.target = -1;
    const r = rnd();
    if (r < 0.45) { w.act = ACT.MOVE; move(w); } else { w.prev = w.cell; if (r < 0.7) w.act = Math.floor(rnd() * 16); }
  }
  if (rnd() < 0.5) { pop.splice(Math.floor(rnd() * pop.length), 1); pop.push(make()); }
  if (num('storm', 0) || num('fire', 1)) for (const d of [0, 1, size]) if (world.fire[fireAt + d] < 5) world.fire[fireAt + d] = 20;
  view.handle(frame()); view.handle(pulses());
  if (tick % 10 === 0) layers();
  if (tick % 40 === 0) view.handle(graph());
};
if (!num('still', 0)) setInterval(step, 1000 / tps);
const note = document.getElementById('note')!;
let picked = '';
view.onPick((p) => { picked = JSON.stringify(p); view.select(p?.entity ?? null); });
view.onHover(() => {});
setInterval(() => { const s = view.stats(); note.textContent = `DEV HARNESS · bodies are synthetic\n${s.fps} fps · ${s.calls} calls · ${pop.length} bodies ${picked}`; }, 500);
Object.assign(window, { view, pop, homes, step, fireAt, picked: () => picked });
