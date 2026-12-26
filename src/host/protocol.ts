/**
 * The only channel between a running world and anyone watching it. The same messages travel over
 * postMessage (browser worker) and WebSocket (always-on server), so the interface cannot tell — and
 * does not need to know — where the world lives, except through StatusMsg.mode, which is honest about it.
 */
import type { WorldConfig } from '../engine/config.ts';
import type { ACT_NAMES, Intervention } from '../engine/types.ts';

/* ── observer → world ── */
export type Command =
  /** Resume the stored world if there is one, else create from config. Always the first message. */
  | { t: 'open'; fallback: Partial<WorldConfig> }
  /** Abandon the current world (archived in storage under its own id) and begin another. */
  | { t: 'genesis'; config: Partial<WorldConfig> }
  | { t: 'run' } | { t: 'pause' }
  | { t: 'step'; ticks: number }
  /** Target ticks per second; 0 = as fast as the machine allows. */
  | { t: 'speed'; tps: number }
  /** Continuously receive this entity's full state (null to stop). */
  | { t: 'inspect'; id: number | null }
  | { t: 'inspectCommunity'; id: number | null }
  | { t: 'inspectCell'; cell: number | null }
  /** Ask for the kinship/lineage or relation graph refresh now. */
  | { t: 'catchup'; accept: boolean }
  | { t: 'intervene'; what: Intervention }
  | { t: 'save' }
  | { t: 'export' }
  | { t: 'import'; data: Uint8Array }
  | { t: 'worlds' }
  | { t: 'load'; worldId: string }
  | { t: 'chronicle'; before: number; limit: number };

/* ── world → observer ── */
export interface StatusMsg {
  t: 'status';
  mode: 'browser' | 'server';
  phase: 'loading' | 'running' | 'paused' | 'dormant' | 'catching-up' | 'extinct';
  worldId: string; config: WorldConfig;
  tick: number;
  targetTps: number; actualTps: number;
  /** ms since epoch of last durable save, 0 = never; durable=false when storage is unavailable */
  savedAt: number; durable: boolean;
  /** set when a stored world was reopened after being stopped */
  dormantMs: number;
  catchup: { done: number; total: number } | null;
  error?: string;
}
/** Per-frame positions. Arrays are parallel, length n. */
export interface FrameMsg {
  t: 'frame'; tick: number; n: number;
  /** 0..1 */ season: number; daylight: number; storm: [x: number, y: number, r: number, power: number] | null;
  ids: Uint32Array;
  cells: Uint16Array; prev: Uint16Array;
  /** 8 bytes each: health, energy, age/lifespan, action, r, g, b, flags (bit0 infected, bit1 gestating, bit2 juvenile, bit3 enacting a practice) — all 0..255 */
  attrs: Uint8Array;
  /** community index into the latest GraphMsg.communities, −1 = none */
  comm: Int16Array;
  /** −1 or id of the entity being acted on */
  target: Int32Array;
}
export interface TerrainMsg { t: 'terrain'; size: number; seaLevel: number; height: Float32Array; terrain: Uint8Array; fresh: Uint8Array }
/** Slow layers, cell-indexed, 0..255 quantised unless stated. */
export interface LayersMsg {
  t: 'layers'; tick: number;
  flora: Uint8Array; prey: Uint8Array; predators: Uint8Array; fertility: Uint8Array; moisture: Uint8Array;
  /** °C, clamped −60..60 */ temperature: Int8Array;
  minerals: Uint8Array; fire: Uint8Array; wear: Uint8Array;
  structures: { cell: number; mass: number; insulation: number; hardness: number; lustre: number }[];
  piles: { cell: number; qty: number }[];
  marks: { cell: number; form: number; strength: number }[];
}
export interface CommunityView {
  id: number;              // stable across samples while membership overlaps
  size: number;
  founded: number;         // tick first seen by the observer
  centroid: [number, number];
  radius: number;
  /** measured, not assigned */
  cohesion: number;        // mean valence within
  hostilityOut: number;    // mean valence toward non-members
  kinship: number;         // mean relatedness by descent within, 0..1
  dialect: number;         // mean lexical agreement within, 0..1
  sharedPractices: number; // practices held by > half of adults
  influence: { id: number; share: number }[]; // whose signals others acted on; top 3
  concentration: number;   // Gini of influence
  holdings: number;        // Gini of possessions
  exchange: { gifts: number; swaps: number; seizures: number };
}
export interface GraphMsg {
  t: 'graph'; tick: number;
  communities: CommunityView[];
  /** strongest ties: a,b ids; valence −100..100; familiarity 0..100 */
  edges: Int32Array; // stride 4
}
/** One observed fact worth keeping. weight is statistical rarity, not importance. */
export interface ChronicleEntry {
  id: number; tick: number; kind: string; text: string;
  actors: number[]; cell: number; weight: number;
}
export interface EventsMsg { t: 'events'; entries: ChronicleEntry[]; more: boolean; backfill: boolean }
/** Transient physical happenings for the renderer. stride 4: kind(EV), cell, otherCell(−1), magnitude×100 */
export interface PulseMsg { t: 'pulse'; tick: number; data: Int32Array }

export interface StatsMsg {
  t: 'stats';
  keys: string[];
  /** full history on (re)connect, otherwise only new rows. Row = [tick, ...values by key] */
  rows: number[][];
  reset: boolean;
}
export interface MaterialView {
  id: number; origin: string; props: number[]; depth: number; parents: [number, number, number] | null;
  firstMadeBy: number; firstMadeAt: number;
  /** how much exists in hands / piles / structures right now */ inHands: number; inPiles: number; inStructures: number;
  /** how many living entities know how to make it */ knownBy: number;
  /** most widespread form(s) used for it, with number of users */ words: { text: string; users: number }[];
}
export interface PracticeView { id: number; parent: number; steps: string[]; holders: number; uses: number; born: number; inventor: number; meanValue: number }
export interface WordView { concept: string; forms: { text: string; users: number }[] }
/** What the observer has measured about structures nobody designed. evidence is always the numbers behind the label. */
export interface PatternView { key: string; title: string; present: boolean; strength: number; evidence: string; since: number }
export interface CultureMsg {
  t: 'culture'; tick: number;
  materials: MaterialView[]; practices: PracticeView[]; words: WordView[]; patterns: PatternView[];
}

export interface NamedValue { name: string; value: number }
export interface EntityView {
  id: number; alive: boolean; bornTick: number; diedTick: number; cause: string | null;
  ageYears: number; lifespanYears: number; generation: number;
  parents: [number, number]; children: number[];
  cell: number; community: number;
  bodily: NamedValue[];      // energy, water, warmth, …
  traits: NamedValue[];      // phenotype
  cares: NamedValue[];       // inherited reward weights by drive
  doing: { act: (typeof ACT_NAMES)[number]; text: string };
  goal: { text: string; sinceTick: number; urgency: number; progress: number; from: number } | null;
  goalLog: { text: string; outcome: string; from: number; to: number; reward: number }[];
  decisions: { tick: number; explored: boolean; reward: number; goal: string; options: { text: string; q: number; p: number; chosen: boolean }[] }[];
  memories: { layer: 'recent' | 'long' | 'story'; tick: number; text: string; value: number; strength: number; hops: number; distortions: number }[];
  places: { cell: number; text: string; value: number; confidence: number; heardFrom: number }[];
  relations: { id: number; alive: boolean; valence: number; familiarity: number; trust: number; balance: number; heeded: number; harmed: number; kin: number }[];
  inventory: { mat: number; label: string; qty: number }[];
  recipes: { text: string; value: number; uses: number; from: number }[];
  practices: { id: number; steps: string[]; value: number; uses: number; from: number }[];
  lexicon: { concept: string; form: string; weight: number }[];
  /** behaviour mix: share of acts, early life vs now */
  acts: { name: string; share: number; skill: number }[];
  /** magnitude of learned change to innate dispositions, per act */
  drift: NamedValue[];
}
export interface InspectMsg { t: 'inspect'; data: EntityView | null }
export interface CommunityInspectMsg { t: 'community'; data: (CommunityView & { members: number[]; words: WordView[]; practices: PracticeView[]; history: { tick: number; size: number }[] }) | null }
export interface CellInspectMsg {
  t: 'cell'; data: {
    cell: number; terrain: string; temperature: number; felt: number; fertility: number; moisture: number;
    flora: { mat: number; label: string; qty: number }[]; prey: number; predators: number; minerals: { mat: number; label: string; qty: number }[];
    pile: { mat: number; label: string; qty: number }[]; structure: { mat: number; label: string; qty: number }[]; maker: number;
    mark: { text: string; author: number } | null; occupants: number[];
  } | null;
}
export interface WorldsMsg { t: 'worlds'; list: { worldId: string; seed: number; tick: number; population: number; savedAt: number; extinct: boolean }[] }
export interface ExportMsg { t: 'export'; data: Uint8Array; filename: string }

export type HostMsg =
  | StatusMsg | FrameMsg | TerrainMsg | LayersMsg | GraphMsg | EventsMsg | PulseMsg | StatsMsg | CultureMsg
  | InspectMsg | CommunityInspectMsg | CellInspectMsg | WorldsMsg | ExportMsg;

/** Implemented by src/host/client.ts for both worker and server. */
export interface Link {
  send(c: Command): void;
  on(fn: (m: HostMsg) => void): () => void;
  /** 'connecting' | 'open' | 'lost' */
  onState(fn: (s: 'connecting' | 'open' | 'lost') => void): () => void;
  close(): void;
}
