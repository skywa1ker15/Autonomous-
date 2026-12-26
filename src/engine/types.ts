import type { WorldConfig } from './config.ts';

/* ───────────────────────────── matter ───────────────────────────── */

/** Material property indices. Every material, natural or made, is ONLY this vector (0..1 each). */
export const P = {
  NUTRITION: 0, TOXICITY: 1, HARDNESS: 2, SHARPNESS: 3, TOUGHNESS: 4, INSULATION: 5,
  FUEL: 6, ADHESION: 7, DENSITY: 8, DECAY: 9, LUSTRE: 10, FERTILITY: 11,
} as const;
export const PROP_COUNT = 12;
export const PROP_NAMES = ['nutrition', 'toxicity', 'hardness', 'sharpness', 'toughness', 'insulation', 'fuel', 'adhesion', 'density', 'decay', 'lustre', 'fertility'] as const;

/** Physical processes that can be applied to a pair of materials. */
export const PROCESS = { STRIKE: 0, BIND: 1, HEAT: 2, SOAK: 3 } as const;
export const PROCESS_NAMES = ['strike', 'bind', 'heat', 'soak'] as const;

export type Origin = 'flora' | 'prey' | 'mineral' | 'remains' | 'compound';
export interface Material {
  id: number;
  origin: Origin;
  /** flora species index / mineral index for natural materials, else -1 */
  source: number;
  props: Float32Array;
  /** [materialA, materialB, process] for compounds */
  parents: [number, number, number] | null;
  /** 0 for natural matter, else 1 + max(parent depth) */
  depth: number;
  firstMadeBy: number; // entity id or -1
  firstMadeAt: number; // tick or -1
}
export interface Stack { mat: number; qty: number }

/** Loose matter lying in a cell. */
export interface Pile { cell: number; stacks: Stack[]; depositor: number; tick: number }
/** Matter fixed together in a cell. No "type": only what it is made of and what that does. */
export interface Structure {
  cell: number; stacks: Stack[]; maker: number; tick: number;
  mass: number; insulation: number; hardness: number; lustre: number;
}
/** A symbol left on a cell for anyone to read. */
export interface Mark { cell: number; form: number; author: number; tick: number; strength: number }

/* ───────────────────────────── world ───────────────────────────── */

export const TERRAIN = { DEEP: 0, SHALLOW: 1, LAND: 2, ROCK: 3 } as const;

export interface Climate {
  /** Long-run anomaly around meanTemp, °C. */
  tempAnomaly: number;
  /** 0 = bone dry, 1 = normal, >1 wet. */
  rain: number;
  /** -1..1 position in seasonal cycle (1 = high summer). */
  season: number;
  /** 0..1 */
  daylight: number;
  storm: { x: number; y: number; r: number; power: number; until: number } | null;
  /** Operator interventions (0 / 1 unless explicitly changed and recorded). */
  forcedTemp: number;
  forcedRain: number;
}

/** What the entity engine may ask of the world. Implemented by src/engine/world/World.ts */
export interface IWorld {
  readonly cfg: WorldConfig;
  readonly size: number;
  readonly terrain: Uint8Array;
  readonly height: Float32Array;      // 0..1, sea level in `seaLevel`
  readonly seaLevel: number;
  readonly moisture: Float32Array;    // 0..1, slowly varying
  readonly fertility: Float32Array;   // 0..1, depleted by harvest, restored by remains/decay/FERTILITY matter
  readonly temperature: Float32Array; // °C ambient, refreshed as climate moves
  /** flora[s][cell] standing biomass in units */
  readonly flora: Float32Array[];
  readonly prey: Float32Array;        // small-animal biomass
  readonly predators: Float32Array;   // large-carnivore density, 0..~1
  /** minerals[k][cell] remaining deposit, finite, never regenerates */
  readonly minerals: Float32Array[];
  /** ticks of burning left per cell */
  readonly fire: Float32Array;
  /** 0..1 cell-to-cell travel wear; paths emerge from repeated steps and fade */
  readonly wear: Float32Array;
  /** 1 where fresh water can be drunk from (in or beside) */
  readonly fresh: Uint8Array;
  readonly piles: Map<number, Pile>;
  readonly structures: Map<number, Structure>;
  readonly marks: Map<number, Mark>;
  readonly climate: Climate;
  readonly materials: Material[];
  readonly floraMat: Int32Array;      // species -> material id
  readonly mineralMat: Int32Array;    // kind -> material id
  readonly preyMat: number;
  readonly remainsMat: number;

  /** Advance the environment by one tick. Must amortise: only a slice of cells per tick. */
  step(tick: number): void;
  passable(cell: number): boolean;
  /** Multiplier ≥ ~0.6 on movement energy to enter this cell (slope, wear, structure hardness, shallow water). */
  moveCost(from: number, to: number): number;
  /** What a body in the cell actually feels: ambient + fire + structure insulation toward 20°C. */
  feltTemperature(cell: number): number;
  /** Extract up to `effort`-limited matter. Returns quantity actually removed from the world. toolHard/toolSharp are 0..1 props of the best held item. */
  gatherFlora(cell: number, species: number, effort: number, toolSharp: number): number;
  gatherPrey(cell: number, effort: number, toolSharp: number): number;
  gatherMineral(cell: number, kind: number, effort: number, toolHard: number): number;
  addPile(cell: number, mat: number, qty: number, who: number, tick: number): void;
  takePile(cell: number, mat: number, qty: number): number;
  affix(cell: number, mat: number, qty: number, who: number, tick: number): void;
  dismantle(cell: number, mat: number, qty: number, force: number): number;
  mark(cell: number, form: number, who: number, tick: number): void;
  /**
   * The chemistry of THIS world. Pure function of (seed, props of a and b, process); symmetric in a/b.
   * Returns material id (registering it if new) or -1 when nothing happens.
   */
  combine(a: number, b: number, process: number, who: number, tick: number, fireHere?: boolean): number;
  /** Returns whether the cell is burning afterwards. */
  ignite(cell: number, fuel: number): boolean;
  /** Total matter ledger for conservation tests: units created by growth, destroyed by decay/eating etc. */
  readonly ledger: { grown: number; decayed: number; burned: number };
  /** Codec-friendly plain object of ALL state incl. rng. */
  serialize(): unknown;
}
/** Hazards etc. are reported through the sink. */
export type EventSink = (e: SimEvent) => void;

/* ───────────────────────────── entities ───────────────────────────── */

export const DRIVE = { ENERGY: 0, WATER: 1, WARMTH: 2, FATIGUE: 3, HEALTH: 4, COMPANY: 5, NOVELTY: 6, STRESS: 7, LIBIDO: 8, KIN: 9, HOLDING: 10 } as const;
export const DRIVE_COUNT = 11;
export const DRIVE_NAMES = ['energy', 'water', 'warmth', 'rest', 'health', 'company', 'novelty', 'calm', 'mating', 'kin', 'holding'] as const;

/** Physical primitives. There is no "trade", "build", "farm", "govern" or "fight a war" here on purpose. */
export const ACT = {
  REST: 0, MOVE: 1, GATHER: 2, INGEST: 3, DRINK: 4, TAKE: 5, PUT: 6, AFFIX: 7, COMBINE: 8,
  GIVE: 9, SEIZE: 10, STRIKE: 11, SIGNAL: 12, INSCRIBE: 13, MATE: 14, SWAP: 15, IGNITE: 16,
} as const;
export const ACT_COUNT = 17;
export const ACT_NAMES = ['rest', 'move', 'gather', 'ingest', 'drink', 'take', 'put', 'affix', 'combine', 'give', 'seize', 'strike', 'signal', 'inscribe', 'mate', 'swap', 'ignite'] as const;

/** A concept an entity can hold, remember or signal about: kind<<20 | ref */
export const CK = { MATERIAL: 0, ENTITY: 1, DRIVE: 2, ACT: 3, GOOD: 4, BAD: 5, PLACE: 6 } as const;
export const CONCEPT_KIND_NAMES = ['material', 'individual', 'feeling', 'act', 'good', 'bad', 'place'] as const;
export const concept = (kind: number, ref: number): number => (kind << 20) | (ref & 0xfffff);
export const conceptKind = (c: number): number => c >>> 20;
export const conceptRef = (c: number): number => c & 0xfffff;

/** Signal forms are two of 32 syllables: 0..1023. */
export const SYLLABLES = ['ka', 'ti', 'mo', 'ru', 'se', 'na', 'lo', 'vi', 'shu', 'ba', 'ne', 'go', 'fi', 'za', 'he', 'wu', 'pa', 'li', 'do', 'ky', 'me', 'ra', 'to', 'ji', 'su', 'ga', 'be', 'no', 'xi', 'ya', 'ku', 'el'] as const;
export const FORM_COUNT = 1024;
export const formText = (f: number): string => SYLLABLES[(f >> 5) & 31] + SYLLABLES[f & 31];

export interface Episode {
  tick: number; act: number; concept: number; other: number; cell: number;
  /** Felt outcome −1..1. */
  value: number;
  /** |felt − expected| at encoding. What others do to one is not predicted, so there expected is 0. */
  surprise: number;
  strength: number;
  /** 0 = lived it, n = heard at n removes. */
  hops: number;
  /** Who it originally happened to, as currently believed. */
  subject: number;
  /** Who did it: the subject itself, or someone who did it to the subject. */
  by: number;
  /** Times this trace has been altered by recall or retelling. */
  distortions: number;
}
export interface PlaceMem { cell: number; concept: number; value: number; tick: number; source: number; confidence: number }
export interface Relation {
  /** −1..1 felt history with them */
  valence: number;
  familiarity: number;
  /** 0..1 how well what they signalled matched what was found */
  trust: number;
  /** units given minus units received */
  balance: number;
  met: number; last: number;
  /** times I acted on what they signalled */
  heeded: number;
  harmed: number;
  /** cell where last perceived, −1 when looked for there and not found */
  seen: number;
}
/** value = general worth learned from any use; eat = expected felt result of ingesting (valid once eaten > 0) */
export interface MatBelief { mat: number; value: number; eat: number; eaten: number; n: number; swapped: number }
export interface Recipe { a: number; b: number; process: number; out: number; value: number; uses: number; from: number; tick: number }
export interface PracticeStep { act: number; mat: number }
/** A learned sequence of primitives treated as one option. Has ancestry, so it can be traced as culture. */
export interface Practice { id: number; parent: number; steps: PracticeStep[]; value: number; uses: number; from: number; tick: number }

export const GOAL = { DRIVE: 0, OBTAIN: 1, APPROACH: 2, AVOID: 3, HARM: 4, REACH: 5, EXPERIMENT: 6, HEED: 7, REMAIN: 8 } as const;
export const GOAL_COUNT = 9;
export const GOAL_NAMES = ['relieve', 'obtain', 'approach', 'avoid', 'harm', 'reach', 'experiment', 'heed', 'remain'] as const;
export interface Goal { kind: number; ref: number; born: number; urgency: number; /** 0..1 where the objective has a measurable end, −1 where it has none */ progress: number; reward: number; from: number }
export interface GoalRecord { kind: number; ref: number; born: number; ended: number; outcome: 'met' | 'dropped' | 'displaced'; reward: number }

export interface OptionView { act: number; mat: number; other: number; cell: number; q: number; p: number }
/** One actual decision: the options that were weighed, their values and probabilities. */
export interface DecisionRecord { tick: number; chosen: number; options: OptionView[]; goal: number; goalRef: number; explored: boolean; reward: number }

export interface Phenotype {
  size: number; metabolism: number; speed: number; sight: number; lifespan: number; comfort: number;
  immunity: number; learnRate: number; temperature: number; discount: number; retention: number; fidelity: number;
  curiosity: number; plasticity: number; talk: number;
  /** visible body marking, 0..1 each: the only cue to relatedness others get */
  r: number; g: number; b: number;
}

export interface Entity {
  id: number;
  born: number;
  generation: number;
  parents: [number, number];
  children: number[];
  genome: Float32Array;
  pheno: Phenotype;
  /** learned change to the innate action heads */
  learned: Float32Array;
  cell: number; prevCell: number;
  /** all 0..1 where 1 is replete/healthy, except fatigue & stress where 1 is worst */
  energy: number; water: number; warmth: number; fatigue: number; health: number; stress: number; libido: number;
  curiosityLevel: number; companyLevel: number;
  strain: number; strainLoad: number; immuneTo: number[];
  gestating: { until: number; genome: Float32Array; other: number; energy: number } | null;
  inv: Stack[];
  goal: Goal | null;
  goalLog: GoalRecord[];
  goalValue: Float32Array;       // GOAL_COUNT
  /** immediate observations of the last look round */
  percept: { tick: number; concepts: number[]; others: number[] };
  recent: Episode[];             // short-term
  long: Episode[];               // consolidated
  stories: Episode[];            // heard / historical
  places: PlaceMem[];
  rel: Map<number, Relation>;
  mats: Map<number, MatBelief>;
  recipes: Recipe[];
  practices: Practice[];
  /** lexicon as parallel arrays, first lexN entries are live */
  lexC: Int32Array; lexF: Uint16Array; lexW: Float32Array; lexN: number;
  heard: { from: number; concept: number; form: number; cell: number; good: number; tick: number } | null;
  /** running practice: index into practices & step */
  enacting: { id: number; step: number; gain: number } | null;
  act: number; actMat: number; actOther: number; actCell: number; busyUntil: number;
  /** pending TD update */
  lastPhi: Float32Array; lastAct: number; lastQ: number; pendingReward: number;
  decisions: DecisionRecord[];
  /** mean condition of nearby others who look like oneself */
  kinLevel: number;
  /** cells still to walk toward actCell */
  walking: number;
  /** whose signal the current act follows, −1 none */
  heeding: number;
  /** last thing that damaged health, for truthful cause of death */
  harm: { cause: number; by: number };
  /** The latest COMPLETED act as onlookers could see it: what was done, with what, by which technique, and how it turned out (−1..1). */
  shown: number; shownAct: number; shownMat: number; shownRecipe: { a: number; b: number; process: number } | null; shownPractice: number;
  /** technique used in the act under way, shown once it is finished */
  using: { a: number; b: number; process: number } | null;
  /** matter this body is made of; comes only from its carrier and from food, and is what it leaves behind */
  mass: number;
  /** last few acts with the material involved, newest last */
  trace: PracticeStep[];
  /** bodily standing (weighted by what this individual cares about) at the last decision */
  lastStanding: number;
  /** lifetime tallies */
  tally: Float32Array;           // ACT_COUNT counts of actions performed
  skill: Float32Array;           // ACT_COUNT 0..1 proficiency from practice
}

/* ───────────────────────────── events ───────────────────────────── */

export const EV = {
  BIRTH: 0, DEATH: 1, GIVE: 2, SWAP: 3, SEIZE: 4, STRIKE: 5, KILL: 6, SIGNAL: 7, HEED: 8, MATE: 9,
  DISCOVERY: 10, RECIPE_LEARNED: 11, PRACTICE_NEW: 12, PRACTICE_COPIED: 13, AFFIX: 14, DISMANTLE: 15, MARK: 16, READ: 17,
  FIRE: 18, STORM: 19, DROUGHT: 20, OUTBREAK: 21, INFECTED: 22, STORY: 23, WORD_NEW: 24, TAKE_OTHERS: 25, SOW: 26,
  EXTINCTION: 27, INTERVENTION: 28, CAP_HIT: 29, PREDATION: 30, SWAP_REFUSED: 31, PUT: 32, CLIMATE: 33,
} as const;
export const EV_NAMES = Object.keys(EV) as (keyof typeof EV)[];
export const CAUSE = { STARVATION: 0, THIRST: 1, EXPOSURE: 2, DISEASE: 3, VIOLENCE: 4, AGE: 5, PREDATOR: 6, POISON: 7, FIRE: 8, STORM: 9, BIRTHING: 10 } as const;
export const CAUSE_NAMES = ['starvation', 'thirst', 'exposure', 'disease', 'violence', 'age', 'predator', 'poison', 'fire', 'storm', 'birthing'] as const;

/**
 * Raw facts, emitted as they happen. Interpretation is the observer's job, not the engine's.
 * a = actor entity (−1 none), b = other entity (−1 none), c = cell (−1 none).
 *
 * m/q/n meaning by kind:
 *  BIRTH a=child b=carrier m=otherParent n=generation · DEATH a, m=cause, q=age in ticks, b=killer if VIOLENCE
 *  GIVE/SEIZE m=material q=qty · SWAP a gives m,q to b for m2,q2 · SWAP_REFUSED same
 *  STRIKE q=damage · KILL a killed b · SIGNAL a, m=concept, n=form, q=listeners · HEED a acted on b's signal, m=concept, n=act
 *  DISCOVERY m=material (first ever in the world) · RECIPE_LEARNED a, b=from (−1 self), m=out material
 *  PRACTICE_NEW/COPIED a, b=from, n=practice id, m=parent practice id · AFFIX/DISMANTLE/PUT m,q (b=previous maker/depositor)
 *  MARK n=form · READ a, b=author, n=form, m=concept understood (−1) · TAKE_OTHERS a takes m,q deposited by b
 *  STORY a told b, m=concept, q=hops, n=subject · WORD_NEW a, n=form, m=concept · INFECTED a, b=from, n=strain · OUTBREAK n=strain
 *  FIRE/STORM q=power · DROUGHT/CLIMATE q=value · INTERVENTION text=description · PREDATION a, q=damage · SOW m,q · CAP_HIT
 */
export interface SimEvent {
  k: number; t: number; a: number; b: number; c: number;
  m?: number; q?: number; n?: number; m2?: number; q2?: number; text?: string;
}
export const ev = (k: number, t: number, a = -1, b = -1, c = -1, x?: Partial<SimEvent>): SimEvent => (x ? { k, t, a, b, c, ...x } : { k, t, a, b, c });

/* ───────────────────────────── simulation ───────────────────────────── */

/** Explicit operator interventions. Always recorded as EV.INTERVENTION and kept in `interventions`. */
export type Intervention =
  | { kind: 'temperature'; delta: number }
  | { kind: 'rain'; factor: number }
  | { kind: 'blight'; species: number; survive: number }
  | { kind: 'ignite'; cell: number };

export interface ISim {
  readonly cfg: WorldConfig;
  readonly world: IWorld;
  readonly tick: number;
  /** living entities, ascending id */
  readonly entities: Entity[];
  readonly byId: Map<number, Entity>;
  readonly nextId: number;
  readonly interventions: { tick: number; what: Intervention }[];
  /** total number of decisions evaluated since genesis */
  readonly decisionsMade: number;
  sink: EventSink | null;
  step(): void;
  intervene(i: Intervention): void;
  /** Codec-friendly plain object of all state. `Sim.restore(obj)` is the inverse. */
  serialize(): unknown;
  /** Order-stable 32-bit digest of the full dynamic state. */
  hash(): number;
}
