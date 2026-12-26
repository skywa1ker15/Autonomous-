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
| Threads | one per world | determinism | larger worlds run slower, never differently. Measured on one shared server core, with observer: about 540 ticks/s at 100 individuals, 100 at 500, 47 at 1,000, 20 at 2,000, 8 at 4,000 |

Modelling simplifications that shape what is possible:

- Space is a grid of cells; bodies in a cell overlap.
- Any two adults can reproduce; the better-fed one carries. Both must accept, each by its own values.
- The primitive acts are fixed. New behaviour comes from sequences, targets, materials, timing and learned preferences, not from new primitives.
- Founders carry bodily reflexes (`founderInstinct`, 0 disables them) and homeostatic reward weights centred on 1. Every reward weight concerning others or possessions is centred on 0, with one exception: relief from mating urge is centred on 0.4 and founders have a mating reflex, so on average mating is rewarding and leaves the two slightly fonder of each other.
- Offers to swap are one-for-one. Prices other than 1:1 cannot be proposed in a single act.
- A signal always comes with an unambiguous gesture: hearers know exactly which cell is indicated and whether the speaker means it favourably or not. Only *what* is there is conveyed by the word, and a hearer who cannot see the place has to know the word or guess from the speaker.
- A word for danger as such cannot be learned from others; only the favourable or unfavourable sign of a signal conveys it. A guesser considers only the most abundant plant in a cell.
- Being near others lowers the chance of a predator attack (divided by 1 + half the number within two cells). This physically favours company.
- Being struck or robbed always lowers liking by at least a fixed amount (0.15 and 0.08); a gift raises it only by what it is worth to the receiver. Bystanders form opinions from blows they see, not from gifts.
- Founders start with a small reluctance to begin each act that is not self-maintenance (0.15 to 0.35, largest for setting fire and marking), equal for giving, seizing, striking and swapping.
- Individuals hold little because one gathering yields about a quarter of a unit, one meal takes up to a whole unit, and owning things has no average appeal.
- A heap has one remembered depositor: whoever last laid down at least as much as was there.

Limits of the observer:

- It is conservative. Absence of a pattern in its list means the test did not pass, not that the pattern is impossible or absent. The test for separate territories in particular cannot be passed by a single pair of neighbouring communities.
- Statistics older than the most recent quarter of its record are averaged over progressively longer intervals.
