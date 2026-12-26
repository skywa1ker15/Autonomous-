/** Turning measured facts into plain words. Descriptions name matter by its properties and individuals by number. */
import {
  ACT, ACT_NAMES, CK, conceptKind, conceptRef, DRIVE_NAMES, formText, GOAL, PROCESS_NAMES, PROP_NAMES,
  type Entity, type Episode, type ISim, type PracticeStep,
} from '../engine/types.ts';

const ADJECTIVE: Record<(typeof PROP_NAMES)[number], string> = {
  nutrition: 'nourishing', toxicity: 'toxic', hardness: 'hard', sharpness: 'sharp', toughness: 'tough', insulation: 'insulating',
  fuel: 'combustible', adhesion: 'sticky', density: 'heavy', decay: 'perishable', lustre: 'lustrous', fertility: 'fertile',
};
const NOUN = { flora: 'plant matter', prey: 'flesh', mineral: 'mineral', remains: 'remains', compound: 'compound' } as const;
/** A property is worth naming only when it is pronounced. */
const PRONOUNCED = 0.45;

/** concept → form → number of living users for whom it is the preferred form. */
export type Census = Map<number, Map<number, number>>;

export const article = (s: string): string => (/^[aeiou]/.test(s) ? 'an ' : 'a ') + s;

/** Preferred form per concept for one individual. */
export function preferred(e: Entity): Map<number, number> {
  const best = new Map<number, number>(), w = new Map<number, number>();
  for (let i = 0; i < e.lexN; i++) {
    const c = e.lexC[i], x = e.lexW[i];
    if (x > (w.get(c) ?? 0)) { w.set(c, x); best.set(c, e.lexF[i]); }
  }
  return best;
}

export class Describe {
  private sim: ISim;
  census: Census = new Map();
  constructor(sim: ISim) { this.sim = sim; }

  /** "hard, sharp mineral M9" */
  mat(id: number): string {
    const m = this.sim.world.materials[id];
    if (!m) return `material M${id}`;
    const top = PROP_NAMES.map((n, i) => ({ n, v: m.props[i] })).filter(p => p.v >= PRONOUNCED).sort((a, b) => b.v - a.v).slice(0, 2);
    return `${top.map(p => ADJECTIVE[p.n]).join(', ')}${top.length ? ' ' : ''}${NOUN[m.origin] ?? 'material'} M${id}`;
  }
  /** The living's most common form for a concept, if any at least two of them share. */
  word(c: number): { text: string; users: number } | null {
    const f = this.census.get(c);
    if (!f) return null;
    let best = -1, n = 1;
    for (const [k, v] of f) if (v > n || (v === n && best >= 0 && k < best)) { best = k; n = v; }
    return best < 0 ? null : { text: formText(best), users: n };
  }
  matNamed(id: number): string {
    const w = this.word((CK.MATERIAL << 20) | id);
    return w ? `${this.mat(id)}, called "${w.text}" by ${w.users}` : this.mat(id);
  }
  place(cell: number): string {
    const s = this.sim.world.size;
    return cell < 0 ? 'an unknown place' : `(${cell % s}, ${Math.floor(cell / s)})`;
  }
  concept(c: number): string {
    if (c < 0) return 'nothing in particular';
    const k = conceptKind(c), r = conceptRef(c);
    switch (k) {
      case CK.MATERIAL: return this.mat(r);
      case CK.ENTITY: return `#${r}`;
      case CK.DRIVE: return DRIVE_NAMES[r] ?? `feeling ${r}`;
      case CK.ACT: return ACT_NAMES[r] ?? `act ${r}`;
      case CK.GOOD: return 'good';
      case CK.BAD: return 'bad';
      // The engine files every source of drinking water under place 0; other refs would be cells.
      case CK.PLACE: return r === 0 ? 'fresh water' : `the place ${this.place(r)}`;
      default: return `concept ${c}`;
    }
  }
  step(s: PracticeStep): string { return s.act === ACT.MOVE && s.mat >= 0 ? `move toward ${this.mat(s.mat)}` : s.mat >= 0 ? `${ACT_NAMES[s.act]} ${this.mat(s.mat)}` : ACT_NAMES[s.act]; }
  recipe(a: number, b: number, process: number, out: number): string {
    return `${PROCESS_NAMES[process]} ${this.mat(a)} with ${this.mat(b)} → ${this.mat(out)}`;
  }

  /** What an act was, given its arguments; missing arguments are left out rather than guessed. */
  act(act: number, mat: number, other: number, cell: number): string {
    const m = mat >= 0 ? ` ${this.mat(mat)}` : '', who = other >= 0 ? ` #${other}` : '', at = cell >= 0 ? ` at ${this.place(cell)}` : '';
    switch (act) {
      case ACT.MOVE: return `move${cell >= 0 ? ` toward ${this.place(cell)}` : ''}${m && `, known for${m}`}${who && `, relative to${who}`}`;
      case ACT.GATHER: return `gather${m}${at}`;
      case ACT.INGEST: return `ingest${m}`;
      case ACT.TAKE: return `take${m} from what lies here`;
      case ACT.PUT: return `put down${m}`;
      case ACT.AFFIX: return `fix${m} in place`;
      case ACT.COMBINE: return `combine${m} with other matter`;
      case ACT.GIVE: return `give${m}${who && ` to${who}`}`;
      case ACT.SEIZE: return `seize${m}${who && ` from${who}`}`;
      case ACT.STRIKE: return `strike${who}`;
      case ACT.SIGNAL: return `signal${who && ` to${who}`}`;
      case ACT.INSCRIBE: return 'leave a mark';
      case ACT.MATE: return `mate${who && ` with${who}`}`;
      case ACT.SWAP: return `offer${m} in exchange${who && ` to${who}`}`;
      default: return ACT_NAMES[act] ?? `act ${act}`;
    }
  }
  /**
   * A memory trace holds an act, what it concerned and who else was involved, but not which of the two
   * did it, so the wording leaves that open.
   */
  episode(p: Episode): string {
    const m = conceptKind(p.concept) === CK.MATERIAL && p.concept >= 0 ? `, ${this.mat(conceptRef(p.concept))}` : '';
    const undergone = p.by !== p.subject;
    const who = p.other >= 0 ? `, ${undergone ? 'done by' : 'involving'} #${p.other}` : '', at = p.cell >= 0 ? ` at ${this.place(p.cell)}` : '';
    return `${ACT_NAMES[p.act] ?? 'something'}${m}${who}${at}${p.hops > 0 ? `, said to have happened to #${p.subject}` : ''}`;
  }
  goal(kind: number, ref: number): string {
    switch (kind) {
      case GOAL.DRIVE: return `relieve ${DRIVE_NAMES[ref] ?? `drive ${ref}`}`;
      case GOAL.OBTAIN: return `obtain ${this.mat(ref)}`;
      case GOAL.APPROACH: return `approach #${ref}`;
      case GOAL.AVOID: return `avoid #${ref}`;
      case GOAL.HARM: return `harm #${ref}`;
      case GOAL.REACH: return `reach ${this.place(ref)}`;
      case GOAL.EXPERIMENT: return 'try untried combinations';
      case GOAL.HEED: return `act on what #${ref} signalled`;
      case GOAL.REMAIN: return ref >= 0 ? `remain at ${this.place(ref)}` : 'remain here';
      default: return `goal ${kind}`;
    }
  }
}
