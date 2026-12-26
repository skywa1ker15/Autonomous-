# Experiment: cooling

`node experiments/run.ts --name cooling --seeds 2-5 --years 30 --at 15 --temperature -8 --minutes 8 --parallel 4`

Every run started is listed. "Time limit" means the run was cut off by the clock, not by anything in the world.

| Run | Ended | Year | Population | Peak | Gen. | Births | Materials | Depth | Communities (largest) | Word agreement | Structures |
|---|---|---|---|---|---|---|---|---|---|---|---|
| seed 2 · control | finished | 30 | 206 | 296 | 12 | 1676 | 234 | 15 | 2 (9) | 0.026 | 934 |
| seed 2 · -8 °C from year 15 | finished | 30 | 78 | 175 | 12 | 1010 | 246 | 15 | 2 (10) | 0.032 | 455 |
| seed 3 · control | finished | 30 | 118 | 122 | 10 | 756 | 93 | 4 | 0 (0) | 0.02 | 423 |
| seed 3 · -8 °C from year 15 | finished | 30 | 22 | 100 | 10 | 380 | 81 | 9 | 0 (0) | 0.109 | 250 |
| seed 4 · control | finished | 30 | 53 | 100 | 11 | 516 | 139 | 6 | 0 (0) | 0.014 | 306 |
| seed 4 · -8 °C from year 15 | finished | 30 | 43 | 100 | 12 | 395 | 132 | 6 | 0 (0) | 0.014 | 303 |
| seed 5 · control | finished | 30 | 97 | 133 | 12 | 718 | 112 | 7 | 1 (7) | 0.019 | 207 |
| seed 5 · -8 °C from year 15 | finished | 30 | 43 | 114 | 10 | 490 | 103 | 6 | 0 (0) | 0.007 | 182 |

## Population by year

- seed 2 · control: 100 30 39 45 54 67 81 91 115 129 139 136 141 157 171 140 146 165 173 145 145 168 195 193 162 174 211 250 283 270 206
- seed 2 · -8 °C from year 15: 100 30 39 45 54 67 81 91 115 129 139 136 141 157 171 140 80 59 52 50 42 54 65 78 104 93 119 136 136 95 78
- seed 3 · control: 100 63 72 59 47 53 40 39 42 47 59 73 83 84 83 79 92 86 77 89 107 115 111 89 82 87 93 112 112 103 118
- seed 3 · -8 °C from year 15: 100 63 72 59 47 53 40 39 42 47 59 73 83 84 83 79 41 25 17 15 18 20 23 26 17 14 14 18 24 20 22
- seed 4 · control: 100 71 66 61 55 58 51 44 46 40 36 42 40 44 38 41 46 48 49 45 41 38 44 49 61 70 70 78 84 66 53
- seed 4 · -8 °C from year 15: 100 71 66 61 55 58 51 44 46 40 36 42 40 44 38 41 43 39 32 29 32 29 40 28 19 17 23 26 32 36 43
- seed 5 · control: 100 77 74 73 65 56 53 54 53 58 64 81 84 97 104 102 105 101 104 117 120 127 121 113 121 113 113 111 113 107 97
- seed 5 · -8 °C from year 15: 100 77 74 73 65 56 53 54 53 58 64 81 84 97 104 102 65 57 43 44 46 54 58 65 60 56 58 64 69 57 43

## Patterns the observer found present at the end

### seed 2 · control

- **Members of a community keep to different activities** — Between two successive periods 18 adults shifted 26% of their activity from their own earlier mix, but differed by 37% from other members' (z = 3.6 against shuffled identities). Below threshold at this measurement; kept until a second confirms it.
- **Matter laid down by others is taken less often than one’s own** — Deciding while standing on useful matter, individuals took from it in 19.0% of 702 cases when they had laid the last of it down themselves and 4.0% of 929 when another had (z = 9.8).
- **One founder’s line makes up more of the living than drift explains** — 42% of the living descend from #20 through their carriers; 25% expected for the largest line after 9 generations of chance alone in a population of these sizes (p = 0.02). 8 founding lines remain.

Deaths by cause: violence 594, thirst 389, starvation 342, age 85, predator 81, fire 36, exposure 29, birthing 10, poison 3, disease 1

Acts in the 5 years before the change (%): {"rest":15.2,"move":42,"gather":7.7,"ingest":5.9,"drink":6.7,"take":2.9,"put":1.6,"affix":1.5,"combine":0.3,"give":0.7,"seize":0.9,"strike":2,"signal":9.2,"inscribe":1.2,"mate":2.1,"swap":0,"ignite":0.2}

Acts from 2 years after it (%): {"rest":15.6,"move":43.3,"gather":7.7,"ingest":6.1,"drink":6.7,"take":3.2,"put":1.6,"affix":1.7,"combine":0.2,"give":0.6,"seize":0.8,"strike":1.3,"signal":7.7,"inscribe":1.4,"mate":2,"swap":0,"ignite":0.1}

### seed 2 · -8 °C from year 15

- **Matter laid down by others is taken less often than one’s own** — Deciding while standing on useful matter, individuals took from it in 17.5% of 238 cases when they had laid the last of it down themselves and 3.0% of 197 when another had (z = 4.8).

Deaths by cause: violence 392, starvation 239, thirst 188, exposure 73, predator 53, age 48, fire 23, birthing 8, disease 5, poison 3

Acts in the 5 years before the change (%): {"rest":15.2,"move":42,"gather":7.7,"ingest":5.9,"drink":6.7,"take":2.9,"put":1.6,"affix":1.5,"combine":0.3,"give":0.7,"seize":0.9,"strike":2,"signal":9.2,"inscribe":1.2,"mate":2.1,"swap":0,"ignite":0.2}

Acts from 2 years after it (%): {"rest":16.1,"move":41.9,"gather":7.2,"ingest":5.9,"drink":8,"take":3.9,"put":1.1,"affix":2.4,"combine":0.5,"give":0.8,"seize":0.5,"strike":1,"signal":7.2,"inscribe":1.7,"mate":1.5,"swap":0,"ignite":0.1}

### seed 3 · control

- none

Deaths by cause: violence 325, starvation 310, age 44, thirst 36, exposure 12, fire 6, poison 3, birthing 2

Acts in the 5 years before the change (%): {"rest":13.5,"move":50.4,"gather":6,"ingest":4.5,"drink":9,"take":2.9,"put":1.6,"affix":1.5,"combine":0.2,"give":0.6,"seize":0.7,"strike":1.7,"signal":4.3,"inscribe":1.4,"mate":1.6,"swap":0,"ignite":0.1}

Acts from 2 years after it (%): {"rest":13.5,"move":49,"gather":8.1,"ingest":6.2,"drink":8,"take":2.9,"put":1.4,"affix":1.4,"combine":0.3,"give":0.4,"seize":0.4,"strike":1.1,"signal":4.3,"inscribe":1.4,"mate":1.2,"swap":0.1,"ignite":0.1}

### seed 3 · -8 °C from year 15

- none

Deaths by cause: starvation 194, violence 176, thirst 30, age 25, exposure 24, birthing 4, poison 2, fire 2, disease 1

Acts in the 5 years before the change (%): {"rest":13.5,"move":50.4,"gather":6,"ingest":4.5,"drink":9,"take":2.9,"put":1.6,"affix":1.5,"combine":0.2,"give":0.6,"seize":0.7,"strike":1.7,"signal":4.3,"inscribe":1.4,"mate":1.6,"swap":0,"ignite":0.1}

Acts from 2 years after it (%): {"rest":13,"move":51.5,"gather":7.8,"ingest":5.4,"drink":9.4,"take":2.9,"put":1.9,"affix":1.5,"combine":0.6,"give":0.2,"seize":0.2,"strike":0.7,"signal":2.7,"inscribe":1.4,"mate":0.5,"swap":0,"ignite":0.2}

### seed 4 · control

- none

Deaths by cause: starvation 221, violence 165, thirst 97, age 61, poison 9, exposure 7, birthing 2, fire 1

Acts in the 5 years before the change (%): {"rest":14.4,"move":48.1,"gather":9.7,"ingest":7.9,"drink":6,"take":1.9,"put":0.8,"affix":1.4,"combine":0.7,"give":0.3,"seize":0.6,"strike":0.6,"signal":5.5,"inscribe":1,"mate":1.1,"swap":0,"ignite":0}

Acts from 2 years after it (%): {"rest":15.2,"move":51.1,"gather":8.4,"ingest":7.1,"drink":5.4,"take":1.6,"put":0.5,"affix":1,"combine":0.4,"give":0.2,"seize":0.5,"strike":0.8,"signal":5.3,"inscribe":0.6,"mate":1.8,"swap":0,"ignite":0}

### seed 4 · -8 °C from year 15

- none

Deaths by cause: starvation 173, violence 133, thirst 78, age 37, exposure 20, poison 8, birthing 2, fire 1

Acts in the 5 years before the change (%): {"rest":14.4,"move":48.1,"gather":9.7,"ingest":7.9,"drink":6,"take":1.9,"put":0.8,"affix":1.4,"combine":0.7,"give":0.3,"seize":0.6,"strike":0.6,"signal":5.5,"inscribe":1,"mate":1.1,"swap":0,"ignite":0}

Acts from 2 years after it (%): {"rest":14,"move":57.5,"gather":6.5,"ingest":5.3,"drink":6,"take":1.6,"put":0.3,"affix":1.4,"combine":0.2,"give":0.2,"seize":0.5,"strike":0.8,"signal":3.9,"inscribe":0.7,"mate":1.1,"swap":0,"ignite":0}

### seed 5 · control

- **Members of a community keep to different activities** — Between two successive periods 6 adults shifted 28% of their activity from their own earlier mix, but differed by 37% from other members' (z = 1.7 against shuffled identities). Below threshold at this measurement; kept until a second confirms it.

Deaths by cause: starvation 342, violence 162, age 83, exposure 78, thirst 34, disease 8, fire 7, poison 4, birthing 2, storm 1

Acts in the 5 years before the change (%): {"rest":12.7,"move":42.9,"gather":13.7,"ingest":11.6,"drink":7.2,"take":1.9,"put":0.7,"affix":0.8,"combine":0.3,"give":0.2,"seize":0.7,"strike":0.6,"signal":4.2,"inscribe":0.7,"mate":1.5,"swap":0,"ignite":0.1}

Acts from 2 years after it (%): {"rest":12.5,"move":44.6,"gather":12.3,"ingest":10.9,"drink":7.3,"take":1.7,"put":0.6,"affix":0.8,"combine":0.2,"give":0.2,"seize":0.9,"strike":0.6,"signal":4.3,"inscribe":1.1,"mate":1.9,"swap":0.1,"ignite":0.1}

### seed 5 · -8 °C from year 15

- none

Deaths by cause: starvation 203, violence 140, exposure 105, age 56, thirst 28, fire 7, poison 4, birthing 2, disease 2

Acts in the 5 years before the change (%): {"rest":12.7,"move":42.9,"gather":13.7,"ingest":11.6,"drink":7.2,"take":1.9,"put":0.7,"affix":0.8,"combine":0.3,"give":0.2,"seize":0.7,"strike":0.6,"signal":4.2,"inscribe":0.7,"mate":1.5,"swap":0,"ignite":0.1}

Acts from 2 years after it (%): {"rest":11.6,"move":44.3,"gather":12.7,"ingest":10.7,"drink":6.8,"take":2.3,"put":1.5,"affix":0.6,"combine":0.2,"give":0.1,"seize":0.7,"strike":0.8,"signal":5.4,"inscribe":0.8,"mate":1.3,"swap":0,"ignite":0.1}
