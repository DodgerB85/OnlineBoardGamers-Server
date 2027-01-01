# Napoleon's Triumph - Rules Reference

**Source:** NT_Annotated_Rules_v1.4.pdf + QuickReferencepage1-3.jpg  
**Location:** `/NTR/RULES.md` (this file)

---

## Table of Contents
1. [Game Overview](#game-overview)
2. [Components & Unit Types](#components--unit-types)
3. [Map & Locales](#map--locales)
4. [Approaches & Movement](#approaches--movement)
5. [Commands & Command Limits](#commands--command-limits)
6. [Road Movement](#road-movement)
7. [Reinforcements](#reinforcements)
8. [Attacks](#attacks)
9. [Attack Procedure (Step-by-Step)](#attack-procedure-step-by-step)
10. [Retreats](#retreats)
11. [Morale](#morale)
12. [Night Round](#night-round)
13. [Elite Units](#elite-units)
14. [Winning the Game](#winning-the-game)
15. [Optional Rules](#optional-rules)
16. [Team Play](#team-play)
17. [Quick Reference Summary](#quick-reference-summary)

---

## Game Overview

**Napoleon's Triumph** simulates the Battle of Austerlitz (December 1-2, 1805).  
- **2 players** (Allied vs French), up to **8 players** with Team Play  
- **10 rounds** in the 2 Dec scenario; **21 rounds** in 1 Dec (10 per day plus one Night round)  
- **Decisive Victory:** Demoralize enemy army (morale reaches 0)  
- **Marginal Victory:** Control objective locales after the last round

### Scenarios
| Scenario | Date | Description |
|----------|------|-------------|
| **dec_01** | 1 Dec 1805 | Historical Allied advance; the Allies choose two corps to start in play, the others enter as reinforcements (rulebook p4) |
| **dec_02** | 2 Dec 1805 | Main scenario; all nine Allied corps start in play (rulebook p4) |

---

## Components & Unit Types

### Unit Types
| Type | Strength | Special Rules |
|------|----------|---------------|
| **Commander** | 0 | Required for Corps Moves; provides command points |
| **Infantry** | 1-3 | Standard foot units |
| **Guard Infantry** | 3 | Elite; 4 morale penalty first commitment; cannot pair with non-Guard in attacks/counter-attacks |
| **Cavalry** | 1-3 | High mobility; 2 morale penalty first commitment (heavy cav = 3-strength); can counter-attack regardless of the initial result, but not across an obstructed defense approach |
| **Artillery** | 1 | Operates from approaches; cannot lead Corps Move attacks; bombardment doesn't force retreat |

### Unit States
- **Face-down (hidden):** Strength concealed from opponent (Fog of War)
- **Face-up (revealed):** Strength visible; turned face-up when leading attack/defense/counter-attack
- **Reserve:** In locale center, not blocking approaches
- **Blocking Approach:** Occupying an approach, controlling that path

### Corps
Units grouped under a Commander. Corps Move activates all units in corps simultaneously.

**Allied Corps (9):** all nine are in play at the start of 2 Dec; in 1 Dec the Allies choose two to start, the rest enter as reinforcements (rulebook p4, p5)

**French Corps (8 total):**
- **On-map at start (6):** every French corps except Bernadotte's and Davout's (rulebook p5)
- **Reinforcements (2):** Bernadotte's and Davout's corps — enter per Time Track

---

## Map & Locales

### Locale Properties
- **Terrain:** Clear, Rough, Wooded, Hill, Town, Fort, Stream, River
- **Capacity:** Max units (varies by locale)
- **Objective:** Starred locales (red, black, green, blue) for marginal victory
- **Deployment Zones:** Allied (North/Center/South), French (West/Center/East)
- **Reserve Area:** Center of locale
- **Approach Sides:** Each approach has two sides (attacker/defender side)

### Key Locales
- **Pratze Berg** (Hill, black objective) - Central high ground
- **Zuran Berg** (Hill, blue objective)
- **Stare Vinohradi** (red objective)
- **Santon** (Hill) - French left flank; not an objective
- **Telnitz / Sokolnitz** - Southern towns; not objectives

Austerlitz itself is not an objective.

---

## Approaches & Movement

### Approach Types
| Type | Width | Terrain Examples |
|------|-------|------------------|
| **Wide** | two pieces (up to 2 leading units) | Clear, Rough, Wooded, Stream, Road |
| **Narrow** | one piece (1 leading unit) | Clear, Rough, Wooded, Stream, River, Road |

The locale capacity limit covers the whole locale; approaches and the reserve have no sub-limits (rulebook section 4).

### Terrain Penalties (Obstruction)
- **Infantry** leading an attack: -1 when the defenders block the defense approach
- **Printed penalty** (infantry/cavalry/artillery symbol) matching the attack leading units: -1, only when the defenders block the defense approach (artillery penalty only if the approach is occupied)
- **Obstructed** is not a -1: cavalry cannot lead an attack, lead a defense or counter-attack if the defense approach is obstructed (cavalry may still feint, or attack with other units leading). A Guard Attack cannot be declared if the attack approach is obstructed (rulebook p13, p23)

### Movement Basics
- **Normal Move:** 1 locale per turn (into reserve or blocking approach)
- **From Reserve:** Can move to any adjacent approach or adjacent locale's reserve
- **From Blocking Approach:** Can move to reserve in current locale OR reserve in adjacent locale across blocked approach
- **Into Enemy Locale:** = Attack (see Attacks)
- **Impassable Approaches:** Cannot cross

### Road Movement
- **Start/End:** Must start in reserve, end in reserve (unless all cavalry)
- **Main Road:** Up to 3 locales
- **Local Road:** Up to 2 locales
- **Mixed:** Up to 2 locales
- **Road Congestion Rules (corps with 2+ units):**
  1. Cannot enter locale if reserve contains units that moved there earlier this turn
  2. After corps enters, no other units can move into/through that reserve this turn
  3. Must stop if adjacent locale has enemy corps (2+ units)
- **Cavalry by Road:** Can end blocking approach (must be crossed by same road)
- **Cavalry Attack by Road:** Must be feint; can continue if defender retreated

---

## Commands & Command Limits

### Command Types
| Command | Cost | Description |
|---------|------|-------------|
| **Corps Move** | 1 Corps Command | Move all units in a corps (must have Commander) |
| **Detach Move** | 1 Corps Command | Detach unit(s) from corps and move them; **cannot use road movement** |
| **Attach** | 1 Corps Command | Attach detached unit to corps; **not a move command** (unit can move then attach same turn) |
| **Unit Move** | 1 Independent Command | Move single detached unit; can use road movement |

### Command Limits (per turn)
| Side | Corps Commands | Independent Commands |
|------|----------------|---------------------|
| **Allied** | 5 | 3 |
| **French** | Unlimited (1 per commander) | 4 |

*With Team Play: limits are shared by team (senior players use first)*

### Combined Attacks
- **2+ Corps Moves** may combine if corps start in same position and attack across same approach
- **2 Unit Moves** may combine if both units are artillery blocking same attack approach
- Each command in a combined move still counts separately against command limits

### Detachment Limits
- The rulebook sets no per-game detachment limit. At set-up the French may detach up to six units from on-map commanders (optional, within two locales, not in or adjacent to a red/green/black objective locale; rulebook p5). After set-up detaching costs commands (Detach Move, Unit Move).

---

## Reinforcements

### French Reinforcements
- Enter on **blue entry locales** per Time Track
- If time < scenario start: eligible from Round 1
- **Optional:** Player may delay entry (makes marginal victory easier if none enter)
- **Double Move:** French reinforcements get **2 commands on entry turn** (2nd after 1st completes; need not be consecutive)
- **French Fixed Battery:** Selected by French CinC at setup (Step 9); is turned face-up; if it is in reserve it must be repositioned to block an approach in its set-up locale; may not move during game

### Allied Reinforcements (1 Dec scenario)
- Enter on **red entry locales** from Round 1

### Entry Rules
- Must use **road movement** to enter
- Cannot use **enemy-occupied** entry locale
- Require **commands** (Corps Move or Unit Move)
- Different pieces may use different entry locales

---

## Attacks

### Attack Concepts
- **Attack Command:** The move command causing the attack
- **Defense Locale:** Target enemy-occupied locale
- **Attack Locale:** Origin locale
- **Defense Approach:** Defender's side of approached crossed
- **Attack Approach:** Attacker's side of same approach
- **Defense Reserve:** Reserve area of defense locale
- **Attack Reserve:** Reserve area of attack locale

### Attack Flexibility
- Attacker can use **subset** of units in attack locale
- Sequential attacks from multiple approaches are key
- Units can feint, attack from reserve, counter-attack without moving

---

## Attack Procedure (Step-by-Step)

### Step 0: Combined Attacks (Before Step 1)
- **2+ Corps Moves** may combine if corps start in same position and attack across same approach
- **2 Unit Moves** may combine if both units are artillery blocking same attack approach
- Each command in a combined move still counts separately against command limits

### Step 1: Attack Declaration (Attacker)
- Name **attack approach** only (not which units)
- **Guard Attack Option:** Declare if Guard Infantry present; reveal one Guard unit (face-up then down); cannot be a feint; Guard must lead; not allowed if the attack approach is obstructed

### Step 2: Retreat Option (Defender)
- **Defend:** Name defending pieces (all pieces blocking defense approach MUST be named)
- **Retreat:** If no defending pieces named (see Retreats)
- **Restrictions on Defending Pieces:**
  - Blocking defense approach → all must be named
  - Reserve pieces cannot be named if approach is blocked
  - Max 1 detached unit from reserve
  - Commander cannot be sole defending piece
  - Cannot name pieces already used to defend another approach this turn
  - Cannot name pieces that retreated *after combat* this turn

### Step 3: Feint Option (Attacker)
- May declare **feint** (mandatory if attack by cavalry road move)
- If feint: attacker makes declaration but pieces stay in attack locale (or in place if started blocking approach)
- Defender may advance reserve pieces to block defense approach (at least 1)
- **Ends attack** - remaining steps ignored

### Step 4: Defense Declaration (Defender)
- Name **Defense Leading Units** (from defending pieces named in Step 2)
- **Wide Approach:** 0, 1, or 2 units
- **Narrow Approach:** 0 or 1 unit
- Reserve units can pair only if same type & same corps
- A unit **in reserve** with strength 1 cannot lead a defense (so reserve artillery may not); a strength-1 unit blocking the approach may
- Leading units turned **face-up**

### Step 5: Attack Declaration (Attacker)
- Name **attack command(s)**, **attack width** (wide/narrow for wide approach), **Attack Leading Units**
- If narrow attack vs 2 defense leads: attacker chooses which to attack (other turned face-down, can counter-attack)
- **Restrictions on Attack Leading Units:**
  - From attacking pieces
  - Wide: 0-2 units; Narrow: 0-1 unit
  - Cannot pair unless same type
  - Strength-1 infantry/cavalry cannot lead
  - **Corps Move attack cannot be led by Artillery**
  - Artillery cannot lead from reserve (must block attack approach)
  - **Artillery cannot lead two turns in a row unless hill→non-hill**

### Step 6: Initial Result (IR)
```
IR = (Attacker lead strength) 
   - (Defender lead strength) 
   - (1 if infantry attacking & defenders blocking)
   - (Terrain penalty if defenders blocking & matches attack type)
```
- **Artillery attack:** Skip defender lead subtraction; go to Step 8

**Initial Winner:**
- IR > 0 → Attacker wins
- IR < 0 → Defender wins
- IR = 0 → Defender wins if blocking; else side with more named units wins (French win ties)

### Step 7: Counter-Attack (Defender) — *Not vs Artillery*
- Name 1-2 counter-attacking units (from Step 2 defending pieces, not leading units)
- Two only if same type & same corps
- **Infantry:** Only if attacker won IR
- **Cavalry:** Regardless of the IR, but not if the defense approach is obstructed
- **Artillery:** Never
- Each counter-attacking unit takes **immediate 1-strength loss**
- Units turned face-up

### Step 8: Final Result (FR)
```
FR = IR - (sum of counter-attacking unit strengths)
```
Same winner determination as IR

### Step 9: Attacker Losses (Not vs Artillery)
```
Losses = (# defender lead units) + (|FR| if FR < 0)
```
**Applied to:**
1. Leading units (evenly; defender chooses odd)
2. Other named attacking units (attacker chooses)
3. Excess ignored

### Step 10: Defender Losses
```
Losses = (# attacker lead cav/inf) + (FR if FR > 0) - (1 per defender lead artillery)
```
**Applied to:**
1. Leading infantry/cavalry (evenly; attacker chooses odd)
2. Counter-attacking units (evenly; attacker chooses odd)
3. Other named defending units (defender chooses)

### Step 11: Completion
| Outcome | Result |
|---------|--------|
| **Artillery-led** | All pieces stay in place; defender doesn't retreat; attacker may make 2nd attack (non-artillery) same approach same turn with different units |
| **Attacker wins (non-artillery)** | All defender pieces retreat; attacker moves all named pieces into defense reserve |
| **Defender wins** | Attacker's blocking pieces withdraw to attack reserve; all attacking units are detached except 1 per corps; defender may advance reserve pieces to block approach |

**Post-Attack:**
- All face-up units turned face-down
- Attacking pieces that stayed in attack locale = expended, cannot move again this turn
- Cavalry by road may continue if defender retreated

---

## Retreats

### When
- Defender names no defending pieces (retreat before combat, same retreat losses) or loses the attack
- All defender pieces in locale must retreat

### Retreat Losses (Defender only)
| Unit/Position | Loss |
|---------------|------|
| **Artillery** | Eliminated |
| **Non-defense approach (narrow)** | 1 str from inf/cav on that approach |
| **Non-defense approach (wide)** | 2 str from inf/cav on that approach |
| **Reserve (non-defending inf, narrow def approach)** | 1 str from group |
| **Reserve (non-defending inf, wide def approach)** | 2 str from group |
| **Cavalry in reserve** | No loss |

### Retreat Movement
- Into reserve of adjacent locale(s)
- **Cannot:** Into attack locale, across impassable, into enemy-occupied, exceed capacity
- **Eliminated:** If no legal retreat locale
- **Corps:** All but 1 unit detached (player chooses which stays)
- Units turned face-up during retreat, face-down at end

---

## Morale

- **Starting Morale:** French 23, Allied 27 (printed on the rulebook morale display, p22)
- **Morale Loss:** the army that loses an attack loses 1 per strength point it lost in it (the winner's combat losses cost no morale); any army loses 1 per strength point lost in a retreat
- **Demoralization:** Next morale loss when at 1 → game ends (decisive victory)
  - *Exception:* Final demoralizing loss cannot come from artillery attack
- **French Reinforcements:** +4 morale when first reinforcement enters
- **Night Round:** Regain half morale losses (round down), max +4

---

## Night Round
- **Between Dec 1-2** (after the tenth round of 1 Dec)
- **No attacks allowed**
- **Morale recovery:** Half losses regained (round down), max +4

---

## Elite Units

### Heavy Cavalry (3-strength cav)
- **First commitment:** -2 morale (before normal losses)
- Cannot reduce morale below 1
- "Committed" = lead attack/defense/counter-attack, retreat, or take loss

### Guard Infantry (3-strength inf, Guard symbol)
- **First commitment:** -4 morale (before normal losses)
- Cannot reduce morale below 1
- Cannot pair with non-Guard infantry in attack lead or counter-attack
- **Guard Attack:** Declare in Step 1; reveal Guard unit; cannot be feint; Guard must lead; 1 subtracted from strength of defender's 1-2 step leading units
- **Guard Attack restrictions:** Cannot be declared if attack approach is obstructed
- **If Guard Attack is defeated:** Attacking army loses **3 additional morale points** and **cannot declare any more Guard Attacks** for the rest of the game
- If reduced to 2/1 step → becomes normal infantry, loses Guard abilities

---

## Winning the Game

### Decisive Victory
- Army demoralized (morale reaches 0) → immediate end

### Marginal Victory (after the last round)
**Objective Control Requirements:**
1. Occupied by corps with ≥1 infantry/artillery
2. Road path to main [red] reinforcement entry locale (not enemy-occupied)

**Without French Reinforcements:**
- **Allied wins:** Controls ≥1 blue star AND French control 0 green/red/black
- **French wins:** Otherwise

**With French Reinforcements:**
- **French wins:** Allies control 0 blue stars AND French control ≥1 green, ≥1 red, ≥1 black
- **Allied wins:** Otherwise

---

## Optional Rules

### Sides and Morale Auction (rule 17)
- **Random:** seat 0 commands the Allies, seat 1 the French. The site shuffles seats when the game starts.
- **Creator chooses:** the creator plays the chosen side.
- **First player chooses:** seat 0 chooses either army at full starting morale.
- **Morale Auction:** seat 0 bids first; bids are whole numbers above the highest bid, at most 26. Passing gives the other player the choice of army. The winning bid comes off the chosen army's starting morale (Allies 27, French 23); a side that would start at 0 or less cannot be chosen.
- **Mutual Agreement:** the create page lets the players agree a starting morale reduction for each army separately (Allies up to 26, French up to 22); it is applied before any auction bid and both armies still start with at least 1 morale.

### The Santon (French Fixed Battery)
*Optional rule 18, implemented when selected on the create page.*
- Sets up in **reserve** on Santon Hill (setup step 9), as one of the French set-up detachments; anywhere else the fixed battery blocks an approach as usual
- Can lead attack/defense **from reserve** across any of the 3 approaches
- **Approach penalties apply** to attacks into the locale even when defending pieces are in reserve
- Other than the French fixed battery, artillery units occupying the Santon locale cannot lead an attack or defense

---

## Team Play (2-4 per side)

*Optional rule 19: 4, 6 or 8 players split into two teams by random seat order (first half Allied, second half French). The create page offers two rulesets:*
- *Shared command (site variant): every member of the active team can issue any command for that army; there is no private conference, order passing, seniority sub-turn, own-corps command restriction, nearest-commander independent-command rule, or team detachment limit.*
- *Full rule 19: teammates take sub-turns in seniority order (seat order within each team); corps commands only for the owner's corps, and independent commands only for the teammate with the closest corps commander to the unit. Shared command limits, nearest-commander defense response and senior defender control apply; corps of different teammates cannot combine an attack. Conferences and written order passing are deliberately chat-only on this site (use team chat); no separate team detachment limit is set because the rulebook has no per-game detachment limit.*
- *If any player leaves, the opposing team wins.*

### Setup
1. **Conference** (private): Agree on rank order (CinC = most senior), plans, corps assignments
2. Reveal rank order & corps assignments to opponent
3. **1 Dec Scenario:** Second conference before Night round (can change assignments)

### During Play
- **Order Passing:** CinC writes one order/player/turn (attack/defend + terrain nouns)
- Orders read at start of **next** team turn
- Not required to obey; cannot encode secret messages
- **Turn Order:** Seniority (most senior first)
- **Command Limits:** Shared by team (senior uses first)
- **Corps Commands:** Only for own corps
- **Independent Commands:** Only if player has closest corps commander to unit
- **Detachments:** Team limit (senior uses first)

### Attack Control
- Defender retreat decision: Player with nearest corps commander (senior wins tie)
- After defense declared: Control passes to senior player with corps commander among defending pieces
- Corps from different players cannot combine attacks

---

## Quick Reference Summary

### Command Limits per Turn
| | Allied | French |
|---|--------|--------|
| Corps Commands | 5 | Unlimited (1 per commander) |
| Independent Commands | 3 | 4 |
| Detachments | no limit | up to 6 at set-up |

*The rulebook has no per-game detachment limit; only the French set-up allowance of six. Team play: command limits are shared by the side (senior uses first in full rule 19).

### Approach Capacity
No per-approach or reserve limit: only the locale capacity applies (rulebook section 4).

### Road Movement Distance
| Road Type | Max Locales |
|-----------|-------------|
| Main Road | 3 |
| Local Road | 2 |
| Mixed | 2 |

### Attack Leading Unit Limits
| Approach | Attack Width | Max Lead Units |
|----------|--------------|----------------|
| Narrow | Narrow | 1 |
| Wide | Narrow | 1 |
| Wide | Wide | 2 |

### Defense Leading Unit Limits
| Approach | Max Lead Units |
|----------|----------------|
| Narrow | 1 |
| Wide | 2 |

### Morale Penalties (First Commitment)
| Unit | Penalty |
|------|---------|
| Heavy Cavalry | -2 (min morale 1) |
| Guard Infantry | -4 (min morale 1) |
| French Reinforcements Enter | +4 |

### Retreat Losses
| Situation | Loss |
|-----------|------|
| Artillery | Eliminated |
| Non-defense approach (narrow) | 1 str (inf/cav) |
| Non-defense approach (wide) | 2 str (inf/cav) |
| Reserve non-defending inf (narrow def) | 1 str (group) |
| Reserve non-defending inf (wide def) | 2 str (group) |
| Cavalry in reserve | None |

### Marginal Victory Conditions
| French Reinforcements | Allied Wins If | French Wins If |
|----------------------|----------------|----------------|
| **No** | ≥1 blue star AND French 0 green/red/black | Otherwise |
| **Yes** | Otherwise | 0 blue stars AND ≥1 green AND ≥1 red AND ≥1 black |

---

## File Locations

| File | Path |
|------|------|
| **This Rules File** | `/NTR/RULES.md` |
| **Annotated Rules PDF** | `/NTR/static/NTR/rules/NT_Annotated_Rules_v1.4.pdf` |
| **Quick Reference 1** | `/NTR/static/NTR/rules/QuickReferencepage1.jpg` |
| **Quick Reference 2** | `/NTR/static/NTR/rules/QuickReferencepage2.jpg` |
| **Quick Reference 3** | `/NTR/static/NTR/rules/QuickReferencepage3.jpg` |
| **Board Image** | `/NTR/static/NTR/images/map.jpg` |
| **Map Topology** | `/NTR/vueNTR/src/js/NTRboard.json` (read by `NTRmap.js`) |
| **Game Constants** | `/NTR/NTRconstants.py` |

---

## Quick Reference Images

The three quick reference JPG files contain visual summaries:
- **Page 1:** Command limits, movement, approach types, unit types
- **Page 2:** Attack procedure flowchart, combat calculations
- **Page 3:** Retreat rules, morale, victory conditions, optional rules

Refer to these images for quick visual lookup during play.

---

*Rulebook check: 2026-12-04 (morale 23/27, obstructed, counter-attack, detachments, corps counts).*

*Last updated: 2026-10-27 — Audited against NT_Annotated_Rules_v1.4.pdf (30 pages) + QuickReferencepage1-3.jpg via Tesseract OCR. Key fixes: French command limits (unlimited corps/4 ind), French corps list (6 on-map + 2 reinforcements), Guard Attack defeat penalty (-3 morale + no more Guard Attacks), combined attacks, Detach Move no road, Attach not a move, French reinforcement double move, Santon fixed battery details.*

---

## Implementation notes

Page numbers are PDF pages of NT_Annotated_Rules_v1.4. Owner decisions are marked (owner). "interpretation" = rulebook silent or ambiguous; "deviation" = rulebook says otherwise.

- Hidden blocks are hidden in the browser only, the server sees all faces (owner): deviation from nothing in the rules (physical secrecy), a design choice of the dumb server.
- Revealed units stay visible until the end-of-turn shuffle instead of turning face-down after the attack/retreat: deviation, p18 (step 11), p23; shuffle itself is allowed, p6.
- End-of-turn shuffle skips a lone unit and identical faces; fixed battery always face-up: interpretation, p6, p5 (step 9).
- Undo barrier: an action that reveals an enemy block cannot be taken back (owner): interpretation, rulebook silent (no undo in a physical game).
- Scenarios Dec 2 and Dec 1 only. Team play is selectable as shared command (site variant) or full rule 19 (seniority sub-turns, own-corps commands, closest-commander independent commands, nearest-commander defense response, no combined attack by corps of different teammates); conference and written order passing are deliberately chat-only on this site (use team chat), and no separate team detachment limit is applied. Agreed morale handicaps reduce each army's starting morale independently before any auction bid.
- Sides are a create-page option: Random (the server shuffles seats), the creator plays Allies or French, first player chooses, or morale auction. Seat 0 acts first in a choice or auction; the chosen side decides which player commands each army. In tournaments the seat decides the army, never a choice or auction. A winning bid lowers that army's starting morale only, not its battle losses for night recovery. The suggested French deployment places the fixed battery on the Santon when rule 18 is in use.
- Santon rule 18 is optional and off by default. The fixed battery on the Santon sets up in reserve as one of the six detachments; other French artillery on the Santon cannot lead; the battery can lead from reserve across any Santon approach, and the printed approach penalties apply when the battery is present. (p25)
- Cavalry is shown only when its road move ends (designer ruling), not as it takes the first locale: interpretation, p13 vs Attack Example 1.
- Obstructed approach never gives -1; it bars cavalry from leading/counter-attacking on both sides: matches rulebook, p13 (listed because RULES.md once said -1).
- Approach penalties and infantry -1 only against defenders blocking the approach, once per attack, not with no leader: matches p16.
- Result 0 vs reserve: more units named wins, French win equal; commanders not counted: interpretation of "units", p16.
- Defence in two steps (pieces at step 2, leaders at step 4); threat names only the approach; game remembers attacker's earlier pick privately: matches p13-15; the private memory is an interpretation.
- Leading unit named at step 4 is turned face-up when named; when every defender is face-up and none may lead the game names none: interpretation, p15.
- Commanders may be named as defending pieces, only with a unit of their corps, once per turn: interpretation, p14.
- Every command in a combined attack counts against command limits (two Corps Moves = two Allied corps commands): interpretation, p8-9.
- Only cavalry attacks by road, one command, one unit or corps; feint if the defender stands; no road attack across an approach already turned back that turn: interpretation of p13-14 notes.
- Two Corps Moves combined in a road attack not allowed: interpretation, rulebook silent.
- A cavalry corps of 2+ units that must halt beside an enemy corps cannot attack by road from there: interpretation, p13 stop rule.
- Cavalry may still end blocking an approach after its road allowance ends or after halting: designer ruling, p13.
- French reinforcement cavalry may use its second command instead of riding on: interpretation of the double move, p10.
- Connected-roads rule holds across both commands of a French reinforcement turn; reserve closed by a corps march reopens for the units that made the march: interpretation, p12-13.
- Stop rule counts impassable approaches as shared approaches: interpretation, p13.
- Errata: a road move may pass through a locale too small to hold it but never a full one; two artillery Unit Moves combine only if both lead; three-star locale counts for all three colours: official errata (page numbers not verified).
- Fixed battery: never moves or advances, fires only across its approach, may be attached; set-up needs an artillery on the map: interpretation, p5 (step 9).
- Detached units at set-up are taken from the nearest commander that can count them; a corps may sit below its printed minimum if detached units within two locales make up the difference: interpretation, p5 (steps 7-8).
- Artillery fire against a blocked approach that scores nothing still allows a second (non-artillery) attack that turn: interpretation, text on p17-18 ("loss for the attacker") conflicts with the flow chart, p29-30.
- Leading artillery may be chosen freely for the loss, rather than only when nothing else is left (annotation): deviation from the annotation, follows the rulebook text and Example 3, p17.
- Odd loss between two leaders is placed by the other player; auto-placed only when the two are indistinguishable: interpretation, p17.
- Counter-attack losses count toward morale only when the defender loses the attack: interpretation, p22.
- Retreat: attacking corps keep one unit of the owner's choice; units with nowhere to go are eliminated; loss capped at strength present: interpretation, p18-21.
- Showing a Guard unit for a Guard Attack, or a unit turned back down at step 5, is not a commitment: matches p23 note.
- Guard Attack defeat costs 3 morale even when it takes morale to 0: interpretation of "above and beyond", p23 (the 1-floor is stated only for the commitment penalty).
- Defending pieces are named once per turn; named units may only defend the same approach again: matches p14 note.
- Objectives: held by a corps with infantry/artillery with a road path to its own main-road entry, broken by any enemy piece on the path: interpretation, p24.
- All blocks turned face-up when the game ends: matches p24 (rule 16).
- Night: regain half of lost morale, max 4, no attacks: matches p22.
- Starting morale French 23 / Allied 27: matches p22 (the old 12/12 here was wrong).
