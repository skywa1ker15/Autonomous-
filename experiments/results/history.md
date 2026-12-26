# Experiment: history

`node experiments/run.ts --name history --seeds 2 --histories 1-6 --years 40 --minutes 8 --parallel 4`

Every run started is listed. "Time limit" means the run was cut off by the clock, not by anything in the world.

| Run | Ended | Year | Population | Peak | Gen. | Births | Materials | Depth | Communities (largest) | Word agreement | Structures |
|---|---|---|---|---|---|---|---|---|---|---|---|
| seed 2 · history 1 | finished | 40 | 222 | 335 | 18 | 2730 | 384 | 10 | 4 (15) | 0.019 | 581 |
| seed 2 · history 2 | finished | 40 | 216 | 278 | 16 | 2497 | 319 | 8 | 4 (22) | 0.006 | 668 |
| seed 2 · history 3 | finished | 40 | 205 | 251 | 16 | 2085 | 266 | 7 | 4 (10) | 0.013 | 762 |
| seed 2 · history 4 | finished | 40 | 159 | 278 | 15 | 2158 | 257 | 7 | 6 (21) | 0.026 | 570 |
| seed 2 · history 5 | finished | 40 | 163 | 239 | 14 | 2462 | 407 | 17 | 1 (5) | 0.018 | 639 |
| seed 2 · history 6 | finished | 40 | 203 | 282 | 15 | 2541 | 234 | 7 | 5 (19) | 0.035 | 852 |

## Population by year

- seed 2 · history 1: 100 35 37 37 47 59 70 85 95 125 149 143 142 150 169 149 143 129 138 145 138 153 160 164 167 180 204 223 226 263 318 269 258 272 329 304 249 224 206 216 222
- seed 2 · history 2: 100 41 48 55 65 69 79 90 98 103 123 133 130 151 165 125 140 160 187 153 160 183 205 218 221 198 209 253 258 195 182 172 145 142 189 252 258 163 148 182 216
- seed 2 · history 3: 100 38 41 49 54 64 76 90 110 120 135 156 110 102 120 142 144 101 105 120 121 139 162 179 136 150 180 211 181 182 194 202 188 192 220 239 216 190 187 198 205
- seed 2 · history 4: 100 33 37 35 43 47 57 63 64 73 78 90 115 129 133 109 116 132 131 103 114 134 163 152 128 130 148 161 162 176 208 200 178 190 221 265 206 171 184 180 159
- seed 2 · history 5: 100 34 41 42 50 59 73 93 114 122 147 145 166 155 146 134 130 140 160 165 153 162 174 198 208 201 207 210 239 209 181 175 153 142 181 210 217 157 155 145 163
- seed 2 · history 6: 100 33 33 37 39 47 53 56 69 76 94 110 130 159 180 166 170 160 163 163 177 208 222 234 260 272 248 254 243 225 201 194 171 163 191 246 240 191 168 185 203

## Patterns the observer found present at the end

### seed 2 · history 1

- **Members of a community keep to different activities** — Between two successive periods 24 adults shifted 24% of their activity from their own earlier mix, but differed by 40% from other members' (z = 6.0 against shuffled identities).
- **Matter laid down by others is taken less often than one’s own** — Deciding while standing on useful matter, individuals took from it in 22.0% of 581 cases when they had laid the last of it down themselves and 5.1% of 556 when another had (z = 8.3).
- **Techniques in use were built up by successive originators** — Longest line among techniques held by 3 or more: fertile, perishable compound M225, makeable by 3, 3 stages by 3 originators spanning 9 generations (needed: 3 originators, 2 generations).

Deaths by cause: violence 910, starvation 655, thirst 644, predator 121, age 96, exposure 88, fire 55, disease 15, birthing 13, poison 11

Acts (%): {"rest":15.9,"move":43.8,"gather":6.3,"ingest":5.2,"drink":8.1,"take":2.6,"put":1.7,"affix":0.8,"combine":0.4,"give":0.7,"seize":1,"strike":1.3,"signal":8.4,"inscribe":1.7,"mate":2,"swap":0.1,"ignite":0.1}

### seed 2 · history 2

- **Members of a community keep to different activities** — Between two successive periods 30 adults shifted 27% of their activity from their own earlier mix, but differed by 45% from other members' (z = 5.8 against shuffled identities).
- **Matter laid down by others is taken less often than one’s own** — Deciding while standing on useful matter, individuals took from it in 17.6% of 711 cases when they had laid the last of it down themselves and 8.9% of 403 when another had (z = 4.0).
- **Techniques in use were built up by successive originators** — Longest line among techniques held by 3 or more: fertile, perishable compound M119, makeable by 4, 2 stages by 2 originators spanning 1 generations (needed: 3 originators, 2 generations). Below threshold at this measurement; kept until a second confirms it.

Deaths by cause: violence 750, starvation 584, thirst 560, age 118, disease 110, predator 95, exposure 74, fire 67, poison 18, birthing 4, storm 1

Acts (%): {"rest":16.5,"move":44.4,"gather":7.5,"ingest":5.9,"drink":6.7,"take":3,"put":1.8,"affix":1.3,"combine":0.3,"give":0.4,"seize":0.9,"strike":0.8,"signal":7.7,"inscribe":0.8,"mate":1.8,"swap":0,"ignite":0.2}

### seed 2 · history 3

- **Members of a community keep to different activities** — Between two successive periods 8 adults shifted 19% of their activity from their own earlier mix, but differed by 29% from other members' (z = 3.7 against shuffled identities).
- **Matter laid down by others is taken less often than one’s own** — Deciding while standing on useful matter, individuals took from it in 23.8% of 498 cases when they had laid the last of it down themselves and 6.8% of 325 when another had (z = 6.3).

Deaths by cause: violence 722, starvation 470, thirst 436, age 129, predator 88, exposure 52, fire 39, disease 26, birthing 9, poison 9

Acts (%): {"rest":14.7,"move":45.1,"gather":7.1,"ingest":5.7,"drink":6.1,"take":2.4,"put":0.9,"affix":1.3,"combine":0.3,"give":0.7,"seize":0.8,"strike":1.1,"signal":10.1,"inscribe":1.4,"mate":1.9,"swap":0.1,"ignite":0.1}

### seed 2 · history 4

- **Members of a community keep to different activities** — Between two successive periods 61 adults shifted 27% of their activity from their own earlier mix, but differed by 40% from other members' (z = 7.8 against shuffled identities).
- **Matter laid down by others is taken less often than one’s own** — Deciding while standing on useful matter, individuals took from it in 25.1% of 391 cases when they had laid the last of it down themselves and 4.7% of 309 when another had (z = 7.3).

Deaths by cause: violence 973, starvation 354, thirst 350, age 103, predator 92, disease 91, exposure 63, fire 52, birthing 11, poison 9, storm 1

Acts (%): {"rest":13.7,"move":45.6,"gather":8.4,"ingest":7,"drink":6.5,"take":2.6,"put":1.4,"affix":1.1,"combine":0.3,"give":0.4,"seize":0.9,"strike":1.4,"signal":7.2,"inscribe":1.2,"mate":2.1,"swap":0,"ignite":0.1}

### seed 2 · history 5

- **Members of a community keep to different activities** — Between two successive periods 37 adults shifted 27% of their activity from their own earlier mix, but differed by 40% from other members' (z = 6.5 against shuffled identities).
- **Matter laid down by others is taken less often than one’s own** — Deciding while standing on useful matter, individuals took from it in 21.3% of 271 cases when they had laid the last of it down themselves and 7.3% of 168 when another had (z = 3.9).
- **Techniques in use were built up by successive originators** — Longest line among techniques held by 3 or more: fertile, heavy compound M139, makeable by 3, 3 stages by 3 originators spanning 3 generations (needed: 3 originators, 2 generations).

Deaths by cause: violence 1066, thirst 585, starvation 373, age 107, disease 83, predator 71, exposure 45, fire 43, birthing 13, poison 12, storm 1

Acts (%): {"rest":15.3,"move":46.2,"gather":8.4,"ingest":6.7,"drink":6.6,"take":2.8,"put":1.4,"affix":1.4,"combine":0.4,"give":0.6,"seize":0.8,"strike":1.3,"signal":4.8,"inscribe":1.2,"mate":1.8,"swap":0.1,"ignite":0.2}

### seed 2 · history 6

- **Members of a community keep to different activities** — Between two successive periods 37 adults shifted 26% of their activity from their own earlier mix, but differed by 41% from other members' (z = 6.9 against shuffled identities).
- **Matter laid down by others is taken less often than one’s own** — Deciding while standing on useful matter, individuals took from it in 21.5% of 530 cases when they had laid the last of it down themselves and 3.0% of 430 when another had (z = 8.4).

Deaths by cause: violence 883, starvation 596, thirst 555, age 140, predator 88, disease 73, exposure 47, fire 44, birthing 6, poison 5, storm 1

Acts (%): {"rest":15.7,"move":44.4,"gather":7.2,"ingest":6,"drink":8.2,"take":2.6,"put":1,"affix":1.4,"combine":0.1,"give":0.6,"seize":0.9,"strike":1,"signal":7.1,"inscribe":1.4,"mate":2,"swap":0.1,"ignite":0.1}
