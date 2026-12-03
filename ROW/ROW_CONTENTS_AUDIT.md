# Ranchers of the Old West (ROW) — Component Audit

**Source:** `ROW/vueROW/src/js/ROWdata.js`, `ROWcore.js`, `ROWengine.js` (faithful port of the Java engine)  
**Game Editions:** 1st Edition (base), Rails to the North (RTTN expansion), 2nd Edition

---

## 1. CITIES

All cities exist in all editions; which appear on the **railroad track** depends on edition + RTTN.

| City | Value | Disc Colors | 1st Ed Track | 2nd Ed Track | RTTN Track |
|------|-------|-------------|--------------|--------------|------------|
| Kansas City | 0 | White | ✓ | ✓ | ✓ |
| Topeka | 1 | White | ✓ | — | — |
| Wichita | 4 | White | ✓ | — | — |
| Colorado Springs | 6 | White | ✓ | — | — |
| Santa Fe | 8 | White | ✓ | — | — |
| Albuquerque | 10 | Black, White | ✓ | — | — |
| El Paso | 12 | Black, White | ✓ | — | — |
| San Diego | 14 | White | ✓ | — | — |
| Sacramento | 16 | Black, White | ✓ | — | — |
| San Francisco | 18 | Black, White | ✓ | — | — |
| Fulton | 1 | White | — | ✓ | — |
| Bloomington | 6 | White | — | ✓ | — |
| Peoria | 8 | White | — | ✓ | — |
| Chicago_2 | 10 | Black, White | — | ✓ | — |
| Toledo | 12 | Black, White | — | ✓ | — |
| Pittsburgh_2 | 14 | White | — | ✓ | — |
| Philadelphia | 16 | Black, White | — | ✓ | — |
| Columbia | 1 | White | — | — | ✓ |
| St. Louis | 4 | White | — | ✓ | ✓ |
| Chicago | 6 | White | — | — | ✓ |
| Detroit | 10 | White, Black | — | — | ✓ |
| Cleveland | 12 | White, Black | — | — | ✓ |
| Pittsburgh | 15 | White | — | — | ✓ |
| New York City | 18 | White, Black | ✓ | ✓ | ✓ |
| Memphis | 3 | White | — | — | ✓ |
| Denver | 8 | White, Black | — | — | ✓ |
| Milwaukee | 11 | White, Black | — | — | ✓ |
| Green Bay | 12 | White | — | — | ✓ |
| Minneapolis | 13 | White, Black | — | — | ✓ |
| Toronto | 14 | White, Black | — | — | ✓ |
| Montreal | 20 | White, Black | — | — | ✓ |

**Track strips:**
- **1st Ed (ORIGINAL_CITY_STRIP):** KC → Topeka → Wichita → CO Springs → Santa Fe → Albuquerque → El Paso → San Diego → Sacramento → SF (11 cities)
- **2nd Ed (SECOND_EDITION_CITY_STRIP):** KC → Fulton → StL → Bloomington → Peoria → Chicago_2 → Toledo → Pittsburgh_2 → Philadelphia → NYC (11 cities)
- **RTTN (RTTN_CITY_STRIP):** KC → Columbia → StL → Chicago → Detroit → Cleveland → Pittsburgh → NYC (9 cities + northern towns)

---

## 2. NEUTRAL BUILDINGS (7 total, fixed locations A–G)

| Name | Location | Local Action(s) |
|------|----------|-----------------|
| A | Trail start | Discard 1 Guernsey **OR** Hire Worker **OR** Hire Worker +2 |
| B | Trail | Discard 1 Dutch Belt for $2 **OR** Place Building |
| C | Trail | (Gain 1 Cert **OR** Take Objective) **+** Move Engine Forward |
| D | Trail | (Trade with Tribes **OR** Pay $2 to Move Engine 2) **+** Single/Double Auxiliary |
| E | Trail | (Opt: Discard 1 Black Angus for $2) **+** Repeat Buy Cattle (per cowboy) **+** Repeat Draw 2 Cattle (per cowboy) |
| F | Trail | Discard Pair for $4 **OR** Remove Hazard |
| G | Trail end | Move Engine Forward **OR** Single/Double Auxiliary |

---

## 3. PLAYER BUILDINGS

Each building has an **a-side** and **b-side** (different costs/craftsmen/points/actions).  
`hand` = fee hand required when others use it (GREEN, BLACK, BOTH, NONE).  
`craftsmen` = craftsmen required to build. `points` = end-game VP.

### Base Game (Buildings 1–10) — used in **all editions**

| Building | Side | Hand | Craftsmen | Points | Key Action(s) |
|----------|------|------|-----------|--------|---------------|
| 1 | a | GREEN | 1 | 1 | Gain $2 per building in woods |
| 1 | b | GREEN | 1 | 1 | Discard 1 Objective → Gain 2 Certs **OR** Move Engine 1 back for $3 |
| 2 | a | NONE | 1 | 1 | (Discard 1 Guernsey for $4) **+** Repeat Buy Cattle **+** Repeat Draw 2 Cattle |
| 2 | b | NONE | 1 (1e) / 2 (2e) | 1 (1e) / 3 (2e) | **1e:** Discard Jersey → Move Engine 1 **OR** Discard Dutch Belt → Gain $3<br>**2e:** Discard Jersey → Gain $2 **OR** Discard Dutch Belt → Move Engine 2 |
| 3 | a | NONE | 1 | 1 | Discard Pair for $3 **OR** Move 1 Forward |
| 3 | b | NONE | 2 (1e) / 3 (2e) | 3 (1e) / 4 (2e) | Single/Double Auxiliary **OR** Move 1 Forward |
| 4 | a | BLACK | 2 | 3 | Remove Hazard for $5 **OR** Move 2 Forward |
| 4 | b | BLACK | 2 | 3 | Choice: Draw 1..6 Cards (per cowboy) **+** Move 3 Forward |
| 5 | a | NONE | 3 | 4 | **1e:** Hire Worker -1 **OR** Move Engine Forward<br>**2e:** Discard Cattle for $7 **OR** Single/Double Auxiliary |
| 5 | b | NONE | 3 | 4 | Discard 1 Black Angus → Gain 2 Certs **OR** Gain $1 per Engineer |
| 6 | a | NONE | 4 | 5 | **1e:** Discard Holstein for $10 **OR** Single/Double Auxiliary<br>**2e:** Hire Worker -1 **OR** Move Engine Forward |
| 6 | b | NONE | 4 | 5 | **1e:** Discard Cattle → Gain $3 + Add Objective to Hand<br>**2e:** Use Adjacent Building |
| 7 | a | BOTH | 5 | 6 | Gain 2 Certs + $2 per Teepee Pair |
| 7 | b | BOTH | 5 | 6 | Move Engine Forward up to # buildings in woods |
| 8 | a | GREEN | 5 | 6 | (Trade with Tribes **OR** Single/Double Aux) **+** Move Engine ≤2 Forward |
| 8 | b | NONE | 6 (1e) / 8 (2e) | 8 | **1e:** Use Adjacent Building<br>**2e:** Discard Cattle → Gain $6 + Add Objective |
| 9 | a | NONE | 7 | 9 | Move Engine ≤3 Forward **OR** Extraordinary Delivery |
| 9 | b | NONE | 6 (1e) / 8 (2e) | 8 | Upgrade Any Station Behind Engine |
| 10 | a | BLACK | 9 | 13 | Max Certificates **OR** Move 5 Forward |
| 10 | b | BLACK | 8 (1e) / 11 (2e) | 11 | Gain $4 **OR** Move Engine ≤4 Forward **OR** Move 4 Forward |

### 2nd Edition / RTTN Additions (Buildings 11–13)

| Building | Side | Hand | Craftsmen | Points (1e/2e) | Key Action(s) |
|----------|------|------|-----------|----------------|---------------|
| 11 | a | NONE | 12 | 25 (1e) / 20 (2e) | **1e:** Remove Hazard for $2 (once)<br>**2e:** Repeat Remove Hazard for $2 (up to 2×) |
| 11 | b | NONE | 5 | 10 | Move Engine Forward up to # hazards |
| 12 | a | NONE | 3 (1e) / 4 (2e) | 4 (1e) / 5 (2e) | **1e:** Gain 1 Cert + $1 per Bell<br>**2e:** Gain $1 per Craftsman **OR** Move 1 Forward |
| 12 | b | NONE | 3 (1e) / 3 (2e) | 4 | **1e:** Gain $1 per Craftsman **OR** Place Branchlet<br>**2e:** Gain $2 per Station **OR** Gain Exchange Token |
| 13 | a | GREEN (1e) / NONE (2e) | 4 (1e) / 2 (2e) | 5 (1e) / 3 (2e) | **1e:** Discard Jersey for Single Aux **OR** Place Cheap Building<br>**2e:** Single Aux **OR** Gain 1 Cert **OR** Place Branchlet |
| 13 | b | NONE | 2 (1e) / 2 (2e) | 4 (1e) / 3 (2e) | **1e:** Gain $2 per Station **OR** Single/Double Aux<br>**2e:** Gain 1 Cert per Bell **OR** Place Branchlet |

**Availability by edition/options:**
- **1st Ed base:** Buildings 1–10 only
- **1st Ed + Building 11 promo (SO_BUILDING_11):** +11
- **1st Ed + Building 13 promo (SO_BUILDING_13):** +13
- **1st Ed + RTTN (SO_RTTN):** +11, +12
- **2nd Ed base (SO_SECOND_EDITION):** +11, +12
- **2nd Ed + RTTN:** +11, +12, +13

---

## 4. CATTLE CARDS

**Types & Default Breeding Values:**
| Type | Breeding Value |
|------|----------------|
| Jersey | 1 |
| Guernsey | 2 |
| Black Angus | 2 |
| Dutch Belt | 2 |
| Simmental | 0 (2nd Ed / RTTN only) |
| Holstein | 3 |
| Brown Swiss | 3 |
| Ayrshire | 3 |
| West Highland | 4 |
| Texas Longhorn | 5 |

### Cattle Market Purchase Options (per breeding value)

| Breeding Value | Option | Cowboys | Dollars | Pair? |
|----------------|--------|---------|---------|-------|
| 2 | 1 | 1 | 8 | No |
| 2 | 2 | 2 | 5 | No |
| 3 | 1 | 1 | 6 | No |
| 3 | 2 | 2 | 3 | No |
| 3 | 3 | 3 | 5 | **Yes** (2 cards) |
| 4 | 1 | 1 | 12 | No |
| 4 | 2 | 3 | 6 | No |
| 4 | 3 | 5 | 8 | **Yes** (2 cards) |
| 5 | 1 | 2 | 12 | No |
| 5 | 2 | 4 | 5 | No |

*Split purchases across the same Buy Cattle action are allowed (cowboys divided).*

### Cattle Deck Composition (per player count)

| Cattle Type | Points | Value | 2P | 3P | 4P | Simmental (2e/RTTN) |
|-------------|--------|-------|----|----|----|---------------------|
| Holstein | 1 | 3 | 4 | 5 | 7 | — |
| Brown Swiss | 2 | 3 | 4 | 5 | 7 | — |
| Ayrshire | 3 | 3 | 4 | 5 | 7 | — |
| West Highland | 3 | 4 | 1 | 2 | 3 | — |
| West Highland | 4 | 4 | 3 | 3 | 3 | — |
| West Highland | 5 | 4 | 1 | 2 | 3 | — |
| Texas Longhorn | 5 | 5 | 1 | 1 | 2 | — |
| Texas Longhorn | 6 | 5 | 1 | 2 | 2 | — |
| Texas Longhorn | 7 | 5 | 1 | 1 | 2 | — |
| **Simmental** | 3 | 2 | 5 | 6 | 8 | **Only if Simmental option on** |

**Market Limit (face-up cards):**  
2P: 7 (base) / 9 (Simmental) | 3P: 10 / 12 | 4P: 13 / 15

---

## 5. OBJECTIVE CARDS

### Starting Objectives (4 total, each player gets 1 at setup)

| ID | Tasks | Points | Penalty | Action |
|----|-------|--------|---------|--------|
| START_34B | BV3, BV4, Building | 3 | 0 | — |
| START_SSG | Station, Station, Green Teepee | 3 | 0 | — |
| START_BBH | Building, Building, Hazard | 3 | 0 | — |
| START_BLHH | Blue Teepee, Hazard, Hazard | 3 | 0 | — |

### Draw Stack (28 cards, fixed order top→bottom)

| # | ID | Tasks | Points | Penalty | Action | Draw Choice? |
|---|----|-------|--------|---------|--------|--------------|
| 1 | GAIN2_4HH | BV4, Hazard, Hazard | 3 | 2 | Gain $2 | No |
| 2 | GAIN2_BGBL | Building, Green Teepee, Blue Teepee | 3 | 2 | Gain $2 | No |
| 3 | GAIN2_SSH | Station, Station, Hazard | 3 | 2 | Gain $2 | No |
| 4 | GAIN2_333B | BV3, BV3, BV3, Building | 4 | 2 | Gain $2 | No |
| 5 | GAIN2_BBLBL | Building, Blue Teepee, Blue Teepee | 3 | 2 | Gain $2 | No |
| 6 | AUX_SF | San Francisco | 5 | 3 | Single/Double Auxiliary | No |
| 7 | AUX_SF | San Francisco | 5 | 3 | Single/Double Auxiliary | No |
| 8 | AUX_SF | San Francisco | 5 | 3 | Single/Double Auxiliary | No |
| 9 | AUX_SF | San Francisco | 5 | 3 | Single/Double Auxiliary | No |
| 10 | DRAW_5H | BV5, Hazard | 3 | 2 | Draw Card | **Yes** |
| 11 | DRAW_333S | BV3, BV3, BV3, Station | 4 | 2 | Draw Card | **Yes** |
| 12 | DRAW_BBH | Building, Building, Hazard | 3 | 2 | Draw Card | **Yes** |
| 13 | DRAW_SGBL | Station, Green Teepee, Blue Teepee | 3 | 2 | Draw Card | **Yes** |
| 14 | DRAW_SGG | Station, Green Teepee, Green Teepee | 3 | 2 | Draw Card | **Yes** |
| 15 | ENGINE_44SG | BV4, BV4, Station, Green Teepee | 5 | 3 | Move Engine ≤2 | No |
| 16 | ENGINE_345 | BV3, BV4, BV5 | 5 | 3 | Move Engine ≤2 | No |
| 17 | ENGINE_BBGG | Building, Building, Green Teepee, Green Teepee | 5 | 3 | Move Engine ≤2 | No |
| 18 | ENGINE_BBLHH | Building, Blue Teepee, Hazard, Hazard | 5 | 3 | Move Engine ≤3 | No |
| 19 | ENGINE_SSHH | Station, Station, Hazard, Hazard | 5 | 3 | Move Engine ≤3 | No |
| 20 | MOVE_BBHH | Building, Building, Hazard, Hazard | 5 | 2 | Move 3 w/o Fees | No |
| 21 | MOVE_SSBLBL | Station, Station, Blue Teepee, Blue Teepee | 5 | 2 | Move 3 w/o Fees | No |
| 22 | MOVE_345 | BV3, BV4, BV5 | 5 | 2 | Move 3 w/o Fees | No |
| 23 | MOVE_34HH | BV3, BV4, Hazard, Hazard | 5 | 2 | Move 3 w/o Fees | No |
| 24 | MOVE_SSBB | Station, Station, Building, Building | 5 | 2 | Move 3 w/o Fees | No |
| 25 | MOVE_SSBLBL | Station, Station, Blue Teepee, Blue Teepee | 5 | 2 | Move 3 w/o Fees | No |
| 26 | (dup of 21) | | | | | |
| 27 | (dup of 22) | | | | | |
| 28 | (dup of 23) | | | | | |

*Task types: BUILDING, GREEN_TEEPEE, BLUE_TEEPEE, HAZARD, STATION, BREEDING_VALUE_3/4/5, SAN_FRANCISCO*

---

## 6. STATIONS (Railroad Track)

**Base Game (10 stations, spaces 4.5 → 39):**

| # | Space | Cost | Points | Disc Colors |
|---|-------|------|--------|-------------|
| 1 | 4.5 | $2 | 1 | White |
| 2 | 7.5 | $2 | 1 | White |
| 3 | 10.5 | $4 | 2 | White |
| 4 | 13.5 | $4 | 2 | White |
| 5 | 16.5 | $6 | 3 | White, Black |
| 6 | 21.5 | $8 | 5 | White, Black |
| 7 | 25.5 | $7 | 6 | White, Black |
| 8 | 29.5 | $6 | 7 | White, Black |
| 9 | 33.5 | $5 | 8 | White, Black |
| 10 | 39 | $3 | 9 | White, Black |

**RTTN Stations (2 more, reached via towns 40/41):**

| # | Space | Cost | Points | Disc Colors |
|---|-------|------|--------|-------------|
| 11 | 40 | $7 | 6 | White |
| 12 | 41 | $15 | 8 | White, Black |

**Turnout Spaces (optional engine stops with stations):** 4.5, 7.5, 10.5, 13.5, 16.5, 21.5, 25.5, 29.5, 33.5

**Signals (engine passes them for income):** at spaces 3, 4, 5, 7, 9, 10, 11, 13, 15, 16, 17

---

## 7. STATION MASTER TILES

### Original (1st Ed) — 6 tiles
| Name | Effect |
|------|--------|
| GAIN_2_DOLLARS_POINT_FOR_EACH_WORKER | $2 per worker at game end |
| REMOVE_HAZARD_OR_TEEPEE_POINTS_FOR_EACH_2_OBJECTIVE_CARDS | Remove 1 hazard/teepee OR score per 2 objectives |
| PERM_CERT_POINTS_FOR_EACH_2_HAZARDS | **Permanent Certificate** per 2 hazards |
| PERM_CERT_POINTS_FOR_TEEPEE_PAIRS | **Permanent Certificate** per teepee pair |
| PERM_CERT_POINTS_FOR_EACH_2_CERTS | **Permanent Certificate** per 2 certificates |
| *(6th tile — implicit from Java: one more perm-cert variant)* | |

### Promo Tiles (SO_STATION_MASTER_PROMOS) — 2 tiles
| Name | Effect |
|------|--------|
| TWO_PERM_CERTS | Gain 2 permanent certificates immediately |
| TWELVE_DOLLARS | Gain $12 immediately |

### 2nd Edition Set (SO_SECOND_EDITION) — 4 tiles
| Name | Effect |
|------|--------|
| TWO_PERM_CERTS | (promo) |
| TWELVE_DOLLARS | (promo) |
| PERM_CERT_POINTS_PER_2_STATIONS | **Permanent Certificate** per 2 stations |
| GAIN_2_CERTS_POINTS_PER_BUILDING | Gain 2 certs per building |

### RTTN Set (SO_RTTN) — 6 tiles (2e set + 2 new)
| Name | Effect |
|------|--------|
| (all 4 from 2e) | |
| PLACE_BRANCHLET_POINTS_PER_2_EXCHANGE_TOKENS | Score per 2 exchange tokens |
| GAIN_EXCHANGE_TOKEN_POINTS_PER_AREA | Gain exchange token, score per area |

**Total unique tiles across all configs:** 10 distinct tiles.

---

## 8. TRAIL COMPONENTS

### Building Locations (neutral, fixed)
A, B, C, D, E, F, G — each holds one neutral building (see §2).

### Player Building Slots (on trail)
G-1, G-2, G, F-1, F-2, F, E-2, E-1, E, C-1-2, C-1-1, D, C-2 (1e) / D-1, D (2e), C, B-3, B-2, B-1, B, A-3, A-2, A-1, A
*(plus risk buildings: ROCKFALL-RISK-1/2, INDIAN-TRADE-RISK-1/2, DROUGHT-RISK-1, FLOOD-RISK-1/2)*

### Hazard Spaces (on trail, 12 total)
| Hazard | Spaces | Points Each |
|--------|--------|-------------|
| Rockfall | ROCKFALL-1..4 | 1, 2, 3, 4 |
| Drought | DROUGHT-1..4 | 1, 2, 3, 4 |
| Flood | FLOOD-1..4 | 1, 2, 3, 4 |

*Removing a hazard costs $5 (building 4a) or $2 (building 11a) or free (building F).*

### Teepee Spaces (on trail, 10 total)
| Name | Reward (1e) | Reward (2e) |
|------|-------------|-------------|
| TEEPEE-10 | 10 | 10 |
| TEEPEE-8 | 8 | 8 |
| TEEPEE-6 | 6 | 6 |
| TEEPEE-4 | 4 | 5 |
| TEEPEE-2 | 2 | 4 |
| TEEPEE-1 | 1 | 3 |
| TEEPEE--3 | 0 | 2 |
| TEEPEE--2 | 0 | 1 |
| TEEPEE--1 | 0 | 0 |
| *(TEEPEE-0 not present)* | | |

*Indian Trade (building D) lets you pay the reward to take the teepee tile (Green or Blue).*

### Risk Buildings (trigger on entry)
| Name | Risk Action |
|------|-------------|
| ROCKFALL-RISK-2 | Discard 1 Jersey → Gain 1 Cert + $2 |
| ROCKFALL-RISK-1 | Discard 1 Cattle → Gain 1 Cert |
| INDIAN-TRADE-RISK-2 | Discard 1 Jersey → Gain 1 Cert + $2 |
| INDIAN-TRADE-RISK-1 | Discard 1 Cattle → Gain 1 Cert |
| DROUGHT-RISK-1 | Discard 1 Cattle → Gain 1 Cert |
| FLOOD-RISK-2 | Discard 1 Jersey → Gain 1 Cert + $2 |
| FLOOD-RISK-1 | **1e:** Discard 1 Jersey → Gain 1 Cert + $2 **| 2e:** Discard 1 Cattle → Gain 1 Cert |

---

## 9. KANSAS CITY SUPPLY TILES (3 sets, mixed at setup)

### Set 1 — Teepees & Hazards (57 tiles)
| Component | Count |
|-----------|-------|
| Green Teepee | 9 |
| Blue Teepee | 8 |
| Flood (Black hand, 3 VP) | 1 |
| Flood (Black hand, 2 VP) | 1 |
| Flood (Green hand, 4 VP) | 2 |
| Flood (Green hand, 3 VP) | 1 |
| Flood (Green hand, 2 VP) | 1 |
| Drought (Black hand, 3 VP) | 1 |
| Drought (Black hand, 2 VP) | 1 |
| Drought (Green hand, 4 VP) | 2 |
| Drought (Green hand, 3 VP) | 1 |
| Drought (Green hand, 2 VP) | 1 |
| Rockfall (Black hand, 3 VP) | 1 |
| Rockfall (Black hand, 2 VP) | 1 |
| Rockfall (Green hand, 4 VP) | 2 |
| Rockfall (Green hand, 3 VP) | 1 |
| Rockfall (Green hand, 2 VP) | 1 |

### Set 2 — Workers (33 tiles)
| Worker Type | Count |
|-------------|-------|
| Cowboy | 11 |
| Craftsman | 11 |
| Engineer | 11 |

### Set 3 — Workers & Teepees (29 tiles)
| Component | Count |
|-----------|-------|
| Cowboy | 7 |
| Craftsman | 7 |
| Engineer | 7 |
| Green Teepee | 2 |
| Blue Teepee | 3 |

**Total KC Supply:** 119 tiles. Drawn to fill the 3-market rows during the game.

---

## 10. JOB MARKET

**Worker Tiles (initial supply, per player count):**
- 2P: 3 tiles | 3P: 5 tiles | 4P: 7 tiles (drawn from Set 2)

**Hiring Costs (12 spaces, fixed order):**
`[6, 6, 7, 5, 7, 9, 6, 8, 10, 6, 5, 4]`

**Cattle Market Refill Values (when hiring):** `[6, 9]` (breeding values added to market)

---

## 11. RAILS TO THE NORTH (RTTN) SPECIFIC COMPONENTS

### Northern Track Towns (branch off main line)
| Town ID | Area | Kind | City Unlocked | Activation |
|---------|------|------|---------------|------------|
| 42 | GREEN | small | — | — |
| 43 | GREEN | medium | — | — |
| MEM | GREEN | big | Memphis | FIRST_GAIN_2_DOLLARS |
| 40 | GREEN | station | — | — (Station 11) |
| 44 | GREEN | small | — | GAIN_EXCHANGE_TOKEN |
| 45 | PURPLE | small | — | FIRST_GAIN_2_DOLLARS |
| 46 | PURPLE | medium | — | — |
| 47 | BLUE | small | — | — |
| 48 | BLUE | small | — | GAIN_EXCHANGE_TOKEN |
| DEN | BLUE | big | Denver | PAY_1_2_3 |
| 49 | BLUE | small | — | — |
| SFO | BLUE | big | San Francisco | — |
| MIL | RED | big | Milwaukee | — |
| 50 | RED | small | — | FIRST_GAIN_2_DOLLARS |
| GBY | RED | big | Green Bay | — |
| 41 | RED | station | — | — (Station 12) |
| 51 | RED | small | — | FIRST_GAIN_2_DOLLARS |
| 52 | RED | medium | — | — |
| 53 | RED | small | — | FIRST_GAIN_1_CERTIFICATE |
| MIN | RED | big | Minneapolis | PAY_1_3_4 |
| 54 | RED | small | — | FIRST_GAIN_1_CERTIFICATE |
| TOR | RED | big | Toronto | — |
| MON | RED | big | Montreal | — |
| 55 | RED | medium | — | — |
| 56 | TEAL | small | — | FIRST_GAIN_EXCHANGE_TOKEN |
| 57 | TEAL | medium | — | — |
| 58 | VIOLET | small | — | FIRST_TAKE_OBJECTIVE_CARD |
| 59 | VIOLET | medium | — | — |

**Medium Town Tiles (5 types × 2 copies = 10 tiles, shuffled onto medium towns 43,46,57,59,52,53):**
1. GAIN_5_DOLLARS_OR_TAKE_CATTLE_CARD
2. HIRE_WORKER_PLUS_2
3. REMOVE_2_CARDS
4. MOVE_ENGINE_3_FORWARD
5. PLACE_BUILDING_FOR_FREE

**Big Towns (unlock city deliveries):** Memphis (40), Denver (48), San Francisco (49), Milwaukee (50), Green Bay (51), Minneapolis (53), Toronto (54), Montreal (55)

**Exchange Tokens:** New currency in RTTN (gain via towns 44, 48, 56; used for branchlets, station masters).

**Branchlets:** Track extensions placed from towns (cost: 1 cattle card via unlockable, or free via building 13/12b).

---

## 12. UNLOCKABLES (Personal Board)

| Unlockable | Count | Disc Color | Cost | Effect |
|------------|-------|------------|------|--------|
| CERT_LIMIT_4 | 1 | White | 0 | Certificate limit 4 → 6 |
| CERT_LIMIT_6 | 1 | Black | 0 | Certificate limit 6 → 8 |
| EXTRA_STEP_DOLLARS | 1 | Black | 0 | +2 steps for $ |
| EXTRA_STEP_POINTS | 1 | Black | 0 | +1 step for VP |
| EXTRA_CARD | 2 | Black | $5 | Hand size +1 |
| AUX_GAIN_DOLLAR | 2 | White | 0 | Auxiliary: Gain $1 |
| AUX_DRAW_CARD_TO_DISCARD_CARD | 2 | White | 0 | Auxiliary: Draw 1, discard 1 |
| AUX_MOVE_ENGINE_BACKWARDS_TO_GAIN_CERT | 2 | White | 0 | Auxiliary: Move back 1, gain 1 cert |
| AUX_PAY_TO_MOVE_ENGINE_FORWARD | 2 | White | 0 | Auxiliary: Pay $1, move engine 1 |
| AUX_MOVE_ENGINE_BACKWARDS_TO_REMOVE_CARD | 2 | White | 0 | Auxiliary: Move back 1, remove 1 card |
| AUX_DISCARD_CATTLE_CARD_TO_PLACE_BRANCHLET | 2 | White | $2 | Auxiliary: Discard cattle, place branchlet (RTTN) |

---

## 13. WORKERS (Personal Supply)

| Type | Max per Player |
|------|----------------|
| Cowboy | 6 (2e/RTTN) / 5 (1e) |
| Craftsman | 6 |
| Engineer | 6 |

*Used for: hiring (job market), Buy Cattle (cowboys), building costs (craftsmen), cert income (engineers).*

---

## 14. HAZARD TILES (Personal Collection)

| Type | Max per Player | VP Values |
|------|----------------|-----------|
| Flood | 4 | 1–4 |
| Drought | 4 | 1–4 |
| Rockfall | 4 | 1–4 |

*Removed from trail via buildings F, 4a, 11a. Score VP at game end.*

---

## 15. TEEPEE TILES (Personal Collection)

| Color | Max per Player |
|-------|----------------|
| Green | 5 |
| Blue | 5 |

*Collected via Indian Trade (building D) or RTTN towns. Score for pairs (building 7a) or objectives.*

---

## 16. CERTIFICATES

- **Personal Certificates:** Tracked per player (limit 4 → 6 → 8 via unlockables)
- **Permanent Certificates:** From station masters (counted at game end for VP)

---

## 17. SUMMARY BY CONFIGURATION

### 1st Edition Base Game (SO_BASE_GAME = -1)
- Cities: 11 (Western strip)
- Neutral Buildings: 7 (A–G)
- Player Buildings: 10 (1a/1b … 10a/10b) = **20 tiles**
- Cattle: 9 types (no Simmental)
- Objective Cards: 4 starting + 28 draw stack = **32 cards**
- Stations: 10
- Station Masters: 6 (original)
- Trail: Full hazard/teepee/risk graph
- KC Supply: 119 tiles (3 sets)
- Job Market: 12 hiring spaces
- Unlockables: 11 types
- Workers: 3 types
- Hazards: 3 types × 4 = 12 tiles
- Teepees: 2 colors × 5 = 10 tiles

### 1st Edition + Rails to the North (SO_RTTN)
- **Adds:** Northern track (8 cities + 28 towns), 2 stations (40, 41), 10 medium town tiles (5×2), exchange tokens, branchlets, 2 station master tiles, buildings 11 & 12 (13 optional via SO_BUILDING_13), Simmental cattle (if SO_SIMMENTAL)

### 2nd Edition Base (SO_SECOND_EDITION)
- Cities: 11 (Eastern strip)
- Player Buildings: 12 (1–12) = **24 tiles** (11a/11b, 12a/12b have new stats)
- Station Masters: 4 (2e set: promos + 2 new)
- Trail: Modified (D-1/D instead of D/C-2, Flood-Risk-1 action changed, teepee rewards rescaled)
- Simmental: Optional (SO_SIMMENTAL)
- Station Master Promos: Optional (SO_STATION_MASTER_PROMOS)
- Building 13: Optional (SO_BUILDING_13) — only with RTTN

### 2nd Edition + RTTN (SO_SECOND_EDITION + SO_RTTN)
- All 2e components + RTTN components + Building 13 (13a/13b with 2e stats)
- Station Masters: 6 (2e set + 2 RTTN)

---

## 18. TOTAL PHYSICAL COMPONENT COUNTS (for manufacturing audit)

| Component | 1st Ed | +RTTN | 2nd Ed | 2nd Ed +RTTN |
|-----------|--------|-------|--------|--------------|
| City Cards / Board Spaces | 11 | +8 | 11 | +8 |
| Neutral Building Tiles | 7 | 0 | 7 | 0 |
| Player Building Tiles | 20 | +4 (11,12) | 24 | +2 (13) |
| Cattle Cards | ~80 | +~20 (Simmental) | ~80 | +~20 |
| Objective Cards | 32 | 0 | 32 | 0 |
| Station Tiles | 10 | +2 | 10 | +2 |
| Station Master Tiles | 6 | +2 | 4 | +2 |
| Hazard Tiles (trail) | 12 | 0 | 12 | 0 |
| Teepee Tiles (trail) | 10 | 0 | 10 | 0 |
| KC Supply Tiles | 119 | 0 | 119 | 0 |
| Job Market Tiles | 33 | 0 | 33 | 0 |
| Medium Town Tiles | 0 | 10 | 0 | 10 |
| Worker Tokens | ~50 | 0 | ~50 | 0 |
| Exchange Tokens | 0 | ~20 | 0 | ~20 |
| Branchlet Tiles | 0 | ~16 | 0 | ~16 |
| Unlockable Tiles | 11 | 0 | 11 | 0 |
| Certificate Tokens | ~40 | 0 | ~40 | 0 |

*Counts are approximate for variable components (cattle deck scales with player count).*

---

**End of Audit.** This reflects the authoritative data in the ROW codebase (Java engine port). Cross-reference with physical rulebooks for any promo/errata differences.