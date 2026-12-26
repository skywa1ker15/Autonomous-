/**
 * Headless experiments. Runs whole worlds with the observer attached and reports what happened, whatever it was.
 *
 *   node experiments/run.ts --name seeds   --seeds 1-8 --years 40
 *   node experiments/run.ts --name history --seeds 2 --histories 1-6 --years 40     same beginning, different chance
 *   node experiments/run.ts --name cooling --seeds 1-4 --years 30 --at 15 --temperature -6   with paired controls
 *
 * Results go to experiments/results/<name>.json and .md. Nothing is filtered: every run started is reported.
 */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { mkdirSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { makeConfig, ticksPerYear, type WorldConfig } from '../src/engine/config.ts';
import { Sim } from '../src/engine/Sim.ts';
import { ACT_NAMES, ACT_COUNT, CAUSE_NAMES, EV } from '../src/engine/types.ts';
import { Observer } from '../src/observer/Observer.ts';

interface Job { label: string; config: Partial<WorldConfig>; years: number; minutes: number; at: number; temperature: number }
interface Result {
  label: string; years: number; stopped: 'finished' | 'extinct' | 'time limit'; population: number; peak: number; trajectory: number[]; generation: number;
  births: number; deaths: number; materials: number; depth: number; structures: number; communities: number; largest: number; agreement: number; lexicon: number;
  ticksPerSecond: number; patterns: { key: string; title: string; evidence: string }[]; causes: Record<string, number>; mix: Record<string, number>; mixBefore: Record<string, number> | null;
  firsts: string[]; hash: number;
}

function live(job: Job): Result {
  const cfg = makeConfig(job.config), sim = new Sim(cfg), ob = new Observer(sim), year = ticksPerYear(cfg);
  const causes: Record<string, number> = {};
  sim.sink = e => { if (e.k === EV.DEATH) { const c = CAUSE_NAMES[e.m!]; causes[c] = (causes[c] ?? 0) + 1; } ob.onEvent(e); };
  const end = job.years * year, t0 = performance.now(), limit = job.minutes * 60000;
  const trajectory: number[] = [sim.entities.length]; let peak = sim.entities.length, stopped: Result['stopped'] = 'finished';
  const tally = new Float64Array(ACT_COUNT); let base = new Map<number, Float32Array>(), before: Record<string, number> | null = null;
  const collect = (): Record<string, number> => {
    tally.fill(0);
    for (const e of sim.entities) { const b = base.get(e.id); for (let a = 0; a < ACT_COUNT; a++) tally[a] += e.tally[a] - (b ? b[a] : 0); }
    base = new Map(sim.entities.map(e => [e.id, e.tally.slice()]));
    const s = tally.reduce((x, y) => x + y, 0) || 1; return Object.fromEntries(ACT_NAMES.map((n, a) => [n, Math.round(1000 * tally[a] / s) / 10]));
  };
  while (sim.tick < end) {
    if (job.at > 0 && sim.tick === job.at * year - 5 * year) collect();
    if (job.at > 0 && sim.tick === job.at * year) { before = collect(); if (job.temperature) sim.intervene({ kind: 'temperature', delta: job.temperature }); }
    if (job.at > 0 && sim.tick === (job.at + 2) * year) collect();
    sim.step(); ob.afterStep();
    if (sim.entities.length > peak) peak = sim.entities.length;
    if (sim.tick % year === 0) trajectory.push(sim.entities.length);
    if (!sim.entities.length) { stopped = 'extinct'; break; }
    if ((sim.tick & 255) === 0 && performance.now() - t0 > limit) { stopped = 'time limit'; break; }
  }
  const rows = ob.statRows(-1), k = (n: string): number => 1 + ob.statKeys.indexOf(n), last = rows[rows.length - 1] ?? [];
  const val = (n: string): number => Math.round((last[k(n)] ?? 0) * 1000) / 1000;
  const g = ob.graph(), c = ob.culture(), wm = sim.world.materials;
  const chron = ob.chronicle(Number.MAX_SAFE_INTEGER, 6000).entries;
  return {
    label: job.label, years: Math.round(10 * sim.tick / year) / 10, stopped, population: sim.entities.length, peak, trajectory,
    generation: sim.entities.reduce((m, e) => Math.max(m, e.generation), 0), births: sim.nextId - 1 - cfg.founders, deaths: sim.nextId - 1 - sim.entities.length,
    materials: wm.length, depth: wm.reduce((m, x) => Math.max(m, x.depth), 0), structures: sim.world.structures.size,
    communities: g.communities.length, largest: g.communities.reduce((m, x) => Math.max(m, x.size), 0), agreement: val('agreement'), lexicon: val('lexicon'),
    ticksPerSecond: Math.round(1000 * sim.tick / (performance.now() - t0)),
    patterns: c.patterns.filter(p => p.present).map(p => ({ key: p.key, title: p.title, evidence: p.evidence })), causes, mix: collect(), mixBefore: before,
    firsts: chron.slice().sort((a, b) => b.weight - a.weight).slice(0, 12).sort((a, b) => a.tick - b.tick).map(e => `y${(e.tick / year).toFixed(1)} ${e.text}`), hash: sim.hash(),
  };
}

if (!isMainThread) parentPort!.postMessage(live(workerData as Job));
else {
  const args = new Map<string, string>(); for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i].replace(/^--/, ''), process.argv[i + 1] ?? '');
  const list = (s: string): number[] => s.split(',').flatMap(p => { const [a, b] = p.split('-').map(Number); return b === undefined ? [a] : Array.from({ length: b - a + 1 }, (_, i) => a + i); });
  const num = (k: string, d: number): number => { const v = Number(args.get(k) ?? d); if (!Number.isFinite(v)) throw new Error(`--${k} must be a number`); return v; };
  const seeds = list(args.get('seeds') ?? '1-4'), histories = list(args.get('histories') ?? '0'), years = num('years', 20), at = num('at', 0), temp = num('temperature', 0), minutes = num('minutes', 10), name = (args.get('name') ?? 'run').replace(/[^\w-]/g, '');
  const jobs: Job[] = seeds.flatMap(seed => histories.flatMap(h => (temp ? [0, temp] : [0]).map(t => ({
    label: `seed ${seed}${h ? ` · history ${h}` : ''}${temp ? (t ? ` · ${t} °C from year ${at}` : ' · control') : ''}`, config: { seed, historySeed: h }, years, minutes, at, temperature: t,
  }))));
  const results: Result[] = new Array(jobs.length); let next = 0;
  const lane = async (): Promise<void> => {
    while (next < jobs.length) {
      const i = next++;
      results[i] = await new Promise<Result>((ok, no) => { const w = new Worker(new URL(import.meta.url), { workerData: jobs[i] }); w.once('message', ok); w.once('error', no); });
      console.log(`${results[i].label}: ${results[i].stopped} at year ${results[i].years}, population ${results[i].population} (peak ${results[i].peak})`);
    }
  };
  await Promise.all(Array.from({ length: num('parallel', Math.max(1, availableParallelism() - 1)) }, lane));
  mkdirSync('experiments/results', { recursive: true });
  writeFileSync(`experiments/results/${name}.json`, JSON.stringify({ command: process.argv.slice(2).join(' '), results }, null, 1));
  const md = [`# Experiment: ${name}`, '', `\`node experiments/run.ts ${process.argv.slice(2).join(' ')}\``, '', 'Every run started is listed. "Time limit" means the run was cut off by the clock, not by anything in the world.', '',
    '| Run | Ended | Year | Population | Peak | Gen. | Births | Materials | Depth | Communities (largest) | Word agreement | Structures |', '|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...results.map(r => `| ${r.label} | ${r.stopped} | ${r.years} | ${r.population} | ${r.peak} | ${r.generation} | ${r.births} | ${r.materials} | ${r.depth} | ${r.communities} (${r.largest}) | ${r.agreement} | ${r.structures} |`), '',
    '## Population by year', '', ...results.map(r => `- ${r.label}: ${r.trajectory.join(' ')}`), '', '## Patterns the observer found present at the end', '',
    ...results.flatMap(r => [`### ${r.label}`, '', ...(r.patterns.length ? r.patterns.map(p => `- **${p.title}** — ${p.evidence}`) : ['- none']), '', `Deaths by cause: ${Object.entries(r.causes).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}`, '', ...(r.mixBefore ? [`Acts in the 5 years before the change (%): ${JSON.stringify(r.mixBefore)}`, '', `Acts from 2 years after it (%): ${JSON.stringify(r.mix)}`, ''] : [`Acts (%): ${JSON.stringify(r.mix)}`, ''])])].join('\n');
  writeFileSync(`experiments/results/${name}.md`, md);
  console.log(`→ experiments/results/${name}.md`);
}
