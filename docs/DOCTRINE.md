# Doctrine

**Do not optimise Digital Soul for civilisation success. Optimise it for unpredictability, autonomy and genuinely emergent behaviour.**

The developer creates the conditions. The civilisation determines its own future. No outcome — prosperity, collapse, cooperation, conflict, advancement, stagnation, survival, extinction — is preferred.

What this means for anyone changing the code:

1. **Never rescue.** No minimum population, no respawn, no hidden resource top-up, no difficulty adjustment that reads the state of the society.
2. **Never steer.** Reward weights for company, kin, possessions and novelty start symmetric around zero. (Relief from mating urge does not: it is centred on 0.4, as biology rather than society.) No feature, bonus or constant may favour cooperation over conflict or the reverse.
3. **Never name an outcome in the engine.** `src/engine` may contain matter, bodies, learning and signals. The words *trade, government, religion, family, war, farm, village, leader* belong only to the observer, as descriptions of what was measured.
4. **Never manufacture interest.** No scripted events, milestones, unlocks or timed discoveries. Hazards are drawn from physical state and the world's own random stream.
5. **Observation must not touch.** Observers read. A world hashed with observers attached must equal the same world hashed without them. This is tested.
6. **Interventions are explicit.** Anything an operator changes is recorded permanently in the world's own history.
7. **Investigate surprises, don't fix them.** Fix violations of causal consistency (matter from nothing, action without cost). Leave outcomes alone.
8. **Computational limits are declared as such.** They are listed in `docs/LIMITS.md`, never disguised as behaviour.
