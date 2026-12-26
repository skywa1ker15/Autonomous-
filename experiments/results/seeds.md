# Experiment: seeds

`node experiments/run.ts --name seeds --seeds 1-8 --years 40 --minutes 8 --parallel 4`

Every run started is listed. "Time limit" means the run was cut off by the clock, not by anything in the world.

| Run | Ended | Year | Population | Peak | Gen. | Births | Materials | Depth | Communities (largest) | Word agreement | Structures |
|---|---|---|---|---|---|---|---|---|---|---|---|
| seed 1 | extinct | 30.3 | 0 | 111 | 0 | 104 | 56 | 5 | 0 (0) | 0 | 154 |
| seed 2 | finished | 40 | 170 | 296 | 15 | 2356 | 251 | 15 | 2 (10) | 0.045 | 840 |
| seed 3 | finished | 40 | 165 | 165 | 14 | 1115 | 159 | 19 | 3 (11) | 0.049 | 544 |
| seed 4 | finished | 40 | 107 | 111 | 16 | 792 | 155 | 6 | 4 (14) | 0.032 | 468 |
| seed 5 | finished | 40 | 124 | 134 | 16 | 1002 | 125 | 7 | 0 (0) | 0.025 | 273 |
| seed 6 | finished | 40 | 2 | 100 | 11 | 163 | 195 | 22 | 0 (0) | 0 | 180 |
| seed 7 | finished | 40 | 1 | 100 | 12 | 347 | 201 | 21 | 0 (0) | 0 | 184 |
| seed 8 | finished | 40 | 171 | 198 | 15 | 1372 | 128 | 5 | 7 (28) | 0.067 | 415 |

## Population by year

- seed 1: 100 65 41 22 16 15 10 13 14 14 17 18 22 26 23 17 11 8 8 5 5 4 4 3 4 3 1 1 1 1 1
- seed 2: 100 30 39 45 54 67 81 91 115 129 139 136 141 157 171 140 146 165 173 145 145 168 195 193 162 174 211 250 283 270 206 187 187 194 209 214 189 182 146 159 170
- seed 3: 100 63 72 59 47 53 40 39 42 47 59 73 83 84 83 79 92 86 77 89 107 115 111 89 82 87 93 112 112 103 118 120 121 121 125 123 120 119 127 145 165
- seed 4: 100 71 66 61 55 58 51 44 46 40 36 42 40 44 38 41 46 48 49 45 41 38 44 49 61 70 70 78 84 66 53 55 55 58 68 75 82 81 82 92 107
- seed 5: 100 77 74 73 65 56 53 54 53 58 64 81 84 97 104 102 105 101 104 117 120 127 121 113 121 113 113 111 113 107 97 85 97 118 128 113 130 127 126 111 124
- seed 6: 100 77 47 33 23 19 18 18 22 29 33 24 24 26 28 29 26 24 24 24 20 23 21 19 18 17 16 14 12 13 13 12 10 8 7 7 5 4 2 2 2
- seed 7: 100 27 21 26 28 39 44 54 69 72 81 75 69 65 69 67 55 45 33 25 19 19 13 16 21 26 25 11 8 5 6 10 9 9 6 6 2 2 1 1 1
- seed 8: 100 39 21 19 25 33 34 43 45 49 47 58 55 55 61 64 56 52 52 55 52 47 58 67 75 79 89 109 131 145 169 147 157 158 160 188 154 161 173 186 171

## Patterns the observer found present at the end

### seed 1

- none

Deaths by cause: starvation 114, violence 54, exposure 19, age 14, poison 3

Acts (%): {"rest":0,"move":0,"gather":0,"ingest":0,"drink":0,"take":0,"put":0,"affix":0,"combine":0,"give":0,"seize":0,"strike":0,"signal":0,"inscribe":0,"mate":0,"swap":0,"ignite":0}

### seed 2

- **Matter laid down by others is taken less often than one’s own** — Deciding while standing on useful matter, individuals took from it in 16.9% of 194 cases when they had laid the last of it down themselves and 2.7% of 241 when another had (z = 5.2).

Deaths by cause: violence 794, thirst 625, starvation 550, age 122, predator 83, exposure 47, fire 43, birthing 12, poison 6, disease 4

Acts (%): {"rest":15.9,"move":45.4,"gather":7,"ingest":5.9,"drink":7.7,"take":2.7,"put":1.3,"affix":1.3,"combine":0.1,"give":0.3,"seize":0.7,"strike":1.2,"signal":7.2,"inscribe":1.4,"mate":2.1,"swap":0,"ignite":0.1}

### seed 3

- **Members of a community keep to different activities** — Between two successive periods 12 adults shifted 26% of their activity from their own earlier mix, but differed by 41% from other members' (z = 3.8 against shuffled identities).
- **Matter laid down by others is taken less often than one’s own** — Deciding while standing on useful matter, individuals took from it in 16.8% of 647 cases when they had laid the last of it down themselves and 9.0% of 375 when another had (z = 3.5).

Deaths by cause: starvation 477, violence 421, age 65, thirst 50, exposure 19, fire 12, poison 4, birthing 2

Acts (%): {"rest":13,"move":48.1,"gather":9.3,"ingest":6.9,"drink":7.5,"take":3,"put":1.6,"affix":1.3,"combine":0.6,"give":0.5,"seize":0.5,"strike":0.7,"signal":4,"inscribe":1.4,"mate":1.4,"swap":0,"ignite":0.2}

### seed 4

- none

Deaths by cause: starvation 318, violence 203, thirst 140, age 92, poison 15, exposure 12, fire 3, birthing 2

Acts (%): {"rest":14.9,"move":52.5,"gather":8,"ingest":6.8,"drink":5.2,"take":1.8,"put":0.4,"affix":1.3,"combine":0.5,"give":0.2,"seize":0.7,"strike":0.8,"signal":5,"inscribe":0.5,"mate":1.4,"swap":0,"ignite":0}

### seed 5

- **Matter laid down by others is taken less often than one’s own** — Deciding while standing on useful matter, individuals took from it in 30.1% of 121 cases when they had laid the last of it down themselves and 6.0% of 110 when another had (z = 4.7).
- **An infection is passing through the population** — Strain 12 is carried by 9 of 119 (8%); 64 individuals caught it in the last 1200 ticks (needed: 10% carrying, 10 new). Below threshold at this measurement; kept until a second confirms it.

Deaths by cause: starvation 479, violence 210, age 123, exposure 96, thirst 37, disease 11, poison 10, fire 9, birthing 2, storm 1

Acts (%): {"rest":12.4,"move":45.5,"gather":12.5,"ingest":11.1,"drink":7.3,"take":1.6,"put":0.5,"affix":0.8,"combine":0.2,"give":0.2,"seize":0.9,"strike":0.5,"signal":3.7,"inscribe":0.8,"mate":1.6,"swap":0.1,"ignite":0.1}

### seed 6

- none

Deaths by cause: starvation 97, violence 75, age 43, thirst 29, exposure 11, fire 3, poison 3

Acts (%): {"rest":13,"move":48.4,"gather":8.6,"ingest":5.4,"drink":5.4,"take":3.6,"put":3.2,"affix":2,"combine":2.3,"give":0.3,"seize":0.4,"strike":0.8,"signal":4.7,"inscribe":1.1,"mate":0.8,"swap":0,"ignite":0.1}

### seed 7

- none

Deaths by cause: violence 175, starvation 159, thirst 34, age 30, disease 28, exposure 8, predator 6, poison 4, birthing 2

Acts (%): {"rest":14.5,"move":50.9,"gather":10.5,"ingest":8.6,"drink":10.5,"take":0.8,"put":0,"affix":1.2,"combine":0,"give":0.2,"seize":0.5,"strike":0.6,"signal":0.4,"inscribe":0,"mate":1.4,"swap":0,"ignite":0}

### seed 8

- **Members of a community keep to different activities** — Between two successive periods 78 adults shifted 24% of their activity from their own earlier mix, but differed by 39% from other members' (z = 10.1 against shuffled identities).
- **Matter laid down by others is taken less often than one’s own** — Deciding while standing on useful matter, individuals took from it in 16.9% of 765 cases when they had laid the last of it down themselves and 6.7% of 750 when another had (z = 6.2).
- **Several of one community strike the same outsider together** — 629 strikes in the last 1200 ticks; 43 times two or more struck the same individual within 40 ticks, 0 of these by members of one community against a member of another (0.9 expected with shuffled membership, z = -0.8). Below threshold at this measurement; kept until a second confirms it.

Deaths by cause: violence 474, starvation 441, thirst 173, age 109, exposure 47, disease 31, fire 22, birthing 4

Acts (%): {"rest":13.1,"move":36,"gather":13.2,"ingest":11.5,"drink":9.7,"take":1.8,"put":1.1,"affix":0.7,"combine":0.3,"give":0.6,"seize":1.2,"strike":0.5,"signal":6.2,"inscribe":1,"mate":2.5,"swap":0.2,"ignite":0.2}
