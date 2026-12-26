# Declared limits

These are computational or modelling limits. They are not opinions about what inhabitants should do.

| Limit | Value | Why | What happens at the limit |
|---|---|---|---|
| Living entities | `maxEntities`, default 4000 | memory and time per tick | conception fails; `CAP_HIT` is written to the chronicle |
| World size | up to 256 × 256 cells | 16-bit cell ids in frames | — |
| Known materials in one world | 4096 | registry size; most successful new combinations are new materials, so a very long or very inventive world can fill it | no material that has never existed can appear any more; known ones still can. `CAP_HIT` is written to the chronicle |
| Options weighed per decision | 40 | time | options are sampled ("limited attention"), not filtered by desirability |
| Glances per decision | 14 | time | distant matter can be missed |
| Memory per individual | 16 recent, 40 long-term, 24 stories, 28 places | memory | weakest traces are lost |
| Acquaintances / material beliefs / recipes / practices / word associations | 48 / 48 / 40 / 10 / 96 | memory | least-used are lost |
| Listeners per signal | 10 | time | nearest hear it |
| Decision model | linear value heads over 42 features with a small innate hidden layer | time | behaviours needing deep planning are out of reach except as learned practices |
| Threads | one per world | determinism | larger worlds run slower, never differently |

Modelling simplifications that shape what is possible:

- Space is a grid of cells; bodies in a cell overlap.
- Any two adults can reproduce; the better-fed one carries. Both must accept, each by its own values.
- The primitive acts are fixed. New behaviour comes from sequences, targets, materials, timing and learned preferences, not from new primitives.
- Founders carry bodily reflexes (`founderInstinct`, 0 disables them) and homeostatic reward weights centred on 1. Every reward weight concerning others or possessions is centred on 0.
- Offers to swap are one-for-one. Prices other than 1:1 cannot be proposed in a single act.
