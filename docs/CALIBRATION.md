# Calibration record

Constants had to be matched to each other once, because bodies and land were written in different units. Every such change is listed here with its reason. The criterion throughout was physical: *can one body of average build, in average country, meet its own needs with a modest share of its time?* No constant was changed in order to produce, prevent or prolong any kind of society, and none may be.

| Change | Before | After | Reason |
|---|---|---|---|
| Energy gained per unit of nutrition | 0.34 | 0.80 of reserve | Plant matter regrows at tens of units per day over the whole map. At 0.34 the entire map could physically feed only a few dozen bodies whatever they did. |
| Basal energy use per tick | 0.0019 | 0.0015 | As above. |
| Median choice temperature | 0.14 | 0.06 | About 25 options are weighed at once; at 0.14, starving individuals holding edible food ate it in under 10% of decisions. The noise swamped every reflex and everything learned. Still heritable, range 0.015–0.5. |
| Founder reflex strengths | ×1 | ≈×1.5 | Same cause. Only eating, drinking, resting, gathering, taking and walking toward food are affected. |
| Injury to the one who strikes | none | up to 0.2 × the other's strength | Contact between bodies acted in one direction only, which is a causal error: an act without its physical consequence. This makes violence costlier; it was made for symmetry and is recorded here because it touches social outcomes. |
| `HEED` events | any act matching a recent signal | only when the signal itself raised that act's value | Measurement only. Coincidence was being counted as influence. |

## Corrections after adversarial review

Five reviewers then tried to break the engine. These were mistakes in causality or neutrality, each demonstrated by a script before it was changed, and none was changed because of the outcomes it led to.

| Defect | Correction |
|---|---|
| Onlookers paired what someone had just begun with the outcome of what they did before (right in 29% of cases) | A finished act is shown with its own outcome and technique |
| A signal about a distant place conveyed its true contents to hearers who could not see it; 93% of blind guesses were right, so words were nearly worthless and trust could only rise | Hearers guess only from what they can see |
| A practice was judged without the reward of its last step | Judged one decision after it ends |
| Newborn bodies contained matter nobody had supplied | Bodies have mass, taken from the carrier and from food, and leave exactly that |
| Lower ids tended to act first, be heard first and be noticed first; north before south | Order and direction are drawn afresh every tick |
| Offers judged with the proposer's reluctance to start, halving acceptance of swaps | The one asked weighs only the offer and the asker |
| Approach had a larger built-in pull than avoid or harm; reaching a goal was rewarded for some kinds only | One pull for all; a goal is worth what was felt while pursuing it |
| Objectives influenced only walking | The same small influence on every act that serves the objective |
| A goal about an individual rarely offered a step toward or away from them | It does, toward where they are seen or were last seen |
| Minerals could not be seen from a distance; heating in an open fire could never work; fuel vanished when no fire took; impossible combinations and swaps were offered and charged for; own deposits were not remembered | Each corrected |

What the first runs did before these changes: of six worlds, five fell below 15 individuals within ten years and three effectively ended. That was reported by the simulation, not judged a failure of the simulated; the diagnosis above was about units and noise. After the changes worlds still collapse, and that is left alone.
