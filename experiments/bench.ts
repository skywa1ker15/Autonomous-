/** Cost of one tick at different numbers of inhabitants, with and without the observer. Populations are founders, measured over 200 ticks. */
import { makeConfig } from '../src/engine/config.ts';
import { Sim } from '../src/engine/Sim.ts';
import { Observer } from '../src/observer/Observer.ts';
for (const [founders, size] of [[100, 96], [500, 128], [1000, 160], [2000, 192], [4000, 256]]) {
  const time = (watch: boolean): [number, number] => {
    const sim = new Sim(makeConfig({ seed: 6, founders, size, founderSites: Math.ceil(founders / 60) })), ob = watch ? new Observer(sim) : null;
    if (ob) sim.sink = e => ob.onEvent(e);
    for (let i = 0; i < 60; i++) { sim.step(); ob?.afterStep(); }
    const t = performance.now(); let n = 0; for (let i = 0; i < 200; i++) { sim.step(); ob?.afterStep(); n += sim.entities.length; }
    return [(performance.now() - t) / 200, n / 200];
  };
  const [a, n] = time(false), [b] = time(true);
  console.log(`founders ${founders}, ${size}×${size}, mean alive ${n.toFixed(0)}: ${a.toFixed(2)} ms/tick (${(1000 / a).toFixed(0)} ticks/s), with observer ${b.toFixed(2)} ms/tick`);
}
