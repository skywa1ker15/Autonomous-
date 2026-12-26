import type { WorldConfig } from '../config.ts';
import { EV, P, PROP_COUNT, TERRAIN, ev } from '../types.ts';
import type { Climate, EventSink, IWorld, Mark, Material, Origin, Pile, Stack, Structure } from '../types.ts';
import { clamp, clamp01, dsin } from '../core/math.ts';
import { Rng } from '../core/rng.ts';
import { NX, NY, fbm, generateTerrain, neighbourTable } from './terrain.ts';
import type { TerrainData } from './terrain.ts';
import { generateFauna, generateFlora, generateMineralProps, placeMinerals } from './species.ts';
import type { FaunaParams, FloraParams } from './species.ts';
import { makeLaws, OPEN_FIRE, react } from './chemistry.ts';
import type { ChemLaws } from './chemistry.ts';

/**
 * COMPUTATIONAL LIMIT, not chemistry: at most this many distinct materials are kept. Beyond it a
 * combination whose product is not already registered yields nothing (−1); EV.CAP_HIT is emitted once.
 */
export const MAX_MATERIALS = 4096;
/** Biomass a seedling or stray seed starts from; standing amounts below MIN_STAND die out locally. */
const SEEDLING = 0.03, MIN_STAND = 0.005, MIN_PREY = 0.002, MIN_PRED = 0.0005;
const { DEEP, SHALLOW, LAND, ROCK } = TERRAIN;
const MAX_FIRE = 60, TAU = 6.283185307179586;

/** Slow scalar state behind the climate. */
interface Air {
  slow: number; mid: number; weather: number; rainWalk: number; rainMean: number;
  band: number; drought: boolean; stormVX: number; stormVY: number;
}
interface Saved {
  v: 1; cfg: WorldConfig; now: number; rng: Uint32Array; sky: Uint32Array;
  land: TerrainData; flora: Float32Array[]; prey: Float32Array; predators: Float32Array; minerals: Float32Array[];
  moisture: Float32Array; fertility: Float32Array; temperature: Float32Array; fire: Float32Array; wear: Float32Array;
  burning: Int32Array; order: Int32Array;
  piles: Pile[]; structures: Structure[]; marks: Mark[];
  climate: Climate; air: Air; wetSeason: number; wetPhase: number;
  materials: Material[]; floraMat: Int32Array; mineralMat: Int32Array; preyMat: number; remainsMat: number;
  plants: FloraParams; fauna: FaunaParams; laws: ChemLaws;
  gone: Uint8Array; capHit: boolean; ledger: { grown: number; decayed: number; burned: number };
}

/** Deep copy of plain data and typed arrays, so snapshots and live state never share memory. */
function clone<T>(o: T): T {
  if (o === null || typeof o !== 'object') return o;
  if (ArrayBuffer.isView(o)) return (o as unknown as Uint8Array).slice() as unknown as T;
  if (Array.isArray(o)) return o.map(clone) as unknown as T;
  const r: Record<string, unknown> = {};
  for (const k of Object.keys(o)) r[k] = clone((o as Record<string, unknown>)[k]);
  return r as T;
}
const keyOf = (p: Float32Array): string => { let s = ''; for (let i = 0; i < PROP_COUNT; i++) s += String.fromCharCode(48 + Math.round(p[i] * 16)); return s; };

export class World implements IWorld {
  readonly cfg: WorldConfig;
  readonly size: number;
  readonly terrain: Uint8Array;
  readonly height: Float32Array;
  readonly seaLevel: number;
  readonly moisture: Float32Array;
  readonly fertility: Float32Array;
  readonly temperature: Float32Array;
  readonly flora: Float32Array[];
  readonly prey: Float32Array;
  readonly predators: Float32Array;
  readonly minerals: Float32Array[];
  readonly fire: Float32Array;
  readonly wear: Float32Array;
  readonly fresh: Uint8Array;
  readonly piles = new Map<number, Pile>();
  readonly structures = new Map<number, Structure>();
  readonly marks = new Map<number, Mark>();
  readonly climate: Climate;
  readonly materials: Material[];
  readonly floraMat: Int32Array;
  readonly mineralMat: Int32Array;
  readonly preyMat: number;
  readonly remainsMat: number;
  /** Biological parameters of this world's species, for observers. */
  readonly plants: FloraParams;
  readonly fauna: FaunaParams;
  /**
   * Units of flora, prey, piles and structures created by growth and destroyed by death, rot, grazing
   * or fire. Matter gathered, piled, affixed, taken or dismantled only changes place and is not counted.
   */
  readonly ledger: { grown: number; decayed: number; burned: number };

  private readonly sink: () => EventSink | null;
  private readonly land: TerrainData;
  private readonly laws: ChemLaws;
  private readonly nb: Int32Array;
  /** every cell once, shuffled, so that sweeping order leaves no directional imprint on spreading life */
  private readonly order: Int32Array;
  /** 1 where a body or animal can be */
  private readonly open: Uint8Array;
  private readonly rng: Rng;
  /** Weather has its own stream, so what lives below never alters the sky's history. */
  private readonly sky: Rng;
  private readonly air: Air;
  private readonly wetSeason: number;
  private readonly wetPhase: number;
  /** ecological rates are quoted per day of a 60-day year; this rescales them to cfg.daysPerYear */
  private readonly pace: number;
  private burning: number[];
  private readonly gone: Uint8Array;
  private capHit: boolean;
  private now: number;
  private readonly byProps = new Map<string, number>();
  /** cache only: combine() is pure, so losing it changes nothing */
  private readonly memo = new Map<number, number>();
  private readonly out = new Float32Array(PROP_COUNT);
  private readonly spread = new Float64Array(8);

  constructor(cfg: WorldConfig, sink: () => EventSink | null, saved?: Saved) {
    this.cfg = saved ? saved.cfg : { ...cfg };
    this.sink = sink;
    const size = this.size = this.cfg.size, n = size * size;
    this.nb = neighbourTable(size);
    this.pace = 60 / Math.max(1, this.cfg.daysPerYear);
    const t = this.land = saved ? saved.land : generateTerrain(this.cfg, this.nb);
    this.height = t.height; this.seaLevel = t.seaLevel; this.terrain = t.terrain; this.fresh = t.fresh;
    this.open = new Uint8Array(n);
    for (let c = 0; c < n; c++) this.open[c] = t.terrain[c] !== DEEP && t.relief[c] < 0.86 ? 1 : 0;
    for (let k = 0; k < 8; k++) { // downwind neighbours catch fire more readily
      const l = Math.sqrt(NX[k] * NX[k] + NY[k] * NY[k]);
      this.spread[k] = (1 + 0.7 * ((NX[k] * t.windX + NY[k] * t.windY) / l)) / l;
    }

    if (saved) {
      this.rng = new Rng(saved.rng); this.sky = new Rng(saved.sky); this.now = saved.now;
      this.flora = saved.flora; this.prey = saved.prey; this.predators = saved.predators; this.minerals = saved.minerals;
      this.moisture = saved.moisture; this.fertility = saved.fertility; this.temperature = saved.temperature;
      this.fire = saved.fire; this.wear = saved.wear; this.burning = Array.from(saved.burning); this.order = saved.order;
      for (const p of saved.piles) this.piles.set(p.cell, p);
      for (const s of saved.structures) this.structures.set(s.cell, s);
      for (const m of saved.marks) this.marks.set(m.cell, m);
      this.climate = saved.climate; this.air = saved.air; this.wetSeason = saved.wetSeason; this.wetPhase = saved.wetPhase;
      this.materials = saved.materials; this.floraMat = saved.floraMat; this.mineralMat = saved.mineralMat;
      this.preyMat = saved.preyMat; this.remainsMat = saved.remainsMat;
      this.plants = saved.plants; this.fauna = saved.fauna; this.laws = saved.laws;
      this.gone = saved.gone; this.capHit = saved.capHit; this.ledger = saved.ledger;
      for (const m of this.materials) { const k = keyOf(m.props); if (!this.byProps.has(k)) this.byProps.set(k, m.id); }
      return;
    }

    this.now = 0; this.capHit = false; this.burning = [];
    const f = (): Float32Array => new Float32Array(n);
    const lay = new Rng(this.cfg.seed, 0x1a40);
    this.laws = makeLaws(this.cfg.seed);
    this.plants = generateFlora(this.cfg, t); this.fauna = generateFauna(this.cfg);
    this.materials = [];
    const S = this.plants.props.length;
    this.floraMat = Int32Array.from(this.plants.props, (p, s) => this.register('flora', s, p));
    this.mineralMat = Int32Array.from(generateMineralProps(this.cfg, lay), (p, k) => this.register('mineral', k, p));
    this.preyMat = this.register('prey', -1, this.fauna.preyProps);
    this.remainsMat = this.register('remains', -1, this.fauna.remainsProps);
    this.minerals = placeMinerals(this.cfg, t, lay);
    this.order = new Int32Array(n);
    for (let c = 0; c < n; c++) { const j = lay.int(c + 1); this.order[c] = this.order[j]; this.order[j] = c; }
    this.wetSeason = lay.range(0, 0.6); this.wetPhase = lay.next();

    this.moisture = Float32Array.from(t.moistBase); this.fertility = Float32Array.from(t.fertBase); this.temperature = Float32Array.from(t.tempBase);
    this.fire = f(); this.wear = f(); this.prey = f(); this.predators = f();
    this.gone = new Uint8Array(S + 2);
    this.rng = new Rng(this.cfg.seed, 0xd1ce); this.sky = new Rng(this.cfg.seed, 0x5c1e5);
    this.climate = { tempAnomaly: 0, rain: 1, season: 0, daylight: 0.5, storm: null, forcedTemp: 0, forcedRain: 1 };
    this.air = { slow: 0, mid: 0, weather: 0, rainWalk: 0, rainMean: 1, band: 0, drought: false, stormVX: 0, stormVY: 0 };
    this.ledger = { grown: 0, decayed: 0, burned: 0 };

    // Each species starts in patches where it could live, then vegetation and animals settle for two
    // calm years before tick 0, so that the first inhabitants meet an ecosystem rather than a sprinkling.
    this.flora = [];
    for (let s = 0; s < S; s++) {
      const a = f(), patch = lay.u32() | 0, rare = lay.range(-0.25, 0.3), kMax = this.plants.maxBiomass[s]; this.flora.push(a);
      for (let c = 0; c < n; c++) {
        if (!this.grows(s, c)) continue;
        const fit = this.suit(s, c, t.tempBase[c] + 0.4 * t.tempSwing[c]);
        const q = fbm(patch, ((c % size) * 5) / size, (((c / size) | 0) * 5) / size, 3, 0.5) - rare;
        if (fit > 0.1 && q > 0) a[c] = kMax * fit * Math.min(0.6, q * 2);
      }
    }
    for (let c = 0; c < n; c++) if (this.open[c] && t.terrain[c] >= LAND) {
      const food = this.forage(c); this.prey[c] = 0.4 * food * this.fauna.preyDensity; this.predators[c] = 0.1 * this.prey[c];
    }
    const settle = Math.min(2 * this.cfg.daysPerYear, 240);
    for (let d = 0; d < settle; d++) {
      this.now = d * this.cfg.ticksPerDay; this.setSeason(this.now);
      this.climate.rain = Math.max(0, 1 + this.wetSeason * dsin(TAU * ((d % this.cfg.daysPerYear) / this.cfg.daysPerYear + this.wetPhase)));
      this.scatterSeeds();
      for (let i = 0; i < n; i++) this.cellDay(this.order[i], d);
    }
    this.now = 0; this.ledger.grown = this.ledger.decayed = this.ledger.burned = 0;
    this.census(true);
    const vol = Math.max(0, this.cfg.climateVolatility);
    this.air.slow = 1.3 * vol * this.sky.gauss(); this.air.mid = 0.9 * vol * this.sky.gauss();
    this.air.band = Math.round((this.air.slow + this.air.mid) / 1.5);
    this.setSeason(0); this.newDay(0);
  }

  static restore(o: unknown, sink: () => EventSink | null): World {
    const s = o as Saved;
    if (!s || s.v !== 1 || !s.cfg || !s.land) throw new Error('World.restore: not a world snapshot this version understands');
    const copy = clone(s);
    return new World(copy.cfg, sink, copy);
  }

  serialize(): unknown {
    const o: Saved = {
      v: 1, cfg: this.cfg, now: this.now, rng: this.rng.getState(), sky: this.sky.getState(), land: this.land,
      flora: this.flora, prey: this.prey, predators: this.predators, minerals: this.minerals,
      moisture: this.moisture, fertility: this.fertility, temperature: this.temperature, fire: this.fire, wear: this.wear,
      burning: Int32Array.from(this.burning), order: this.order,
      piles: [...this.piles.values()], structures: [...this.structures.values()], marks: [...this.marks.values()],
      climate: this.climate, air: this.air, wetSeason: this.wetSeason, wetPhase: this.wetPhase,
      materials: this.materials, floraMat: this.floraMat, mineralMat: this.mineralMat, preyMat: this.preyMat, remainsMat: this.remainsMat,
      plants: this.plants, fauna: this.fauna, laws: this.laws, gone: this.gone, capHit: this.capHit, ledger: this.ledger,
    };
    return clone(o);
  }

  /* ─────────────────────────── time ─────────────────────────── */

  step(tick: number): void {
    this.now = tick;
    const tpd = this.cfg.ticksPerDay, phase = tick % tpd, day = Math.floor(tick / tpd), n = this.order.length;
    this.setSeason(tick);
    if (phase === 0) this.newDay(day);
    if (this.climate.storm) this.moveStorm();
    if (this.burning.length) this.burn();
    // Every cell gets exactly one update per day, with dt = one day.
    const end = Math.floor(((phase + 1) * n) / tpd);
    for (let i = Math.floor((phase * n) / tpd); i < end; i++) this.cellDay(this.order[i], day);
    if (phase === tpd - 1) this.census(false);
  }

  private setSeason(tick: number): void {
    const tpd = this.cfg.ticksPerDay, year = tpd * this.cfg.daysPerYear, c = this.climate;
    c.season = dsin((TAU * (tick % year)) / year);
    c.daylight = clamp01(0.5 + 0.22 * c.season + 0.85 * dsin((TAU * (tick % tpd)) / tpd));
  }

  /** Mean-reverting random walks on several time scales; droughts, wet years and cold spells arise from them. */
  private newDay(day: number): void {
    const { cfg, air, climate, sky: rng } = this, dpy = cfg.daysPerYear, vol = Math.max(0, cfg.climateVolatility), hazard = Math.max(0, cfg.hazard);
    const walk = (x: number, days: number, sd: number): number => { const k = Math.min(1, 1 / days); return x - k * x + sd * Math.sqrt(k * (2 - k)) * rng.gauss(); };
    air.slow = walk(air.slow, 9 * dpy, 1.3 * vol);
    air.mid = walk(air.mid, 0.8 * dpy, 0.9 * vol);
    air.weather = walk(air.weather, 2.5, 1.8 * vol);
    air.rainWalk = walk(air.rainWalk, 0.6 * dpy, 0.3 * vol * (0.5 + 0.5 * hazard));
    climate.tempAnomaly = air.slow + air.mid;
    const year = Math.max(0, 1 + air.rainWalk) * climate.forcedRain;
    climate.rain = Math.max(0, year * (1 + this.wetSeason * dsin(TAU * ((day % dpy) / dpy + this.wetPhase))));

    // Drought is lasting shortfall against what the season normally brings.
    air.rainMean += (year - air.rainMean) * Math.min(1, 8 / dpy);
    if (!air.drought && air.rainMean < 0.55) { air.drought = true; this.emit(EV.DROUGHT, -1, air.rainMean); }
    else if (air.drought && air.rainMean > 0.8) air.drought = false;
    const anomaly = climate.tempAnomaly + climate.forcedTemp;
    if (Math.abs(anomaly - air.band * 1.5) > 1.1) { air.band = Math.round(anomaly / 1.5); this.emit(EV.CLIMATE, -1, anomaly); }

    if (!climate.storm && rng.chance(0.07 * hazard * this.pace * Math.min(1.5, 0.35 + 0.65 * climate.rain))) this.beginStorm();
    this.scatterSeeds();
  }

  private beginStorm(): void {
    const { sky: rng, size, land } = this, tpd = this.cfg.ticksPerDay, scale = size / 96;
    const power = 0.25 + 0.75 * rng.next() * rng.next() + 0.1 * rng.next(), r = rng.range(5, 13) * scale;
    const speed = rng.range(0.12, 0.6) * scale * (20 / tpd), jitter = 0.35;
    const x = rng.next() * size, y = rng.next() * size;
    this.air.stormVX = speed * (land.windX + jitter * rng.gauss()); this.air.stormVY = speed * (land.windY + jitter * rng.gauss());
    this.climate.storm = { x, y, r, power, until: this.now + Math.max(1, Math.round(rng.range(0.7, 3.5) * tpd)) };
    this.emit(EV.STORM, Math.floor(y) * size + Math.floor(x), power);
  }

  private moveStorm(): void {
    const s = this.climate.storm!, { sky: rng, size } = this;
    if (this.now >= s.until) { this.climate.storm = null; return; }
    s.x += this.air.stormVX; s.y += this.air.stormVY;
    if (s.x < -s.r || s.y < -s.r || s.x > size + s.r || s.y > size + s.r) { this.climate.storm = null; return; }
    if (!rng.chance((0.8 * s.power) / this.cfg.ticksPerDay)) return; // a strike that reaches the ground
    const x = Math.floor(s.x + (2 * rng.next() - 1) * s.r), y = Math.floor(s.y + (2 * rng.next() - 1) * s.r);
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const c = y * size + x, fuel = this.fuelAt(c), dry = this.dryness(c);
    if (rng.chance((dry * fuel) / (fuel + 1))) this.ignite(c, 0);
  }

  /** Storm strength felt at a cell, 0 when none. */
  private stormAt(c: number): number {
    const s = this.climate.storm; if (!s) return 0;
    const dx = (c % this.size) - s.x, dy = ((c / this.size) | 0) - s.y;
    return dx * dx + dy * dy < s.r * s.r ? s.power : 0;
  }

  private emit(k: number, c: number, q: number): void { this.sink()?.(ev(k, this.now, -1, -1, c, { q })); }

  /* ─────────────────────────── living things ─────────────────────────── */

  private grows(s: number, c: number): boolean {
    return this.plants.aquatic[s] ? this.terrain[c] === SHALLOW : this.terrain[c] >= LAND;
  }
  /** 0..1 fit of a cell's conditions to a species. */
  private suit(s: number, c: number, temp: number): number {
    const p = this.plants, dt = (temp - p.tempOpt[s]) / p.tempBreadth[s], dm = (this.moisture[c] - p.moistOpt[s]) / p.moistBreadth[s];
    const a = 1 - dt * dt, b = 1 - dm * dm;
    return a <= 0 || b <= 0 ? 0 : a * b * (0.15 + 0.85 * this.fertility[c]);
  }
  /** Biomass here that small animals can live on. */
  private forage(c: number): number {
    let f = 0; for (let s = 0; s < this.flora.length; s++) f += this.flora[s][c] * this.plants.palatable[s];
    return f;
  }

  /** One day of everything that happens in one cell. */
  private cellDay(c: number, day: number): void {
    const { land, climate, air, terrain, pace, rng } = this;
    const temp = this.temperature[c] = land.tempBase[c] + land.tempSwing[c] * climate.season + climate.tempAnomaly + climate.forcedTemp + air.weather;
    const storm = climate.storm ? this.stormAt(c) : 0;
    if (terrain[c] >= LAND) {
      // Ground water keeps a share of moisture whatever the sky does.
      const target = clamp01(land.moistBase[c] * (0.3 + 0.7 * Math.min(2, climate.rain)));
      this.moisture[c] = clamp01(this.moisture[c] + (target - this.moisture[c]) * Math.min(1, 0.1 * pace) + 0.15 * storm);
      if (this.wear[c] > 0) this.wear[c] = this.wear[c] < 0.004 ? 0 : this.wear[c] * (1 - Math.min(0.5, 0.014 * pace));
      this.fertility[c] += (land.fertBase[c] - this.fertility[c]) * Math.min(1, 0.0028 * pace);
    }
    if (terrain[c] !== DEEP) {
      this.floraDay(c, day, temp);
      if (terrain[c] >= LAND && this.open[c]) this.faunaDay(c, day);
    }
    if (this.piles.size) { const p = this.piles.get(c); if (p) this.pileDay(p, temp, rng); }
    if (this.structures.size) { const s = this.structures.get(c); if (s) this.structureDay(s, temp, storm); }
    if (this.marks.size) {
      const m = this.marks.get(c);
      if (m) { m.strength -= 0.5 / this.cfg.daysPerYear + 0.02 * storm; if (m.strength <= 0) this.marks.delete(c); }
    }
  }

  private floraDay(c: number, day: number, temp: number): void {
    const { flora, ledger, rng } = this, S = flora.length, abundance = this.cfg.abundance, water = this.terrain[c] === SHALLOW ? 1 : 0;
    const { maxBiomass, aquatic, crowding, growth, mortality, spread, tempOpt, tempBreadth, moistOpt, moistBreadth } = this.plants;
    let crowd = 0, grown = 0, decayed = 0;
    for (let s = 0; s < S; s++) { const b = flora[s][c]; if (b > 0) crowd += b / maxBiomass[s]; }
    let fert = this.fertility[c];
    const near = this.nb[c * 8 + ((day + c * 3) & 7)], moist = this.moisture[c], rich = 0.15 + 0.85 * fert, trodden = 1 - 0.6 * this.wear[c];
    for (let s = 0; s < S; s++) {
      if (aquatic[s] !== water) continue;
      const a = flora[s], b = a[c], k = maxBiomass[s];
      let src = 0;
      if (b === 0) { if (near >= 0) src = a[near]; if (src <= 0) continue; }
      const dt = (temp - tempOpt[s]) / tempBreadth[s], dm = (moist - moistOpt[s]) / moistBreadth[s], ft = 1 - dt * dt, fm = 1 - dm * dm;
      const fit = ft > 0 && fm > 0 ? ft * fm * rich : 0;
      if (b === 0) {
        const p = spread[s] * abundance * Math.min(1, (2 * src) / k) * fit * Math.max(0.05, 1 - crowd);
        if (p > 0 && rng.chance(p)) { a[c] = SEEDLING; grown += a[c]; }
        continue;
      }
      const own = b / k, room = 1 - own - crowding[s] * (crowd - own);
      const grow = room > 0 ? b * Math.min(1, growth[s] * abundance * room * fit * trodden) : 0;
      const stress = (dt < 0 ? -dt : dt) - 1.3;
      const loss = mortality[s] + (room < 0 ? -0.5 * growth[s] * room : 0) + (stress > 0 ? 0.04 * stress * this.pace : 0);
      const dead = b * Math.min(0.6, loss);
      const next = b + grow - dead;
      a[c] = next < MIN_STAND ? 0 : next;
      grown += grow; decayed += grow - (a[c] - b);
      fert += 0.0018 * dead - 0.0024 * grow;
    }
    ledger.grown += grown; ledger.decayed += decayed;
    this.fertility[c] = fert < 0 ? 0 : fert > 1 ? 1 : fert;
  }

  private faunaDay(c: number, day: number): void {
    const { prey, predators, fauna, ledger, flora, plants } = this, S = flora.length;
    const o = this.nb[c * 8 + ((day * 3 + c) & 7)], roam = o >= 0 && this.open[o] === 1 && this.terrain[o] >= LAND;
    let x = prey[c], z = predators[c];
    if (roam && (x > 0 || prey[o] > 0)) {
      const was = x + prey[o], move = 0.5 * fauna.preyRoam * (x - prey[o]);
      prey[c] = x - move; prey[o] = prey[o] + move; x = prey[c];
      ledger.decayed += was - (x + prey[o]);
    }
    if (roam && (z > 0 || predators[o] > 0)) {
      const move = 0.5 * fauna.predRoam * (z - predators[o]);
      predators[c] = z - move; predators[o] += move; z = predators[c];
    }
    if (x > 0) {
      const food = this.forage(c), cap = food * fauna.preyDensity + 1e-4;
      const kill = z > 0 ? Math.min(0.5 * x, (z * fauna.predAttack * x) / (x + fauna.predHalf)) : 0;
      const net = fauna.preyGrowth * this.cfg.abundance * (food / (food + 1)) * (1 - x / cap);
      const born = net > 0 ? x * Math.min(1, net) : 0, died = kill + x * Math.min(0.5, fauna.preyDeath + (net < 0 ? -net : 0));
      const eats = Math.min(0.3 * food, 0.05 * this.pace * x + 3 * born);
      if (eats > 0 && food > 0) {
        const share = eats / food;
        for (let s = 0; s < S; s++) {
          const a = flora[s], b = a[c]; if (b === 0) continue;
          a[c] = b - b * share * plants.palatable[s]; ledger.decayed += b - a[c];
        }
      }
      let next = x + born - died; if (next < MIN_PREY) next = 0;
      prey[c] = next; ledger.grown += born; ledger.decayed += born - (prey[c] - x);
      this.fertility[c] = clamp01(this.fertility[c] + 0.002 * (died + 0.5 * eats));
    }
    if (z > 0) {
      const d = fauna.predGrowth * (x / (x + fauna.predHalf)) * (1 - z) - fauna.predDeath;
      const next = z * (1 + clamp(d, -0.5, 1)); predators[c] = next < MIN_PRED ? 0 : Math.min(1, next);
    }
  }

  /** Wind, water and guts carry the odd seed far away: the only way across a barrier without hands. */
  private scatterSeeds(): void {
    const { rng, size, plants, flora } = this, n = size * size, tries = Math.max(1, Math.round((2 * n) / 9216));
    for (let s = 0; s < flora.length; s++) for (let i = 0; i < tries; i++) {
      const c = rng.int(n), have = flora[s][c]; if (have < 0.1 * plants.maxBiomass[s]) continue;
      const x = Math.round((c % size) + 0.7 * plants.reach[s] * rng.gauss()), y = Math.round(((c / size) | 0) + 0.7 * plants.reach[s] * rng.gauss());
      if (x < 0 || y < 0 || x >= size || y >= size) continue;
      const d = y * size + x;
      if (flora[s][d] > 0 || !this.grows(s, d) || !rng.chance(this.suit(s, d, this.temperature[d]))) continue;
      flora[s][d] = SEEDLING; this.ledger.grown += flora[s][d];
    }
  }

  /** Notices when a species has no living representative left (n = flora species, −1 prey, −2 predators). */
  private census(silent: boolean): void {
    const S = this.flora.length;
    for (let s = 0; s < S + 2; s++) {
      const a = s < S ? this.flora[s] : s === S ? this.prey : this.predators;
      let alive = false; for (let c = 0; c < a.length; c++) if (a[c] > 0) { alive = true; break; }
      if (alive) { this.gone[s] = 0; continue; }
      if (this.gone[s]) continue;
      this.gone[s] = 1; if (silent) continue;
      const what = s < S ? { m: this.floraMat[s], n: s, text: `flora ${s}` } : s === S ? { m: this.preyMat, n: -1, text: 'prey' } : { m: -1, n: -2, text: 'predators' };
      this.sink()?.(ev(EV.EXTINCTION, this.now, -1, -1, -1, what));
    }
  }

  /* ─────────────────────────── loose and fixed matter ─────────────────────────── */

  private pileDay(p: Pile, temp: number, rng: Rng): void {
    const { ledger, pace } = this, c = p.cell, warm = clamp((temp + 2) / 22, 0, 1.8), moist = this.moisture[c];
    const shelter = 1 - 0.55 * (this.structures.get(c)?.insulation ?? 0);
    let fert = 0;
    for (let i = p.stacks.length - 1; i >= 0; i--) {
      const st = p.stacks[i], m = this.materials[st.mat], pr = m.props;
      if (m.origin === 'flora' && this.grows(m.source, c)) {
        const s = m.source, a = this.flora[s], k = this.plants.maxBiomass[s];
        const chance = Math.min(0.5, 0.012 * pace * st.qty * this.suit(s, c, temp) * Math.max(0, 1 - a[c] / k));
        if (chance > 0 && rng.chance(chance)) {
          const was = a[c]; a[c] = was + Math.min(st.qty, 2 * SEEDLING);
          const q = a[c] - was; st.qty -= q;
          this.sink()?.(ev(EV.SOW, this.now, p.depositor, -1, c, { m: st.mat, q }));
        }
      }
      const rot = 0.1 * pr[P.DECAY] * warm * (0.35 + 0.65 * moist) * shelter;
      const leach = pr[P.FERTILITY] > 0.3 ? 0.015 * pr[P.FERTILITY] * moist : 0;
      const rate = Math.min(1, (rot + leach) * pace);
      if (rate > 0) {
        const lost = st.qty * (1 - rate) < 0.01 ? st.qty : st.qty * rate;
        st.qty -= lost; ledger.decayed += lost; fert += lost * (0.006 + 0.04 * pr[P.FERTILITY]);
      }
      if (st.qty <= 0) p.stacks.splice(i, 1);
    }
    if (fert > 0) this.fertility[c] = clamp01(this.fertility[c] + fert);
    if (!p.stacks.length) this.piles.delete(c);
  }

  private structureDay(s: Structure, temp: number, storm: number): void {
    const warm = clamp((temp + 2) / 22, 0, 1.8), moist = this.moisture[s.cell];
    for (let i = s.stacks.length - 1; i >= 0; i--) {
      const st = s.stacks[i], pr = this.materials[st.mat].props, tough = pr[P.TOUGHNESS], hard = pr[P.HARDNESS];
      const rate = (0.0035 * (1.1 - 0.55 * tough - 0.5 * hard) * (0.4 + 0.6 * moist) + 0.012 * pr[P.DECAY] * warm * moist) * this.pace
        + 0.05 * storm * (1 - 0.75 * Math.max(tough, hard));
      let lost = st.qty * clamp01(rate); if (st.qty - lost < 0.02) lost = st.qty;
      st.qty -= lost; this.ledger.decayed += lost;
      if (st.qty <= 0) s.stacks.splice(i, 1);
    }
    this.settle(s);
  }

  /** Recomputes what a structure does from what it is made of; removes it when nothing is left. */
  private settle(s: Structure): void {
    let mass = 0, ins = 0, hard = 0, lus = 0;
    for (const st of s.stacks) { const p = this.materials[st.mat].props; mass += st.qty; ins += st.qty * p[P.INSULATION]; hard += st.qty * p[P.HARDNESS]; lus += st.qty * p[P.LUSTRE]; }
    if (mass <= 0) { this.structures.delete(s.cell); return; }
    // Little matter shelters little: effects saturate with the amount present.
    s.mass = mass; s.insulation = ins / (ins + 2.5); s.hardness = (hard / mass) * (mass / (mass + 1.5)); s.lustre = (lus / mass) * (mass / (mass + 1.5));
  }

  addPile(cell: number, mat: number, qty: number, who: number, tick: number): void {
    if (!(qty > 0) || !this.materials[mat] || !this.inside(cell)) return;
    let p = this.piles.get(cell);
    if (!p) { p = { cell, stacks: [], depositor: who, tick }; this.piles.set(cell, p); }
    // A heap is taken to be whoever's who laid down most of it at once; a crumb does not change that.
    let had = 0; for (const s of p.stacks) had += s.qty;
    if (qty >= had) p.depositor = who;
    p.tick = tick;
    add(p.stacks, mat, qty);
  }
  takePile(cell: number, mat: number, qty: number): number {
    const p = this.piles.get(cell); if (!p || !(qty > 0)) return 0;
    const got = remove(p.stacks, mat, qty);
    if (!p.stacks.length) this.piles.delete(cell);
    return got;
  }
  affix(cell: number, mat: number, qty: number, who: number, tick: number): void {
    if (!(qty > 0) || !this.materials[mat] || !this.inside(cell)) return;
    let s = this.structures.get(cell);
    if (!s) { s = { cell, stacks: [], maker: who, tick, mass: 0, insulation: 0, hardness: 0, lustre: 0 }; this.structures.set(cell, s); }
    add(s.stacks, mat, qty); this.settle(s);
  }
  /** `force` ~1 is one bare-handed tick; tough, hard matter in a massive structure gives way slowly. */
  dismantle(cell: number, mat: number, qty: number, force: number): number {
    const s = this.structures.get(cell); if (!s || !(qty > 0) || !(force > 0) || !this.materials[mat]) return 0;
    const p = this.materials[mat].props, hold = 0.35 + 0.8 * p[P.TOUGHNESS] + 0.8 * s.hardness;
    const got = remove(s.stacks, mat, Math.min(qty, force / hold));
    this.settle(s);
    return got;
  }
  mark(cell: number, form: number, who: number, tick: number): void {
    if (this.inside(cell)) this.marks.set(cell, { cell, form, author: who, tick, strength: 1 });
  }
  /** A body has walked onto the cell. */
  tread(cell: number): void { if (this.inside(cell)) this.wear[cell] += 0.03 * (1 - this.wear[cell]); }

  private inside(c: number): boolean { return c >= 0 && c < this.terrain.length; }

  /* ─────────────────────────── extraction ─────────────────────────── */

  /** `effort` 1 = one bare-handed tick, worth at most about one unit from a dense stand. */
  gatherFlora(cell: number, species: number, effort: number, toolSharp: number): number {
    const a = this.flora[species]; if (!a || !(effort > 0) || !(a[cell] > 0)) return 0;
    const b = a[cell], tough = this.plants.props[species][P.TOUGHNESS], edge = clamp01(toolSharp);
    const got = take(a, cell, (effort * (1 + edge) * (b / (b + 0.8))) / (1 + 1.4 * tough * (1 - edge)));
    this.fertility[cell] = clamp01(this.fertility[cell] - 0.0024 * got);
    return got;
  }
  /** Animals evade: returns fall steeply as they thin out. */
  gatherPrey(cell: number, effort: number, toolSharp: number): number {
    if (!(effort > 0) || !(this.prey[cell] > 0)) return 0;
    const x = this.prey[cell];
    return take(this.prey, cell, (effort * (0.25 + 0.75 * clamp01(toolSharp)) * x) / (x + 0.6));
  }
  gatherMineral(cell: number, kind: number, effort: number, toolHard: number): number {
    const a = this.minerals[kind]; if (!a || !(effort > 0) || !(a[cell] > 0)) return 0;
    const b = a[cell], ease = clamp(0.9 + 1.2 * clamp01(toolHard) - 0.8 * this.materials[this.mineralMat[kind]].props[P.HARDNESS], 0.05, 2);
    return take(a, cell, (0.5 * effort * ease * b) / (b + 1));
  }
  /** Kills all but `survive` of a plant species everywhere (operator intervention). */
  blight(species: number, survive: number): void {
    const a = this.flora[species]; if (!a) return;
    const keep = clamp01(survive);
    for (let c = 0; c < a.length; c++) if (a[c] > 0) { const b = a[c]; a[c] = b * keep < MIN_STAND ? 0 : b * keep; this.ledger.decayed += b - a[c]; }
  }

  /* ─────────────────────────── fire ─────────────────────────── */

  private dryness(c: number): number { return this.terrain[c] < LAND ? 0 : clamp01(1.12 - 1.4 * this.moisture[c]); }
  private fuelAt(c: number): number {
    let f = 0;
    for (let s = 0; s < this.flora.length; s++) f += this.flora[s][c] * this.plants.props[s][P.FUEL];
    const p = this.piles.get(c), t = this.structures.get(c);
    if (p) for (const x of p.stacks) f += x.qty * this.materials[x.mat].props[P.FUEL];
    if (t) for (const x of t.stacks) f += x.qty * this.materials[x.mat].props[P.FUEL];
    return f;
  }
  /**
   * Sets a cell alight with `fuel` units of burning matter brought to it (0 = a bare spark, which only
   * takes where there is dry fuel already). Water never burns. Emits FIRE if a new fire took hold.
   */
  ignite(cell: number, fuel: number): boolean {
    if (!this.inside(cell) || this.terrain[cell] < LAND) return false;
    const dry = this.dryness(cell), here = this.fuelAt(cell);
    const burnFor = Math.max(0, fuel) * 6 * (0.5 + 0.5 * dry) + (dry * here > 0.15 ? 4 : 0);
    if (burnFor < 1) return this.fire[cell] > 0;
    const fresh = this.fire[cell] <= 0;
    this.fire[cell] = Math.min(MAX_FIRE, Math.max(0, this.fire[cell]) + burnFor);
    if (fresh) { this.burning.push(cell); this.emit(EV.FIRE, cell, this.fire[cell]); }
    return true;
  }

  /**
   * One tick of every burning cell. Heat feeds on what burns, so a fire in damp or bare ground dies
   * by itself while one in dry fuel sustains itself and reaches for its neighbours.
   */
  private burn(): void {
    const { fire, burning, ledger, rng, flora, plants, nb } = this, count = burning.length;
    let kept = 0;
    for (let i = 0; i < count; i++) {
      const c = burning[i], f = fire[c], heat = f / (f + 6), rate = 0.12 * heat * this.dryness(c);
      let fed = 0, ash = 0;
      if (rate > 0) {
        for (let s = 0; s < flora.length; s++) {
          const a = flora[s], b = a[c]; if (b === 0) continue;
          const fu = plants.props[s][P.FUEL], left = b * (1 - rate * Math.min(1, 0.35 + fu));
          a[c] = left < MIN_STAND ? 0 : left; ash += b - a[c]; fed += (b - a[c]) * fu;
        }
        const x = this.prey[c]; if (x > 0) { this.prey[c] = x * (1 - 0.3 * rate); ash += x - this.prey[c]; }
      }
      // Matter heaped or built on the spot is in the fire itself, so damp ground protects it less.
      const direct = 0.12 * heat * (0.3 + 0.7 * this.dryness(c));
      const p = this.piles.get(c), t = this.structures.get(c);
      if (p) { const g = this.scorch(p.stacks, direct); ash += g.lost; fed += g.heat; if (!p.stacks.length) this.piles.delete(c); }
      if (t) { const g = this.scorch(t.stacks, direct * 0.6); if (g.lost > 0) { ash += g.lost; fed += g.heat; this.settle(t); } }
      ledger.burned += ash;
      this.fertility[c] = clamp01(this.fertility[c] + 0.007 * ash);
      this.moisture[c] = Math.max(0, this.moisture[c] - 0.006 * heat);
      for (let k = 0; k < 8; k++) {
        const o = nb[c * 8 + k]; if (o < 0 || fire[o] > 0) continue;
        const dry = this.dryness(o); if (dry <= 0) continue;
        const fuel = this.fuelAt(o), ch = 0.16 * heat * dry * dry * (fuel / (fuel + 1.2)) * this.spread[k];
        if (ch > 0.0005 && rng.chance(ch)) { fire[o] = 4; burning.push(o); }
      }
      const next = Math.min(MAX_FIRE, f - 1 + 14 * fed);
      if (next > 0.05) { fire[c] = next; burning[kept++] = c; } else fire[c] = 0;
    }
    for (let i = count; i < burning.length; i++) burning[kept++] = burning[i];
    burning.length = kept;
  }
  private readonly tally = { lost: 0, heat: 0 };
  private scorch(stacks: Stack[], rate: number): { lost: number; heat: number } {
    const g = this.tally; g.lost = g.heat = 0;
    for (let i = stacks.length - 1; i >= 0; i--) {
      const st = stacks[i], fu = this.materials[st.mat].props[P.FUEL]; if (fu <= 0) continue;
      let q = st.qty * Math.min(1, rate * fu); if (st.qty - q < 0.01) q = st.qty;
      st.qty -= q; g.lost += q; g.heat += q * fu;
      if (st.qty <= 0) stacks.splice(i, 1);
    }
    return g;
  }

  /* ─────────────────────────── bodies in the world ─────────────────────────── */

  passable(cell: number): boolean { return this.inside(cell) && this.open[cell] === 1; }

  moveCost(from: number, to: number): number {
    if (!this.passable(to)) return 50;
    const t = this.terrain[to], dh = this.height[to] - (this.inside(from) ? this.height[from] : this.height[to]);
    let k = 1 + 9 * Math.max(0, dh) + 3 * Math.max(0, -dh - 0.03) - 0.35 * this.wear[to];
    if (t === ROCK) k += 0.5;
    const s = this.structures.get(to);
    if (t === SHALLOW) k += s ? 1.9 * (3 / (3 + s.mass)) : 1.9; // fill it and one walks on top
    else if (s) k += s.hardness * (s.mass > 4 ? Math.min(3, 0.12 * (s.mass - 4)) : -0.15); // hard footing, or, heaped high, an obstacle
    return Math.max(0.6, k);
  }

  feltTemperature(cell: number): number {
    const c = this.climate, s = this.structures.get(cell), ins = s ? s.insulation : 0;
    let t = this.temperature[cell] + 5 * (c.daylight - 0.5) * (1 - 0.6 * this.moisture[cell]) - (c.storm ? 4 * this.stormAt(cell) : 0);
    t += (20 - t) * 0.85 * ins;
    if (this.burning.length) {
      const own = this.fire[cell]; let warm = own > 0 ? (24 * own) / (own + 5) : 0;
      for (let k = 0; k < 8; k++) { const o = this.nb[cell * 8 + k]; if (o >= 0 && this.fire[o] > 0) warm += (6 * this.fire[o]) / (this.fire[o] + 5); }
      t += warm * (1 + 0.4 * ins);
    }
    return t;
  }

  /** Dry land that is not extreme: gentle altitude and an annual mean a body could endure. Ascending. */
  habitableCells(): Int32Array {
    const out: number[] = [], t = this.land;
    for (let c = 0; c < this.terrain.length; c++) {
      if (this.terrain[c] === LAND && this.open[c] && t.tempBase[c] > 0 && t.tempBase[c] < 32) out.push(c);
    }
    return Int32Array.from(out);
  }

  /* ─────────────────────────── materials ─────────────────────────── */

  private register(origin: Origin, source: number, props: Float32Array): number {
    const id = this.materials.length;
    this.materials.push({ id, origin, source, props: Float32Array.from(props), parents: null, depth: 0, firstMadeBy: -1, firstMadeAt: -1 });
    const k = keyOf(props); if (!this.byProps.has(k)) this.byProps.set(k, id);
    return id;
  }

  combine(a: number, b: number, process: number, who: number, tick: number, fireHere = false): number {
    const A = this.materials[a], B = this.materials[b];
    if (!A || !B || !(process >= 0 && process < 4)) return -1;
    const lo = Math.min(a, b), hi = Math.max(a, b), heat = fireHere && process === 2 ? 1 : 0, key = ((lo * MAX_MATERIALS + hi) * 4 + process) * 2 + heat;
    let id = this.memo.get(key);
    if (id === undefined) {
      id = react(this.laws, A.props, B.props, process, this.out, heat ? OPEN_FIRE : 0) ? this.resolve(lo, hi, process) : -1;
      if (this.memo.size >= 1 << 18) this.memo.clear();
      this.memo.set(key, id);
    }
    if (id >= 0 && who >= 0) {
      const m = this.materials[id];
      if (m.origin === 'compound' && m.firstMadeBy < 0) {
        m.firstMadeBy = who; m.firstMadeAt = tick;
        this.sink()?.(ev(EV.DISCOVERY, tick, who, -1, -1, { m: id }));
      }
    }
    return id;
  }
  /** Material with the properties now in `out`: an existing one if identical, else newly registered. */
  private resolve(lo: number, hi: number, process: number): number {
    const known = this.byProps.get(keyOf(this.out)); if (known !== undefined) return known;
    if (this.materials.length >= MAX_MATERIALS) {
      if (!this.capHit) { this.capHit = true; this.sink()?.(ev(EV.CAP_HIT, this.now, -1, -1, -1, { q: MAX_MATERIALS, text: 'material registry' })); }
      return -1;
    }
    const id = this.register('compound', -1, this.out), m = this.materials[id];
    m.parents = [lo, hi, process]; m.depth = 1 + Math.max(this.materials[lo].depth, this.materials[hi].depth);
    return id;
  }
}

function add(stacks: Stack[], mat: number, qty: number): void {
  for (const s of stacks) if (s.mat === mat) { s.qty += qty; return; }
  stacks.push({ mat, qty });
}
function remove(stacks: Stack[], mat: number, qty: number): number {
  for (let i = 0; i < stacks.length; i++) if (stacks[i].mat === mat) {
    const have = stacks[i].qty, got = have - qty < 1e-9 ? have : qty;
    if (got === have) stacks.splice(i, 1); else stacks[i].qty = have - got;
    return got;
  }
  return 0;
}
/** Removes up to q from a cell and returns exactly what left the array, rounding included. */
function take(a: Float32Array, c: number, q: number): number {
  const b = a[c]; a[c] = b - Math.min(b, q);
  return b - a[c];
}
