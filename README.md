# Digital Soul

An artificial world that runs by itself. A hundred bodies are placed on a generated land with weather, plants, animals, ore, disease and a chemistry nobody has seen before. Each has its own inherited temperament, senses, memory, needs and way of learning. Nothing tells them what to become.

There is no script, no language model, no external service and no goal. Worlds grow, stall, fragment and die out. None of those is a failure: see [`docs/DOCTRINE.md`](docs/DOCTRINE.md).

## Run it

```bash
npm install
npm run dev        # world lives in your browser tab, saved to IndexedDB
npm test           # causality, persistence, independence, doctrine checks
npm run build && npm run server   # world lives in a Node process and keeps going with nobody watching
```

Open the interface against a server with `?server=wss://your-host/ws`. A browser-hosted world **stops when the tab closes**. On return it says how long it was stopped and offers to actually simulate the missed time. Only the server runs continuously; GitHub Pages cannot. See [`docs/DEPLOY.md`](docs/DEPLOY.md).

## What is in the engine, and what is not

The engine (`src/engine`) contains matter, climate, bodies, learning and signals. An individual can only do seventeen physical things: rest, move, gather, ingest, drink, take, put, affix, combine, give, seize, strike, signal, inscribe, mate, swap, ignite. It has no concept of trade, settlement, leadership, family, farming, property or war. When the observer reports something of that sort it is because a statistical test against chance passed on recorded events, and it shows the numbers.

- **Deciding.** Options come from what is in reach, in view or in memory. Each is scored by the individual's innate preferences plus what it has learned, and one is drawn probabilistically.
- **Learning.** Temporal-difference learning on felt outcomes. *What counts as a good outcome is itself inherited* and varies, so selection acts on motives as well as skills. Learning can mislead.
- **Culture.** Recipes, sequences of acts and words pass by watching and listening, with copying errors and ancestry. Learned things are never written to the genome.
- **Matter.** Every material is a vector of twelve physical properties. Combining two gives a result fixed by the world's seed; there is no technology tree to know in advance.
- **Signals.** Symbols are arbitrary. A hearer never sees what the speaker meant, only the scene, and guesses.
- **Memory.** Immediate, short-term, consolidated, social, factual and handed-down stories, with forgetting and distortion.

## Reproducibility

The same seed gives the same history, bit for bit, on any JavaScript engine. `historySeed` keeps the same land, chemistry and founders and changes only chance, so you can see one beginning unfold differently.

```bash
npm run experiment -- --name history --seeds 2 --histories 1-6 --years 40
npm run bench
```

Reports from actual runs are in [`experiments/results`](experiments/results) and discussed in [`docs/FINDINGS.md`](docs/FINDINGS.md). Limits are declared in [`docs/LIMITS.md`](docs/LIMITS.md), and every constant changed after first run is in [`docs/CALIBRATION.md`](docs/CALIBRATION.md). Structure: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).
