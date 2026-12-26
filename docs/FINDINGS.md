# Findings

From 34 headless runs of the engine at the version these reports were committed with. Raw reports: [`seeds`](../experiments/results/seeds.md), [`history`](../experiments/results/history.md), [`history-marginal`](../experiments/results/history-marginal.md), [`cooling`](../experiments/results/cooling.md). Every run started is in them. Default world, 100 founders, 1 year = 1,200 ticks. World numbers are seeds.

## Different worlds go different ways

Eight worlds, 40 years. World 1 was extinct at year 30. Worlds 6 and 7 were down to two and one individuals. The other five held between 107 and 171, by very different routes: world 8 fell to 19 in year 3 and later passed 180. Starvation or violence was the leading cause of death in every one.

## The same beginning does not fix the future, but the land can

Same land, climate, chemistry and founders; only chance in the inhabitants' lives differs (`historySeed`).

- **World 6**: one history ended with 2 individuals; six others ended with 51, 36, 64, 54, 71 and 30. Different fates from one beginning.
- **World 2**: six histories ended between 159 and 222 and boomed and crashed at similar times, because they share a climate. What differed was what they made and did: 234 to 407 materials, compounds 7 to 17 steps from nature, 1 to 6 communities. Population there is *not* very sensitive to chance, and it would be wrong to claim otherwise.
- **World 7**: died out in all six histories, between years 28 and 38, and was down to one individual at year 40 in the seventh.

World 7 was worth investigating. Its only plentiful plant that is both nourishing and safe (nutrition 0.38, toxicity 0.06) is slowly crowded out by two toxic ones. This happens on the same land with **nobody on it**: 4,874 units at the start, 1,012 by year 33. Inhabitants speed it up by eating the good plant and leaving the bad ones. No defect was found and nothing was changed. Whether anyone there found a way to make the toxic plants edible was not examined.

## What the observer found, and did not

Patterns are reported only when recorded events beat a chance model. At the end of the 26 runs in `seeds`, `history` and `history-marginal`:

- **Something like possession** is the commonest social regularity. In world 2 it was present in all seven histories: standing on useful matter, individuals took from it in about 17–25% of cases when they had laid it down themselves and 3–9% when someone else had. No rule about ownership exists in the engine. Part of this is that people remember their own caches better; the test does not separate that from restraint.
- **Specialisation** within communities was present in all six reruns of world 2, and in worlds 3 and 8.
- **Built-up technique** was listed in three of those reruns (one of them below threshold at its last measurement) and one of world 6: compounds whose stages were contributed by successive originators, in one case spanning nine generations.
- **A relay good** appeared once, in world 6, history 6. A nourishing, tough plant matter received in exchange was passed on in exchange 47% of the time against 14% expected (z = 3.8). That rests on 15 receipts. It is a trace of indirect exchange, not a currency.
- **Not found at the end of any run**: concentrated influence that would suggest leadership, separate territories, communities with their own dialects, cultivation, giving that favours kin or past givers, lasting settlement, or marks understood as their authors meant them.

Exchange is rare everywhere (0.6% of acts at most). Agreement on words stays low: two acquaintances prefer the same form for 0–11% of the concepts both can name. This is not because agreement is impossible. In a closed group of ten using the same signal code in clear scenes, everyone converged on the same forms; in cluttered scenes agreement stalled near 45%. Large, mobile populations with short lives rarely give a word the chance.

## Response to a colder climate

Four worlds were copied and one copy of each cooled by 8 °C at year 15 as a recorded intervention. By year 30:

| World | Control | Cooled |
|---|---|---|
| 2 | 206 | 78 |
| 3 | 118 | 22 |
| 4 | 53 | 43 |
| 5 | 97 | 43 |

All four cooled populations fell; none went extinct in that time. The mix of what people did barely changed. Building rose in world 2 (1.5% to 2.4% of acts, control 1.5% to 1.7%) but not elsewhere, and fire-making did not rise. So **these runs do not show a collective adaptation to cold**. Individuals do change with experience — what they will eat, whom they approach, what they repeat — and that is tested, but over 15 years it did not add up to a new way of living. World 4's near-equal outcome suggests cold was not what limited it.

## Limits of these findings

One run per condition in `seeds` and `cooling`, so single differences between runs may be chance. Forty years is about fifteen generations; nothing here speaks to longer histories. Default settings only. Worlds 6 and 7 were chosen for the second history experiment because they had nearly died out in the first, where chance was expected to matter most.
