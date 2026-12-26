/** Turns engine state into messages. Every array is freshly allocated, so a worker may transfer it away. */
import { MATURITY_YEARS } from '../engine/mind/body.ts';
import { ticksPerYear } from '../engine/config.ts';
import type { ISim, IWorld } from '../engine/types.ts';
import type { IObserver } from './engine.ts';
import type { FrameMsg, HostMsg, LayersMsg, TerrainMsg } from './protocol.ts';

/** Quantity shown as 255 for layers without a natural 0..1 range. Larger amounts saturate; exact ones come from inspecting a cell. */
export const LAYER_FULL = { flora: 8, prey: 1, minerals: 60, fire: 20 };

const byte = (x: number): number => (x > 0 ? (x < 1 ? Math.round(x * 255) : 255) : 0);
function bytes(src: ArrayLike<number>, full = 1): Uint8Array {
  const out = new Uint8Array(src.length);
  for (let i = 0; i < out.length; i++) {
    const x = src[i] / full;
    // Anything present stays visible: a trace never rounds to nothing.
    if (x > 0) out[i] = Math.max(1, byte(x));
  }
  return out;
}
function total(layers: Float32Array[], n: number): Float32Array {
  const out = new Float32Array(n);
  for (const l of layers) for (let i = 0; i < n; i++) out[i] += l[i];
  return out;
}

export const terrainMsg = (w: IWorld): TerrainMsg => ({ t: 'terrain', size: w.size, seaLevel: w.seaLevel, height: w.height.slice(), terrain: w.terrain.slice(), fresh: w.fresh.slice() });

export function layersMsg(sim: ISim): LayersMsg {
  const w = sim.world, n = w.terrain.length;
  const temperature = new Int8Array(n);
  for (let i = 0; i < n; i++) temperature[i] = Math.round(Math.min(60, Math.max(-60, w.temperature[i])));
  return {
    t: 'layers', tick: sim.tick,
    flora: bytes(total(w.flora, n), LAYER_FULL.flora), prey: bytes(w.prey, LAYER_FULL.prey), predators: bytes(w.predators),
    fertility: bytes(w.fertility), moisture: bytes(w.moisture), temperature,
    minerals: bytes(total(w.minerals, n), LAYER_FULL.minerals), fire: bytes(w.fire, LAYER_FULL.fire), wear: bytes(w.wear),
    structures: Array.from(w.structures.values(), (s) => ({ cell: s.cell, mass: s.mass, insulation: s.insulation, hardness: s.hardness, lustre: s.lustre })),
    piles: Array.from(w.piles.values(), (p) => ({ cell: p.cell, qty: p.stacks.reduce((q, s) => q + s.qty, 0) })),
    marks: Array.from(w.marks.values(), (m) => ({ cell: m.cell, form: m.form, strength: m.strength })),
  };
}

export function frameMsg(sim: ISim, obs: IObserver): FrameMsg {
  const list = sim.entities, n = list.length, { climate } = sim.world, year = ticksPerYear(sim.cfg), storm = climate.storm;
  const ids = new Uint32Array(n), cells = new Uint16Array(n), prev = new Uint16Array(n), attrs = new Uint8Array(n * 8), comm = new Int16Array(n), target = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const e = list[i], p = e.pheno, age = (sim.tick - e.born) / year, o = i * 8;
    ids[i] = e.id; cells[i] = e.cell; prev[i] = e.prevCell;
    attrs[o] = byte(e.health); attrs[o + 1] = byte(e.energy); attrs[o + 2] = byte(age / p.lifespan); attrs[o + 3] = e.act;
    attrs[o + 4] = byte(p.r); attrs[o + 5] = byte(p.g); attrs[o + 6] = byte(p.b);
    attrs[o + 7] = (e.strain >= 0 ? 1 : 0) | (e.gestating ? 2 : 0) | (age < MATURITY_YEARS ? 4 : 0) | (e.enacting ? 8 : 0);
    comm[i] = obs.communityOf(e.id); target[i] = e.actOther;
  }
  return {
    t: 'frame', tick: sim.tick, n, season: Math.min(1, Math.max(0, 0.5 + climate.season / 2)), daylight: climate.daylight,
    storm: storm && storm.until > sim.tick ? [storm.x, storm.y, storm.r, storm.power] : null,
    ids, cells, prev, attrs, comm, target,
  };
}

/** Buffers that can be moved instead of copied. Only for messages built here and sent to a single viewer. */
export function transferables(m: HostMsg): Transferable[] {
  switch (m.t) {
    case 'frame': case 'layers': case 'terrain': case 'pulse': case 'export': {
      const out: Transferable[] = [];
      for (const v of Object.values(m)) if (ArrayBuffer.isView(v)) out.push(v.buffer as ArrayBuffer);
      return out;
    }
    default: return [];
  }
}
