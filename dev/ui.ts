/**
 * DEV ONLY. Drives the interface with invented messages so that every state can be looked at without a
 * world. Nothing in src/ imports this, and the page carries a permanent "synthetic data" flag.
 * ?state=run|dormant|catchup|extinct|lost|error|server|empty|unsaved   ?view=real uses the true renderer.
 */
import '@fontsource-variable/geist/index.css';
import '@fontsource-variable/geist-mono/index.css';
import '../src/ui/ui.css';
import { App } from '../src/ui/App.ts';
import type { View } from '../src/ui/view.ts';
import type { ChronicleEntry, Command, CommunityView, EntityView, HostMsg, Link, MaterialView, StatusMsg } from '../src/host/protocol.ts';
import { DEFAULT_CONFIG } from '../src/engine/config.ts';
import { ACT_NAMES, DRIVE_NAMES, formText, type Intervention } from '../src/engine/types.ts';
import { STAT_DEFS } from '../src/observer/stats.ts';
import { DETECTORS } from '../src/observer/patterns.ts';

const q = new URLSearchParams(location.search), mode = q.get('state') ?? 'run';
let seed = 7;
const rnd = (): number => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];
const cfg = { ...DEFAULT_CONFIG, seed: 2814749767 }, S = cfg.size, YEAR = cfg.ticksPerDay * cfg.daysPerYear;

function link(): Link {
  let on: (m: HostMsg) => void = () => {}, onState: (s: 'connecting' | 'open' | 'lost') => void = () => {};
  let tick = mode === 'empty' ? 3 : 27431, phase: StatusMsg['phase'] = ({ dormant: 'dormant', catchup: 'catching-up', extinct: 'extinct' } as Record<string, StatusMsg['phase']>)[mode] ?? 'running';
  let tps = 200, worldId = 'w-2814749767-a', error: string | undefined, watching: number | null = null, comm: number | null = null, cell: number | null = null, done = 41200;
  const n = mode === 'extinct' ? 0 : 214, ids = Uint32Array.from({ length: n }, (_, i) => 900 + i * 3), pos = Array.from({ length: n }, () => { const c = pick([[30, 40], [55, 52], [62, 30], [40, 66]]); return [c[0] + (rnd() - 0.5) * 14, c[1] + (rnd() - 0.5) * 14]; });
  const height = new Float32Array(S * S), terrain = new Uint8Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const d = Math.hypot(x - S / 2, y - S / 2) / (S / 2); const v = Math.max(0, Math.min(1, 0.85 - d * 0.75 + 0.09 * Math.sin(x / 7) * Math.cos(y / 9) + 0.05 * Math.sin(x / 2.3 + y / 3))); height[y * S + x] = v; terrain[y * S + x] = v < 0.28 ? 0 : v < 0.36 ? 1 : v > 0.78 ? 3 : 2; }
  const status = (): StatusMsg => ({ t: 'status', mode: mode === 'server' || mode === 'lost' ? 'server' : 'browser', phase, worldId, config: cfg, tick, targetTps: tps, actualTps: phase === 'running' ? (tps === 0 ? 2140 : tps > 800 ? 612 : tps * 0.993) : phase === 'catching-up' ? 5200 : 0, savedAt: Date.now() - 12000, durable: mode !== 'unsaved', dormantMs: mode === 'dormant' || mode === 'catchup' ? (7 * 60 + 12) * 60000 : 0, catchup: mode === 'dormant' && phase === 'dormant' ? { done: 0, total: 259200 } : phase === 'catching-up' ? { done, total: 259200 } : null, error });
  const row = (t: number): number[] => {
    const y = t / YEAR, pop = mode === 'extinct' ? Math.max(0, Math.round(230 * Math.sin(Math.min(Math.PI, y / 22.6 * Math.PI)) * (0.9 + 0.1 * Math.sin(y * 5)))) : Math.round(100 + 90 * Math.tanh(y / 6) + 26 * Math.sin(y * 1.1) + 14 * Math.sin(y * 6.28) + 5 * rnd());
    return [t, ...STAT_DEFS.map((d) => d.key === 'population' ? pop : d.key === 'temperature' ? 14 + 8 * Math.sin(y * 6.28) + 2 * Math.sin(y / 2) : d.key === 'births' ? Math.max(0, 2 + 2 * Math.sin(y * 6.28) + rnd() * 2) * +(pop > 0) : d.key === 'deaths' ? Math.max(0, 1.4 + 3 * Math.max(0, Math.sin(y * 1.1 + 2)) * rnd() + rnd()) * +(pop > 0) : d.key === 'strikes' ? 0.02 * Math.max(0, Math.sin(y * 0.9 - 1)) ** 4 + 0.001 * rnd() : d.key === 'swaps' ? 0.05 * Math.max(0, Math.tanh((y - 6) / 5)) * (0.7 + 0.3 * rnd()) : d.unit === '0–1' || d.unit.startsWith('share') ? 0.55 + 0.25 * Math.sin(y + d.key.length) + 0.03 * rnd() : (d.key.length + 3) * (1 + 0.4 * Math.sin(y / 2 + d.key.length) + 0.1 * rnd()))];
  };
  const kinds = ['birth', 'death', 'gift', 'exchange', 'violence', 'discovery', 'practice', 'word', 'storm', 'first', 'learning'];
  let eid = 1;
  const entry = (t: number): ChronicleEntry => { const k = pick(kinds), a = 100 + Math.floor(rnd() * 800), b = 100 + Math.floor(rnd() * 800), x = 25 + Math.floor(rnd() * 45), y = 25 + Math.floor(rnd() * 45); return { id: eid++, tick: t, kind: k, actors: k === 'storm' ? [] : [a, b], cell: y * S + x, weight: Math.round(rnd() ** 2 * 100) / 100, text: { birth: `#${a} was born to #${b} at (${x}, ${y}), generation 7.`, death: `#${a} died at (${x}, ${y}) aged 5.21 years; cause: exposure.`, gift: `#${a} gave 1.4 of nourishing plant matter M3 to #${b} at (${x}, ${y}).`, exchange: `#${a} and #${b} exchanged 1 of hard, sharp compound M41, called "kati" by 23 for 2.5 of nourishing plant matter M2 at (${x}, ${y}).`, violence: `#${a} struck #${b} at (${x}, ${y}), damage 0.21.`, discovery: `Hard, sharp compound M${eid} existed for the first time at (${x}, ${y}), made by #${a} from hard mineral M9 and sticky plant matter M4.`, practice: `#${a} took over practice 31 from #${b} at (${x}, ${y}): gather mineral M9, then combine mineral M9, then put down.`, word: `#${a} coined "shuvi" for fresh water at (${x}, ${y}).`, storm: `A storm formed at (${x}, ${y}), power 0.8.`, first: `First recorded accepted exchange. #${a} and #${b} exchanged 1 of mineral M9 for 1 of flesh M7 at (${x}, ${y}).`, learning: `#${a} learned to make tough compound M38 from #${b} at (${x}, ${y}).` }[k]! }; };
  const log = mode === 'empty' ? [] : Array.from({ length: 420 }, (_, i) => entry(Math.floor((i / 420) * tick)));
  if (mode === 'run') log.splice(300, 0, { id: 0.5 + 300, tick: log[300].tick, kind: 'intervention', actors: [], cell: -1, weight: 1, text: 'Operator intervention: temperature shifted by +2 °C.' });
  const communities: CommunityView[] = mode === 'extinct' ? [] : [[62, 0.41, -0.12], [48, 0.32, 0.04], [31, 0.55, -0.3], [17, 0.2, 0.01]].map(([size, co, ho], i) => ({ id: 3 + i * 4, size, founded: 4000 + i * 3000, centroid: [[30, 40], [55, 52], [62, 30], [40, 66]][i] as [number, number], radius: 7, cohesion: co, hostilityOut: ho, kinship: 0.18 + i * 0.04, dialect: 0.71 - i * 0.1, sharedPractices: 4 - i, influence: i === 3 ? [] : [{ id: 903, share: 0.21 }, { id: 933, share: 0.13 }, { id: 960, share: 0.08 }], concentration: 0.44, holdings: 0.37, exchange: { gifts: 41, swaps: 17, seizures: 6 } }));
  const mats: MaterialView[] = Array.from({ length: 46 }, (_, i) => ({ id: i, origin: i < 6 ? 'flora' : i < 7 ? 'prey' : i < 8 ? 'remains' : i < 13 ? 'mineral' : 'compound', props: Array.from({ length: 12 }, () => rnd() ** 1.6), depth: i < 13 ? 0 : 1 + Math.floor((i - 13) / 9), parents: i < 13 ? null : [Math.floor(rnd() * (i - 1)), Math.floor(rnd() * (i - 1)), Math.floor(rnd() * 4)], firstMadeBy: i < 13 ? -1 : 100 + i * 7, firstMadeAt: i < 13 ? -1 : 1000 + i * 400, inHands: rnd() * 60, inPiles: rnd() * 90, inStructures: rnd() * 40, knownBy: i < 13 ? 0 : Math.floor(rnd() * 90), words: i % 3 ? [{ text: formText(Math.floor(rnd() * 1024)), users: 40 - i % 20 }, { text: formText(Math.floor(rnd() * 1024)), users: 6 }] : [] }));
  const practices = Array.from({ length: 22 }, (_, i) => ({ id: i, parent: i < 5 ? -1 : Math.floor(rnd() * i), steps: Array.from({ length: 2 + Math.floor(rnd() * 3) }, () => pick(['gather hard mineral M9', 'combine hard, sharp compound M41', 'put down', 'move', 'affix tough compound M22 ', 'ingest nourishing plant matter M2'])), holders: Math.floor(rnd() * 60), uses: Math.floor(rnd() * 900), born: 2000 + i * 900, inventor: 120 + i * 11, meanValue: rnd() - 0.2 }));
  const words = Array.from({ length: 30 }, (_, i) => ({ concept: pick(['fresh water', 'nourishing plant matter M2', 'good', 'bad', 'energy', '#903', 'strike', 'hard, sharp compound M41']) + (i > 7 ? ` ${i}` : ''), forms: Array.from({ length: 1 + Math.floor(rnd() * 4) }, (_, j) => ({ text: formText(Math.floor(rnd() * 1024)), users: Math.floor(70 / (j + 1) * rnd()) + 1 })).sort((a, b) => b.users - a.users) }));
  const patterns = DETECTORS.map((d, i) => ({ key: d.key, title: d.title, present: i % 3 === 1, strength: i % 3 === 1 ? 0.3 + rnd() * 0.6 : 0, evidence: i % 3 === 1 ? `214 of 540 giver–receiver pairs had earlier been the other way round; 88.2 expected from who was near the giver (z = 9.4).` : `Not enough to judge: ${Math.floor(rnd() * 39)} exchanges in the last 2400 ticks recorded, 40 needed.`, since: i % 3 === 1 ? 12000 + i * 900 : -1 }));
  const entity = (id: number): EntityView | null => {
    if (id > 1600) return null;
    const alive = ids.includes(id), k = (i: number): number => { const v = Math.sin(id * 12.9898 + i * 78.233) * 43758.5453; return v - Math.floor(v); }, w = 0.03 * Math.sin(tick / 40);
    return { id, alive, bornTick: 20100, diedTick: alive ? -1 : 26011, cause: alive ? null : 'violence, struck by #912', ageYears: 6.1, lifespanYears: 11.8, generation: 7, parents: [612, 588], children: [1002, 1041, 1120], cell: 40 * S + 30, community: alive ? 3 : -1,
      bodily: ['energy', 'water', 'warmth', 'fatigue', 'health', 'stress', 'libido', 'curiosity', 'company'].map((name, i) => ({ name, value: k(i) * 0.9 + w })), traits: ['size', 'metabolism', 'speed', 'sight', 'lifespan', 'comfort', 'immunity', 'learnRate', 'temperature', 'discount', 'retention', 'fidelity', 'curiosity', 'plasticity', 'talk', 'r', 'g', 'b'].map((name, i) => ({ name, value: name === 'lifespan' ? 11.8 : k(i + 20) })), cares: DRIVE_NAMES.map((name, i) => ({ name, value: (k(i + 40) - 0.45) * 1.8 })),
      doing: { act: 'swap', text: 'offer hard, sharp compound M41 in exchange to #933' }, goal: alive ? { text: 'obtain nourishing plant matter M2', sinceTick: tick - 90, urgency: 0.7, progress: 0.35 + w, from: 933 } : null,
      goalLog: alive ? Array.from({ length: 14 }, (_, i) => ({ text: pick(['relieve water', 'approach #933', 'reach (41, 38)', 'try untried combinations']), outcome: pick(['met', 'dropped', 'displaced']), from: 25000 + i * 100, to: 25060 + i * 100, reward: k(i) - 0.4 })) : [],
      decisions: alive ? Array.from({ length: 12 }, (_, i) => ({ tick: tick - (11 - i) * 9, explored: i % 5 === 0, reward: k(i) * 0.4 - 0.1, goal: 'obtain nourishing plant matter M2', options: [{ text: 'offer hard, sharp compound M41 in exchange to #933', q: 0.42, p: 0.46, chosen: i % 5 !== 0 }, { text: 'gather nourishing plant matter M2 at (31, 40)', q: 0.31, p: 0.27, chosen: false }, { text: 'move toward (34, 44)', q: 0.12, p: 0.11, chosen: false }, ...(i % 5 ? [] : [{ text: 'strike #933', q: -0.2, p: 0.02, chosen: true }])] })) : [],
      memories: alive ? Array.from({ length: 26 }, (_, i) => ({ layer: pick(['recent', 'long', 'story'] as const), tick: tick - i * 130, text: pick(['drank fresh water at (31, 42)', '#933 gave nourishing plant matter M2 at (30, 40)', '#871 struck #612 at (55, 50)', 'ingested toxic plant matter M5']), value: k(i) * 2 - 1, strength: k(i + 5), hops: i % 3, distortions: i % 4 })) : [], places: alive ? Array.from({ length: 7 }, (_, i) => ({ cell: (38 + i) * S + 30, text: `fresh water at (30, ${38 + i})`, value: k(i) - 0.2, confidence: k(i + 9), heardFrom: i % 2 ? 933 : -1 })) : [],
      relations: alive ? Array.from({ length: 23 }, (_, i) => ({ id: 903 + i * 6, alive: i % 6 !== 5, valence: k(i + 60) * 1.6 - 0.6, familiarity: Math.max(0.05, 1 - i / 24), trust: k(i + 70), balance: k(i) * 6 - 3, heeded: Math.floor(k(i) * 9), harmed: i % 7 === 0 ? 2 : 0, kin: i % 5 === 0 ? 0.5 : 0 })) : [], inventory: alive ? [{ mat: 41, label: 'hard, sharp compound M41, called "kati" by 23', qty: 2.4 }, { mat: 2, label: 'nourishing plant matter M2', qty: 0.6 }] : [],
      recipes: alive ? [{ text: 'strike hard mineral M9 with hard mineral M10 → hard, sharp compound M41', value: 0.44, uses: 31, from: 933 }] : [], practices: alive ? practices.slice(0, 3).map((p) => ({ id: p.id, steps: p.steps, value: p.meanValue, uses: p.uses, from: -1 })) : [], lexicon: alive ? words.slice(0, 14).map((x, i) => ({ concept: x.concept, form: x.forms[0].text, weight: 1 - i / 15 })) : [], acts: ACT_NAMES.map((name, i) => ({ name, share: k(i + 80) / 9, skill: k(i + 90) })), drift: alive ? ACT_NAMES.map((name, i) => ({ name, value: k(i + 100) * 3 })) : [] };
  };
  const frame = (): void => { const attrs = new Uint8Array(n * 8), cells = new Uint16Array(n), prev = new Uint16Array(n), cm = new Int16Array(n); for (let i = 0; i < n; i++) { prev[i] = Math.floor(pos[i][1]) * S + Math.floor(pos[i][0]); pos[i][0] += (rnd() - 0.5) * 0.4; pos[i][1] += (rnd() - 0.5) * 0.4; cells[i] = Math.floor(pos[i][1]) * S + Math.floor(pos[i][0]); attrs.set([200, 150, (i * 7) % 255, i % 17, (i * 31) % 255, (i * 57) % 255, (i * 91) % 255, 0], i * 8); cm[i] = i % 5 - 1; } on({ t: 'frame', tick, n, season: 0.5 + 0.5 * Math.sin((tick / YEAR) * 6.283), daylight: 0.8, storm: null, ids, cells, prev, attrs, comm: cm, target: new Int32Array(n).fill(-1) }); };
  const views = (): void => { if (watching !== null) on({ t: 'inspect', data: entity(watching) }); if (comm !== null) { const c = communities.find((x) => x.id === comm); on({ t: 'community', data: c ? { ...c, members: [...ids].slice(0, c.size), words: words.slice(0, 12), practices: practices.slice(0, 7), history: Array.from({ length: 60 }, (_, i) => ({ tick: 6000 + i * 360, size: Math.round(8 + i * 0.8 + 6 * Math.sin(i / 5)) })) } : null }); } if (cell !== null) on({ t: 'cell', data: { cell, terrain: 'land', temperature: 17.3, felt: 19.1, fertility: 0.62, moisture: 0.4, flora: [{ mat: 2, label: 'nourishing plant matter M2', qty: 2.1 }], prey: 0.4, predators: 0.02, minerals: [{ mat: 9, label: 'hard mineral M9', qty: 38 }], pile: [], structure: [{ mat: 22, label: 'tough compound M22', qty: 6 }], maker: 612, mark: { text: 'shuvi', author: 903 }, occupants: [903, 933] } }); };
  const start = (): void => {
    onState('open'); on(status());
    const u8 = (f: (i: number) => number): Uint8Array => Uint8Array.from({ length: S * S }, (_, i) => f(i));
    on({ t: 'terrain', size: S, seaLevel: 0.36, height, terrain, fresh: new Uint8Array(S * S) });
    on({ t: 'layers', tick, flora: u8((i) => terrain[i] === 2 ? 120 : 0), prey: u8(() => 20), predators: u8(() => 3), fertility: u8(() => 140), moisture: u8(() => 120), temperature: new Int8Array(S * S).fill(16), minerals: u8(() => 30), fire: u8(() => 0), wear: u8(() => 0), structures: [], piles: [], marks: [] });
    if (mode !== 'empty') { const rows: number[][] = []; for (let t = 60; t <= tick; t += 60) rows.push(row(t)); on({ t: 'stats', keys: STAT_DEFS.map((d) => d.key), rows, reset: true }); }
    on({ t: 'graph', tick, communities, edges: new Int32Array(0) });
    if (mode !== 'empty') on({ t: 'culture', tick, materials: mats, practices, words, patterns });
    if (mode === 'extinct') log.push({ id: 9e5, tick: 27100, kind: 'extinction', actors: [], cell: -1, weight: 1, text: 'The last individual is dead.' });
    on({ t: 'events', entries: log.slice(-200), more: log.length > 200, backfill: true }); frame();
    if (mode === 'lost') setTimeout(() => onState('lost'), 700);
    if (mode === 'error') { error = 'read-only: this server accepts changes only from its operator'; on(status()); error = undefined; }
    let last = tick;
    setInterval(() => { if (mode === 'lost') return; if (phase === 'running') { tick += Math.round((tps || 2000) / 10); frame(); if (tick - last >= 60) { last = tick; on({ t: 'stats', keys: STAT_DEFS.map((d) => d.key), rows: [row(tick)], reset: false }); if (rnd() < 0.2) on({ t: 'events', entries: [entry(tick)], more: true, backfill: false }); } } if (phase === 'catching-up') { done += 520; tick += 520; frame(); } views(); }, 100);
    setInterval(() => { if (mode !== 'lost') on(status()); }, 500);
  };
  return {
    on: (f) => { on = f; return () => {}; }, onState: (f) => { onState = f; f('connecting'); return () => {}; }, close() {},
    send(c: Command) {
      if (c.t === 'open') setTimeout(start, 60);
      else if (c.t === 'pause') phase = 'paused'; else if (c.t === 'run') phase = n ? 'running' : 'extinct'; else if (c.t === 'step') tick += c.ticks; else if (c.t === 'speed') tps = c.tps;
      else if (c.t === 'inspect') { watching = c.id; views(); } else if (c.t === 'inspectCommunity') { comm = c.id; views(); } else if (c.t === 'inspectCell') { cell = c.cell; views(); }
      else if (c.t === 'catchup') phase = c.accept ? 'catching-up' : 'running';
      else if (c.t === 'worlds') setTimeout(() => on({ t: 'worlds', list: [{ worldId, seed: cfg.seed, tick, population: n, savedAt: Date.now() - 12000, extinct: !n }, { worldId: 'w-77-b', seed: 77, tick: 91000, population: 0, savedAt: Date.now() - 864e5 * 2, extinct: true }, { worldId: 'w-3-c', seed: 3, tick: 12000, population: 341, savedAt: Date.now() - 36e5, extinct: false }] }), 150);
      else if (c.t === 'chronicle') { const i = log.findIndex((e) => e.id >= c.before); setTimeout(() => on({ t: 'events', entries: log.slice(Math.max(0, i - c.limit), i), more: i > c.limit, backfill: true }), 250); }
      else if (c.t === 'intervene') on({ t: 'events', entries: [{ id: eid++, tick, kind: 'intervention', actors: [], cell: -1, weight: 1, text: `Operator intervention: ${JSON.stringify(c.what satisfies Intervention)}.` }], more: true, backfill: false });
      else if (c.t === 'genesis' || c.t === 'load') { setTimeout(() => { worldId = `w-${rnd()}`; on(status()); }, 500); }
      if (!['open', 'worlds', 'inspect', 'inspectCommunity', 'inspectCell', 'chronicle'].includes(c.t)) on(status());
    },
  };
}
function flat(box: HTMLElement): View {
  const c = document.createElement('canvas'); c.width = c.height = S; c.style.cssText = 'position:absolute;left:50%;top:44%;width:900px;height:900px;transform:translate(-50%,-50%) perspective(900px) rotateX(48deg);image-rendering:auto;opacity:.9'; box.append(c);
  const g = c.getContext('2d')!, img = g.createImageData(S, S); let pick: Parameters<View['onPick']>[0] = () => {};
  c.onclick = () => pick({ cell: 40 * S + 30 });
  return { handle(m) { if (m.t === 'terrain') { m.height.forEach((v, i) => { const w = m.terrain[i] < 2; img.data.set(w ? [16, 24, 34, 255] : [40 + v * 70, 48 + v * 70, 46 + v * 68, 255], i * 4); }); g.putImageData(img, 0, 0); } if (m.t === 'frame') { g.putImageData(img, 0, 0); g.fillStyle = '#e6e9ef'; for (let i = 0; i < m.n; i++) g.fillRect(m.cells[i] % S, Math.floor(m.cells[i] / S), 0.7, 0.7); } }, setLens() {}, setOverlay() {}, select() {}, selectCommunity() {}, selectCell() {}, focus() {}, showEvents() {}, onPick(f) { pick = f; }, onHover() {}, resetCamera() {}, setInsets() {} };
}
const world = document.getElementById('world')!;
const view: View = q.get('view') === 'real' ? (await import('../src/render/WorldView.ts')).createWorldView(world) : flat(world);
(window as unknown as { app: App }).app = new App(document.getElementById('ui')!, world, link(), view);
