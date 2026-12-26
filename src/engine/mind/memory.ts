import type { Rng } from '../core/rng.ts';
import { clamp } from '../core/math.ts';
import type { Entity, Episode, MatBelief, PlaceMem } from '../types.ts';

/* Capacity limits are cognitive in the model and computational in fact; both are listed in docs/LIMITS.md. */
export const RECENT_MAX = 16, LONG_MAX = 40, STORY_MAX = 24, PLACE_MAX = 28, BELIEF_MAX = 48;

export function remember(e: Entity, tick: number, act: number, concept: number, other: number, cell: number, value: number, expected: number, by: number): void {
  e.recent.push({
    tick, act, concept, other, cell, value: clamp(value, -1, 1),
    surprise: Math.min(2, Math.abs(value - expected)), strength: 1, hops: 0, subject: e.id, by, distortions: 0,
  });
  if (e.recent.length > RECENT_MAX) e.recent.shift();
}

/** Moves striking recent traces into long-term store. Runs while resting; ordinary moments are lost. */
export function consolidate(e: Entity, rng: Rng): void {
  const keep = e.pheno.retention;
  for (const ep of e.recent) {
    const salience = Math.abs(ep.value) * 0.7 + ep.surprise * 0.6;
    if (!rng.chance(Math.min(0.95, salience * keep))) continue;
    // A similar trace is reinforced and blended rather than duplicated: many events become one gist.
    const same = e.long.find(l => l.act === ep.act && l.concept === ep.concept && l.other === ep.other && l.by === ep.by && l.hops === 0);
    if (same) {
      same.value += (ep.value - same.value) * 0.3; same.strength = Math.min(3, same.strength + 0.4);
      same.tick = ep.tick; same.cell = ep.cell; same.surprise = Math.max(same.surprise * 0.9, ep.surprise);
    } else insert(e.long, { ...ep, strength: 0.5 + salience }, LONG_MAX);
  }
  e.recent.length = 0;
}
export function insert(store: Episode[], ep: Episode, max: number): void {
  if (store.length < max) { store.push(ep); return; }
  let w = 0;
  for (let i = 1; i < store.length; i++) if (store[i].strength < store[w].strength) w = i;
  if (store[w].strength < ep.strength) store[w] = ep;
}

/** Daily forgetting. Rate is a heritable trait. */
export function fade(e: Entity): void {
  const k = 0.985 + 0.0145 * e.pheno.retention;
  for (const store of [e.long, e.stories]) {
    let w = 0;
    for (const ep of store) { ep.strength *= k; if (ep.strength > 0.06) store[w++] = ep; }
    store.length = w;
  }
  let w = 0;
  for (const p of e.places) { p.confidence *= k; if (p.confidence > 0.05) e.places[w++] = p; }
  e.places.length = w;
}

/** Recalling re-writes. Details can shift; the owner has no way of telling. */
export function recall(e: Entity, ep: Episode, rng: Rng, size: number): Episode {
  ep.strength = Math.min(3, ep.strength + 0.05);
  if (rng.chance((1 - e.pheno.fidelity) * 0.5)) distort(ep, e, rng, size);
  return ep;
}
export function distort(ep: Episode, by: Entity, rng: Rng, size: number): void {
  ep.distortions++;
  switch (rng.int(4)) {
    case 0: ep.value = clamp(ep.value * rng.range(0.6, 1.7) + rng.gauss() * 0.08, -1, 1); break;
    case 1: {
      const x = clamp((ep.cell % size) + rng.int(7) - 3, 0, size - 1), y = clamp(Math.floor(ep.cell / size) + rng.int(7) - 3, 0, size - 1);
      ep.cell = y * size + x; break;
    }
    case 2: { const k = [...by.rel.keys()]; if (k.length && ep.other >= 0) { const was = ep.other; ep.other = k[rng.int(k.length)]; if (ep.by === was && was !== ep.subject) ep.by = ep.other; } break; }
    default: { const k = [...by.rel.keys()]; if (k.length && ep.hops > 0) { const own = ep.by === ep.subject; ep.subject = k[rng.int(k.length)]; if (own) ep.by = ep.subject; } }
  }
}

export function notePlace(e: Entity, cell: number, concept: number, value: number, tick: number, source: number, confidence: number): void {
  let weakest = -1, wv = Infinity;
  for (let i = 0; i < e.places.length; i++) {
    const p = e.places[i];
    if (p.cell === cell && p.concept === concept) {
      if (source >= 0 && p.source < 0 && p.confidence > confidence) return; // own eyes beat hearsay
      p.value += (value - p.value) * 0.5; p.tick = tick; p.source = source; p.confidence = Math.max(p.confidence, confidence);
      return;
    }
    const s = p.confidence * (0.3 + Math.abs(p.value)); if (s < wv) { wv = s; weakest = i; }
  }
  const np: PlaceMem = { cell, concept, value, tick, source, confidence };
  if (e.places.length < PLACE_MAX) e.places.push(np);
  else if (wv < confidence * (0.3 + Math.abs(value))) e.places[weakest] = np;
}

export function belief(e: Entity, mat: number): MatBelief {
  let b = e.mats.get(mat);
  if (!b) {
    b = { mat, value: 0, eat: 0, eaten: 0, n: 0, swapped: 0 };
    if (e.mats.size >= BELIEF_MAX) {
      let worst = -1, wn = Infinity;
      for (const x of e.mats.values()) { const s = x.n + Math.abs(x.value) * 10; if (s < wn) { wn = s; worst = x.mat; } }
      e.mats.delete(worst);
    }
    e.mats.set(mat, b);
  }
  return b;
}
export function appraise(b: MatBelief, v: number): void {
  b.n++; b.value += (clamp(v, -1, 1) - b.value) * Math.max(0.08, 1 / (b.n + 1));
}
