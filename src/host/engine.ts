import { Sim } from '../engine/Sim.ts';
import type { WorldConfig } from '../engine/config.ts';
import type { ISim, SimEvent } from '../engine/types.ts';
import { Observer } from '../observer/Observer.ts';
import type { CellInspectMsg, ChronicleEntry, CommunityInspectMsg, CultureMsg, EntityView, GraphMsg } from './protocol.ts';

/** What the host needs from the observer; it only ever reads the simulation. */
export interface IObserver {
  onEvent(e: SimEvent): void;
  afterStep(): void;
  serialize(): unknown;
  readonly statKeys: string[];
  statRows(sinceTick: number): number[][];
  graph(): GraphMsg;
  culture(): CultureMsg;
  newEntries(): ChronicleEntry[];
  chronicle(before: number, limit: number): { entries: ChronicleEntry[]; more: boolean };
  takePulses(): Int32Array;
  entityView(id: number): EntityView | null;
  communityView(id: number): CommunityInspectMsg['data'];
  cellView(cell: number): CellInspectMsg['data'];
  communityOf(id: number): number;
}
/** Injected so the host can be tested against something smaller than a whole world. */
export interface Engine {
  create(cfg: WorldConfig): ISim;
  restore(state: unknown): ISim;
  /** `state` undefined = start observing now */
  observe(sim: ISim, state?: unknown): IObserver;
}

export const engine: Engine = {
  create: (cfg) => new Sim(cfg),
  restore: (state) => Sim.restore(state),
  observe: (sim, state) => (state === undefined ? new Observer(sim) : Observer.restore(sim, state)),
};
