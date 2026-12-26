# Experiment: history-marginal

`node experiments/run.ts --name history-marginal --seeds 6-7 --histories 1-6 --years 40 --minutes 4 --parallel 4`

Every run started is listed. "Time limit" means the run was cut off by the clock, not by anything in the world.

| Run | Ended | Year | Population | Peak | Gen. | Births | Materials | Depth | Communities (largest) | Word agreement | Structures |
|---|---|---|---|---|---|---|---|---|---|---|---|
| seed 6 · history 1 | finished | 40 | 51 | 100 | 12 | 377 | 110 | 11 | 2 (7) | 0.023 | 365 |
| seed 6 · history 2 | finished | 40 | 36 | 100 | 13 | 335 | 108 | 8 | 0 (0) | 0.015 | 155 |
| seed 6 · history 3 | finished | 40 | 64 | 100 | 13 | 558 | 178 | 7 | 3 (8) | 0.008 | 321 |
| seed 6 · history 4 | finished | 40 | 54 | 100 | 14 | 526 | 146 | 10 | 0 (0) | 0.046 | 296 |
| seed 6 · history 5 | finished | 40 | 71 | 100 | 15 | 426 | 345 | 12 | 5 (14) | 0.063 | 104 |
| seed 6 · history 6 | finished | 40 | 30 | 100 | 13 | 365 | 149 | 9 | 1 (7) | 0.058 | 165 |
| seed 7 · history 1 | extinct | 35.5 | 0 | 100 | 0 | 261 | 202 | 15 | 0 (0) | 0 | 53 |
| seed 7 · history 2 | extinct | 27.8 | 0 | 100 | 0 | 205 | 210 | 18 | 0 (0) | 0 | 91 |
| seed 7 · history 3 | extinct | 33.6 | 0 | 100 | 0 | 209 | 159 | 7 | 0 (0) | 0 | 145 |
| seed 7 · history 4 | extinct | 36 | 0 | 100 | 0 | 319 | 178 | 7 | 0 (0) | 0 | 84 |
| seed 7 · history 5 | extinct | 34.1 | 0 | 100 | 0 | 260 | 231 | 14 | 0 (0) | 0 | 190 |
| seed 7 · history 6 | extinct | 38.3 | 0 | 100 | 0 | 299 | 151 | 7 | 0 (0) | 0 | 72 |

## Population by year

- seed 6 · history 1: 100 74 54 33 29 27 27 28 27 26 25 20 24 31 28 21 18 17 21 25 30 29 25 24 27 27 23 24 26 30 30 31 29 31 31 32 30 38 38 47 51
- seed 6 · history 2: 100 71 46 34 25 22 16 16 14 14 12 8 11 11 15 17 20 22 22 16 19 29 36 30 27 30 44 33 26 30 34 39 32 32 32 38 35 33 46 41 36
- seed 6 · history 3: 100 83 57 43 33 28 34 33 35 30 25 23 24 25 26 29 24 29 32 32 36 31 35 37 41 46 45 41 50 51 42 31 29 34 46 61 62 69 49 51 64
- seed 6 · history 4: 100 81 58 37 28 29 31 39 39 36 27 24 25 27 30 26 28 32 36 40 36 31 31 35 36 44 36 40 42 51 52 45 37 47 53 59 51 47 57 57 54
- seed 6 · history 5: 100 77 56 42 23 22 22 30 32 30 25 21 19 17 16 20 20 19 24 24 21 27 26 31 39 27 22 21 26 42 55 45 42 44 42 37 32 38 46 68 71
- seed 6 · history 6: 100 81 59 38 22 24 26 30 31 34 33 30 26 24 23 21 26 28 32 29 27 29 29 33 30 28 23 24 24 28 26 22 18 21 24 24 20 24 25 28 30
- seed 7 · history 1: 100 31 22 30 40 50 60 73 68 68 57 61 63 55 47 53 48 36 29 19 18 19 18 18 15 17 20 13 8 6 4 4 3 2 1 1
- seed 7 · history 2: 100 34 26 29 30 36 45 54 65 62 66 58 52 55 60 50 35 27 20 10 10 7 6 8 5 2 1 1
- seed 7 · history 3: 100 28 29 31 39 42 48 56 52 60 66 61 56 57 54 55 56 46 32 22 14 12 12 11 11 9 9 4 3 4 2 1 1 1
- seed 7 · history 4: 100 29 30 36 43 55 73 74 73 83 84 82 74 58 62 65 61 48 37 23 23 24 24 21 24 17 12 12 9 8 7 6 6 6 1 1 1
- seed 7 · history 5: 100 28 29 34 44 46 56 57 51 54 61 76 84 65 62 51 46 31 21 18 14 15 16 19 12 10 11 11 9 6 6 3 3 1 1
- seed 7 · history 6: 100 31 30 35 47 58 71 65 68 66 69 74 72 69 63 63 53 45 26 23 18 20 19 16 17 15 13 10 11 9 8 8 9 6 4 1 1 1 1

## Patterns the observer found present at the end

### seed 6 · history 1

- none

Deaths by cause: violence 185, starvation 120, thirst 46, age 41, exposure 27, fire 3, birthing 2, predator 1, poison 1

Acts (%): {"rest":12.3,"move":50.9,"gather":7.4,"ingest":5.5,"drink":4.4,"take":2.6,"put":1.3,"affix":1.6,"combine":0.3,"give":0.5,"seize":0.5,"strike":1.7,"signal":7.7,"inscribe":1.8,"mate":0.8,"swap":0.1,"ignite":0.6}

### seed 6 · history 2

- none

Deaths by cause: starvation 166, violence 119, thirst 61, age 37, exposure 11, fire 3, predator 1, poison 1

Acts (%): {"rest":13.7,"move":52.3,"gather":7.2,"ingest":6.1,"drink":5.5,"take":2,"put":0.8,"affix":1.1,"combine":0.1,"give":0.3,"seize":0.9,"strike":0.9,"signal":6.1,"inscribe":1.5,"mate":1,"swap":0,"ignite":0.4}

### seed 6 · history 3

- none

Deaths by cause: violence 213, starvation 198, thirst 107, age 50, exposure 15, fire 7, poison 2, birthing 1, storm 1

Acts (%): {"rest":13,"move":55.4,"gather":5.7,"ingest":4.9,"drink":5.4,"take":2,"put":1.1,"affix":0.9,"combine":0.5,"give":0.3,"seize":0.5,"strike":0.9,"signal":6.6,"inscribe":1.4,"mate":1.3,"swap":0,"ignite":0.2}

### seed 6 · history 4

- none

Deaths by cause: violence 238, starvation 167, thirst 71, age 51, exposure 25, disease 11, fire 5, predator 2, poison 1, birthing 1

Acts (%): {"rest":13.5,"move":55,"gather":6.1,"ingest":5.1,"drink":4.9,"take":2,"put":1.4,"affix":0.7,"combine":0.3,"give":0.4,"seize":0.8,"strike":1.8,"signal":5.3,"inscribe":1.5,"mate":1.3,"swap":0,"ignite":0.1}

### seed 6 · history 5

- **Matter laid down by others is taken less often than one’s own** — Deciding while standing on useful matter, individuals took from it in 23.0% of 178 cases when they had laid the last of it down themselves and 4.5% of 80 when another had (z = 3.6).
- **Techniques in use were built up by successive originators** — Longest line among techniques held by 3 or more: nourishing, sticky compound M80, makeable by 4, 2 stages by 2 originators spanning 0 generations (needed: 3 originators, 2 generations). Below threshold at this measurement; kept until a second confirms it.

Deaths by cause: starvation 172, violence 87, thirst 70, exposure 65, age 38, fire 13, poison 4, disease 4, predator 1, birthing 1

Acts (%): {"rest":24,"move":40.4,"gather":8.5,"ingest":5.7,"drink":6.3,"take":2.6,"put":1.9,"affix":0.9,"combine":1.1,"give":0.4,"seize":0.7,"strike":0.4,"signal":3.6,"inscribe":0.6,"mate":2.5,"swap":0.3,"ignite":0.2}

### seed 6 · history 6

- **A material is accepted in exchange and passed on in exchange** — nourishing, tough plant matter M0: 47% of 15 receipts in exchange were later given onward for something else, 14% expected if what is given were shuffled (z = 3.8); 107 exchanges in the last 2400 ticks.
- **Matter laid down by others is taken less often than one’s own** — Deciding while standing on useful matter, individuals took from it in 19.3% of 70 cases when they had laid the last of it down themselves and 4.7% of 95 when another had (z = 3.0). Below threshold at this measurement; kept until a second confirms it.

Deaths by cause: violence 199, starvation 124, age 48, thirst 39, exposure 17, fire 5, poison 2, predator 1

Acts (%): {"rest":16.1,"move":48.9,"gather":8.5,"ingest":6.7,"drink":8.5,"take":1.3,"put":0.6,"affix":0.7,"combine":0.7,"give":0.5,"seize":1.2,"strike":1.4,"signal":1.9,"inscribe":0.3,"mate":2,"swap":0.6,"ignite":0.3}

### seed 7 · history 1

- none

Deaths by cause: starvation 146, violence 113, thirst 54, age 25, predator 8, exposure 7, poison 3, birthing 2, disease 2, fire 1

Acts (%): {"rest":0,"move":0,"gather":0,"ingest":0,"drink":0,"take":0,"put":0,"affix":0,"combine":0,"give":0,"seize":0,"strike":0,"signal":0,"inscribe":0,"mate":0,"swap":0,"ignite":0}

### seed 7 · history 2

- none

Deaths by cause: starvation 112, violence 107, thirst 42, age 28, predator 8, poison 4, exposure 3, fire 1

Acts (%): {"rest":0,"move":0,"gather":0,"ingest":0,"drink":0,"take":0,"put":0,"affix":0,"combine":0,"give":0,"seize":0,"strike":0,"signal":0,"inscribe":0,"mate":0,"swap":0,"ignite":0}

### seed 7 · history 3

- none

Deaths by cause: starvation 125, violence 84, age 44, thirst 37, predator 9, exposure 7, fire 2, poison 1

Acts (%): {"rest":0,"move":0,"gather":0,"ingest":0,"drink":0,"take":0,"put":0,"affix":0,"combine":0,"give":0,"seize":0,"strike":0,"signal":0,"inscribe":0,"mate":0,"swap":0,"ignite":0}

### seed 7 · history 4

- none

Deaths by cause: starvation 220, violence 104, thirst 51, age 25, predator 6, poison 5, exposure 5, birthing 2, disease 1

Acts (%): {"rest":0,"move":0,"gather":0,"ingest":0,"drink":0,"take":0,"put":0,"affix":0,"combine":0,"give":0,"seize":0,"strike":0,"signal":0,"inscribe":0,"mate":0,"swap":0,"ignite":0}

### seed 7 · history 5

- none

Deaths by cause: starvation 141, violence 113, thirst 55, age 32, predator 7, exposure 7, birthing 2, poison 2, fire 1

Acts (%): {"rest":0,"move":0,"gather":0,"ingest":0,"drink":0,"take":0,"put":0,"affix":0,"combine":0,"give":0,"seize":0,"strike":0,"signal":0,"inscribe":0,"mate":0,"swap":0,"ignite":0}

### seed 7 · history 6

- none

Deaths by cause: starvation 195, violence 110, thirst 42, age 28, predator 9, poison 7, exposure 3, fire 2, disease 2, birthing 1

Acts (%): {"rest":0,"move":0,"gather":0,"ingest":0,"drink":0,"take":0,"put":0,"affix":0,"combine":0,"give":0,"seize":0,"strike":0,"signal":0,"inscribe":0,"mate":0,"swap":0,"ignite":0}
