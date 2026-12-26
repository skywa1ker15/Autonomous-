import type { HostMsg } from '../host/protocol.ts';

/** What the interface needs from the world view. src/render/WorldView.ts satisfies it. */
export type Lens = 'natural' | 'temperature' | 'flora' | 'fertility' | 'moisture' | 'prey' | 'predators' | 'minerals' | 'wear' | 'community' | 'energy' | 'health' | 'age' | 'lineage';
export type Overlay = 'ties' | 'communities' | 'events' | 'names';
export interface PlacedEvent { cell: number; kind: string; tick: number; weight: number }
export interface Target { entity?: number; cell?: number; community?: number }
export interface View {
  handle(m: HostMsg): void;
  setLens(l: Lens): void;
  setOverlay(o: Overlay, on: boolean): void;
  select(id: number | null): void;
  selectCommunity(index: number | null): void;
  selectCell(cell: number | null): void;
  focus(t: Target, o?: { follow?: boolean }): void;
  showEvents(list: PlacedEvent[]): void;
  onPick(fn: (t: Target | null) => void): void;
  onHover(fn: (t: Target | null, x: number, y: number) => void): void;
  resetCamera(): void;
  setInsets(i: { left?: number; top?: number; right?: number; bottom?: number }): void;
}
