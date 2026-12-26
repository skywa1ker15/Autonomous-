# Architecture

```
src/engine     pure deterministic simulation. No DOM, no Node, no clock, no Math.random, no network.
  core/        rng · math (portable transcendentals) · codec
  world/       terrain · climate · ecology · hazards · matter & chemistry        → IWorld
  mind/        genome · perception → options · value learning · goals · practices · memory
  social/      relations · signals & lexicon · stories
  Sim.ts       bodies, action resolution, scheduler, life and death              → ISim
src/observer   read-only measurement: statistics, communities, patterns, chronicle, inspector views
src/host       protocol · WorldHost (run loop, persistence, catch-up) · worker entry · client link
src/server     always-on Node process: WorldHost + WebSocket + file storage
src/render     Three.js world view
src/ui         interface
experiments    headless multi-seed runs · tests  vitest
```

Contracts live in `src/engine/types.ts`, `src/engine/config.ts` and `src/host/protocol.ts`.

Style: TypeScript, `.ts` extension in relative imports, no `enum`/parameter-properties/namespaces (must run under type-stripping), 2-space indent, single quotes, semicolons. No `Math.random`, `Date`, `Math.sin/cos/exp/pow/log/tanh` inside `src/engine` (use `core/math.ts`, `core/rng.ts`; `Math.sqrt/floor/min/max/abs/imul` are fine).
