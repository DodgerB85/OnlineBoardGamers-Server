# PPF living rules and Khyber Knives implementation audit

Status: implemented and locally verified. The inventory below records the starting gaps and required behavior; the final implementation evidence and limits are recorded at the end of this document.

## Scope and sources

Implement the first-edition living rules, existing optional rules as revised there, and the complete Khyber Knives expansion. The owner explicitly waived backward compatibility. Keep normal 2–5 player games and practice play; preserve the existing site lifecycle. Do not add a bot, solo variant, tournaments, random expansion selection or a generic expansion framework.

Authoritative source: [Pax Pamir Living Rules v1.2](Pax_Pamir_Living_Rules_%281.2%29.pdf), headed `5/1/2016`. Page references below are the PDF's 1–16 page numbers. Compare with [the original printed rules](Pax_Pamir_Rules_5.1.2015.pdf), the current [transcription](rulebook.md), and the actual expansion fronts in [assets/expansion/khyber-knives](assets/expansion/khyber-knives). The separate expansion booklet images supplement the PDF where noted; the owner explicitly chose the living PDF where J2.4 conflicts over required Nation Building. The owner-approved interpretations are tracked in [the clarification follow-up](RULES_CLARIFICATIONS.md).

Method: extracted the full text of both PDFs, compared their wording, extracted the living PDF's red text separately, inspected rendered pages 6 and 9, traced the affected engine decisions and UI/projection callers, and visually inspected all 60 expansion fronts. **The red text is not a complete change list:** Tax, negotiations and removal of Weak States include changes not fully marked red. Historical essays are not gameplay requirements. The final reference sheet also omits some revised details; use the numbered rules over that shorthand.

Implementation follows [ADDING_A_NEW_GAME](../docs/ADDING_A_NEW_GAME.md), [ADDING_A_GAME_MODULE](../docs/ADDING_A_GAME_MODULE.md), [the add-new-game skill](../docs/add-new-game/SKILL.md), its URR lessons, and [the Rust guide](../docs/rust-backend.md). FCM is the donor for expansion option wiring and complex UI flows, not a reason to migrate PPF to JavaScript or copy FCM's unrelated module-drafting system. PPF's existing named option flags remain its local convention.

## Base-rule changes

| ID | Source | Starting implementation and required change |
| --- | --- | --- |
| B1 | A3.3, E3.1–3, G1, pp. 1, 3, 7 | Free resource transfers are prohibited. `turn_actions` currently offers action-free gifts of money and/or a hand card. Remove that transfer route and its decisions. Replace card transfers with a Purchase action: seller chooses a card and price, buyer agrees and pays the seller, buyer has hand room, one standard action is spent only on a completed purchase. Negotiated tribe discounts and Intel consent remain. |
| B2 | E10.4, p. 6 | Gifts can instead transfer up to the acting card's rank in rupees to another player. `gift_actions` only buys Gift cubes. Add recipient/amount choices and preserve the card's one-action restriction and Economic-regime free-action behavior. This transfer must remain available when all Gift slots are occupied or the player cannot afford a Gift cube. No market payment accompanies the transfer. |
| B3 | E11.2–4, p. 6 | Tax requires at least one of the actor's tribes in the location, plus the local unit lead and A3 tie-break. `most_units` currently permits an army-only ruler. Tax targets become players with a tableau card in that location, **not** players with tribes or adjacent loyal roads. Local market cards with rupees also become targets. `taxable`, `ability_available`, `tax_take_actions`, amount resolution and exhaustion checks all need to change together. Preserve tax shelter for player money, rank as the total budget, and the ability to split collections between sources. |
| B4 | E3.8, p. 4 | Verify the E3.8 double-vacancy rule and preserve row choice for odd payments, rather than always paying the top row first. The follow-up caller/reachability check found that `pay_market_left`'s suspicious skip is not reachable under the two-purchase limit; Special Actions already use `pay_rightmost`, which scans existing cards. Do not report that skip as a proven live money-loss bug or add a fallback for an impossible position. Preserve source-based payment tests and mark every paid card blocked. |
| B5 | E5.3, p. 5 | Band placement becomes optional. `travel_band_actions` forces a free band and does not offer the center. Add the center choice; keep at most one spy of a player per band and prohibit influence bands on the player's own tableau. Review the frontend's automatic multi-step travel, which currently automatically chooses the first band in transit. Final landing choices must never be auto-selected strategically. |
| B6 | E6.1, p. 5 | Counter-Espionage can remove enemy spies on **any** cards with an acting player's spy, sharing the rank budget. `apply_counter_spy` stays on the initially selected card or ends the action. Allow a new eligible target with remaining budget; do not reset the budget or require another action. |
| B7 | E7.4, p. 5 | Bribing a foreign Patriot **will** change loyalty. `after_coup` currently asks `BribeLoyalty` and accepts No. Remove that optional decision and apply the existing loyalty cleanup automatically, including prizes, conflicting Patriots, gifts, spies and Leveraged debts. Preserve the coup and cube-recycling flow. |
| B8 | H4.3–4, p. 8 | Failed-Topple culling starts with the player to the triggerer's **left**, wraps through all seats, and includes the triggerer last. Excess tableau cards must enter hand, possibly over its limit. `resolve_topple` currently starts with the triggerer and `PurgeDisposition` permits direct discard. Replace that disposition choice with forced return-to-hand, then optional free hand discards. That last phase can discard cards already in hand as well as newly culled cards. It consumes no actions and earns no two-discard bonus. |
| B9 | Glossary Leveraged, p. 12; H4.3, I1.5 | Returning a Leveraged tableau card to hand incurs repayment like discarding it. `apply_purge_disposition` and `apply_honeymoon_disposition` currently pay the British holder but skip the owner's debt. Reuse the existing shortfall queue, cube/card choice and interruption/resumption handling. Discarding that card from hand later must not charge it again. |
| B10 | B7, p. 2 | European Arms cannot boost a rank-3 card. `campaign_attack_actions` currently permits it and the README explicitly describes rank 3 → 4. Correct legality, display text and the test. Resolve the interaction with Badal/effective rank explicitly; never allow an accidental effective rank 4. |
| B11 | I1.2–5, pp. 8–9 | Nation Building changes substantially; see the scoring and reset requirements below. |
| B12 | I, pp. 8–9 | Weak States no longer appears in this ruleset. Remove its creation/rematch option, engine flag and all corresponding fixtures/docs, rather than leaving a superseded rule active. No compatibility branch is requested. |
| B13 | E1.1 vs D1.1, p. 3 | E1.1 now says at least two actions, while D1.1 still says up to two. The engine allows Done immediately. This is a source conflict, not a safe instruction to disallow passing: see the interpretation list below. |

### Nation Building is cumulative scoring

`State` currently has no victory-point total. `resolve_topple` uses current influence on a successful game-ending Topple and military/rupees on a failed final Topple. Neither is the revised Nation Building scoring rule.

Required behavior:

1. Remove all three Favor cards and all their bonuses whenever Nation Building is enabled. Hiding the UI badges alone is insufficient: disable holder assignment, British payments, Russian boosts and Afghan baggage discounts.
2. On each successful Topple, award **every player** one VP per influence in the supreme empire, including influence from spies belonging to players loyal elsewhere. If exactly one player is loyal to that empire, give that player two extra VP. Count loyalty, not the number of players with influence.
3. Score before the reset changes gifts, cards, spies, loyalty or influence. Retain the totals across loyalty changes and later Topples.
4. End after the fourth Topple or two consecutive supremacies by the same empire. Winner order is cumulative VP, then military stars, then rupees. A complete tie has no winner. The successful final Topple must award its points before selecting the winner. A failed/discarded final Topple must still compare accumulated VP.
5. A non-ending success triggers a Honeymoon. Clear armies, roads, tribes **and all spies**, while retaining gifts. The current code already retains gifts, despite stale README prose saying otherwise, but clears spies only as each tableau card is culled. Clear them before debt choices so a spy awaiting a later player's cull cannot be spent as a debt payment.
6. Cull whole tableaus, left of triggerer first, return cards to hand, charge Leveraged repayment, then permit free hand discards. Keep hand overflow legal. Active expansion capabilities survive; inactive ones are discarded; augments attached to departing cards are discarded.
7. Expose VP and the last supremacy, scoring events, gain breakdown and termination reason. Update player panels, final standings and all four `toppleOutcomes` previews. Preview must simulate the next Topple, including its decrement and capability modifiers; the current `topples_left > 0` check can advertise a Honeymoon immediately before the final purchase.

Sequences to cover include A→A, A→B→B, A→failed→A, first success on the fourth Topple, no successes, and an automatically discarded final Topple. An automatically discarded nonfinal Topple leaves the consecutive-success streak and next-Topple effects unchanged (owner-approved Q5).

### Changes already present or substantially present

These are not reasons to rewrite working code; retain and test them around the changes above.

| Source | Existing behavior |
| --- | --- |
| B7, glossary Favor | `update_favor` ranks all players, including players with zero influence and non-loyal players, using influence/military/rupees. Complete ties produce no holder. |
| E3.6 | A Topple can already be bought with a full hand and is resolved without entering hand. |
| E4.5, glossary Loyalty Change | `set_loyalty` already clears gifts and conflicting prizes/Patriots and handles spies and Leveraged discards. |
| E4.7 | Supply exhaustion already asks which own tribe, spy, gift, army or road to recycle. Preserve strategic choice and hard limits; expansion adds further supply accounting. |
| E8.3 | Assassination already incurs Leveraged handling and clears spies even when the victim card becomes a Loyalty Prize. Keep the discard consequences before prize acquisition. Check intermediate card ownership/discard projection and debt completion before the prize choice; avoid a second repayment. |
| E12/E13 | Campaigns already allow moving only some armies, attacking at the destination, joining the destination's loyal armies, declining to move or attack, Intel consent, army exchanges and Overthrow. Baggage already checks the moving empire's road, not any road. |
| H3 | Base-game winner calculation already compares all players' influence, allowing a non-loyal or zero-influence winner and no winner on a complete tie. Gift influence is already included. |
| H4.2 | Failed-Topple map reduction already preserves Afghan cylinders. |
| I2 | Badal acquisition and most rank-based spending already exist; the expansion and new Gifts transfer create additional interactions. |

With ordinary armies, treating all loyal armies at the attack location as available can be equivalent to choosing a battle group: losses occur only for chosen attacks. **Jihad removes that shortcut** by mixing personal tribes with empire armies. Model and expose the participating pieces and casualty choices when they have different effects.

## Expansion systems

### Selection, setup and identifiers

- Add one complete `khyberKnives` option. Per J1.1, the full expansion is not a menu of independently selectable Headlines/Capabilities. Include the separately permitted Wazirs-only mode; do not invent other partial combinations. That mode uses the base deck and supplies and is subsumed by the full expansion.
- J2 uses 50 + 8 per player draw cards instead of 40 + 8, followed by the existing six-stack/four-Topple procedure. Sample from the **147-card** combined pool: 100 regular cards, 20 Headlines and 27 Capabilities. The six Wazirs are not shuffled into the deck. Verify 2–5 player setup and no duplicate cards.
- J2.4 in the living PDF requires Nation Building for the full expansion. Enforce that in canonical configuration as well as the creation UI; a crafted POST must not produce a contradictory setup. The printed expansion booklet p. 2 only recommends Nation Building; the owner explicitly chose the living PDF's requirement on 2026-12-11.
- Base physical cylinders are 10 per empire; the expansion adds 4 British, 2 Russian and 2 Afghan cylinders, so physical maxima are **14/12/12** in Britain/Russia/Afghan order. Initial available force pools are **10/8/6**. Distinguish units deployed on the map, unused units in the available reserve, and units outside the available force pool. Events can shrink and replenish the force pool. Remove reserve units first where the event says so, then ask for map removals if needed. No hardcoded `10 - cylinders_used` can remain in expansion rules or display.
- Engine IDs currently reserve 93–96 for Topples, and `card.number` maps directly to base artwork. Expansion cards have printed numbers 94–147, colliding with base loyalty/aid/favor/map cards. Give engine identity, physical printed number and artwork origin explicit meanings. Audit all arrays sized by `CARD_COUNT`, every `GAME_CARDS` check, `is_topple`, `card()` call and UI lookup; do not classify a rankless Headline or Capability as a regular tableau card.
- No schema migration is inherently needed: the current save is config plus a deterministic action timeline. Add new state through that engine; do not persist display snapshots or separate copies of the rules.

Canonical option combinations must agree in the creation form, crafted-POST validation, saved configuration, rematch, lobby labels and native setup:

| Selection | Draw pool / selected draw cards | Empire supply | Scoring and Favors |
| --- | --- | --- | --- |
| Base | 93 / 40 + 8 per player | Base | Base scoring; Favors present |
| Nation Building | 93 / 40 + 8 per player | Base | Cumulative VP; no Favors |
| Wazirs | 93 / 40 + 8 per player | Base | Base scoring; Favors present |
| Wazirs + Nation Building | 93 / 40 + 8 per player | Base | Cumulative VP; no Favors |
| Khyber Knives | 147 / 50 + 8 per player; Wazirs included separately | Expanded, variable available pools | Nation Building required; no Favors |

Badal remains independently selectable with each row. Weak States is removed. Canonicalization must prevent conflicting stored choices or duplicate Wazirs when the full expansion is selected. Follow FCM's dependency wiring using PPF's existing named flags; no random/drafted module controls are needed.

### Wazirs (J3–5)

Ownership follows the Ruler: at least one personal tribe, highest tribes + loyal armies, then A3. Re-evaluate immediately when units, loyalty, military stars or money change. The existing frontend `regionalLeader` currently awards an army-only player the halo and its test asserts that behavior; align it with the rule or render the engine's ruler result.

| Asset | Location | Actions |
| --- | --- | --- |
| 55 | Transcaspian | Consolidate; Campaign |
| 56 | Punjab | Consolidate; change to Economic Boom |
| 57 | Kabul | Consolidate; change to Military Struggle |
| 58 | Kandahar | Consolidate; Travel |
| 59 | Herat | Consolidate; change to Political Fragmentation |
| 60 | Persia | Consolidate; change to Intelligence War |

Each Wazir action uses an unused card in the owner's tableau as host, takes that host's effective rank, and uses up the host's action for the turn. Use the **action's** regime for free-action eligibility, not the host card's mode. Uncouple at cleanup. Do not allow transferring or losing a Wazir to clear the host's already-used state. Each Wazir may act only once per turn and remains attached to its host until Cleanup (owner-approved Q2).

Consolidate costs two rupees per unit, at most host rank units total, with mixed tribes/armies/roads/spies allowed. Place at the Wazir's location, adjacent connections for roads, or any tableau card of that location for spies. Preserve recycling choices and validate payment before placement. Regime Change costs six rupees to the market and selects the mode printed on that Wazir. Famine can suspend all Punjab Wazir actions.

### Headlines (J6)

Purchased Headlines resolve immediately, without entering hand; buyer can sabotage them instead. At cleanup, a Headline in either zero-cost slot resolves automatically, without a sabotage choice. This requires a resumable cleanup flow: an event can hand decisions to other seats before tableau cleanup, refresh and next turn continue. Money on a departing market card must be transferred/collected under the correct purchase vs cleanup rule.

Events can affect all seats, require choices, change regime/rulers/force pools, create persistent restrictions and expire at later Topples or Headline removals. Store those effects explicitly so reload, preview, rewind and replay agree. A red event marker is not a Badal token; do not consume the ten-token Badal bank to draw one.

The table paraphrases each front. Asset numbers are file stems, **not engine IDs**.

| Asset / printed number | Headline | Required effect or decision |
| --- | --- | --- |
| 01 / 94 | Splendid Isolation | Remove four British cylinders, reserve first; add one Afghan reserve cylinder. Choose map removals for any shortage. |
| 02 / 95 | Russo-Turkish War | Remove two Russian cylinders, reserve first; add one Afghan reserve cylinder. |
| 03 / 96 | Lady Sale Captured | Add two British reserve cylinders and one Afghan reserve cylinder. |
| 04 / 97 | Women of Kabul | Add two Afghan reserve cylinders; remove spies whose owners are loyal to Britain from all Kabul tableau cards. Band allegiance does not determine owner loyalty. |
| 05 / 98 | Pashtunwali Resurgent | Each player deposits half their rupees, rounded down, into an event pot. After the next Topple resolves, distribute it evenly and remove the remainder. |
| 06 / 99 | Chishti Order Resurgent | Same event-pot mechanism; retain a separate event instance if both occur. |
| 07 / 100 | Naqshbandi Resurgent | Same event-pot mechanism. |
| 08 / 101 | Outrage in Kabul | Add two Afghan reserve cylinders; every Afghan-loyal player gains two rupees. |
| 09 / 102 | Slavery Abolition Act of 1833 | Add two British reserve cylinders; every British-loyal player gains two rupees. |
| 10 / 103 | Confidence Failure | Every player chooses half their hand, rounded down, to discard. Preserve hand privacy. |
| 11 / 104 | Persian Imperialism | Persian Wazir holder may place three loyal armies in Persia; add two Russian reserve cylinders; cancel Persian Isolationism. |
| 12 / 105 | Famine in India | Change to Military Struggle; prohibit Punjab Tax and all Punjab Wazir actions until after the next Topple. |
| 13 / 106 | Benign Neglect | Every player gains one rupee; change to Economic Boom. |
| 14 / 107 | Transcaspian Isolationism | Remove the region's map units; forbid playing cards of that location until after the next Topple. The glossary distinguishes local map units from spies on tableau cards; see the follow-up reading. |
| 15 / 108 | Persian Isolationism | Same restriction/removal in Persia; also cancellable by Persian Imperialism. |
| 17 / 110 | Riots in Kabul | Kabul Wazir holder chooses four units to remove from Kabul and adjacent connections, including their own if necessary. Handle absent ruler or fewer than four eligible units. |
| 18 / 111 | Bad Weather | Prohibit Campaign; track three counters; remove a counter whenever a Headline is bought or discarded from the market. Define whether the triggering Headline itself counts. |
| 20 / 113 | Europe Frustrated | Russian and British Favor holders, if able, discard a Patriot or remove a Gift cube. Under the living PDF's mandatory Nation Building there are no Favor holders, so this event has no targets; do not secretly restore Favors to make it work. |
| 21 / 114 | Increasing Overhead | Each player pays one per active/inactive Capability or discards those not paid for. Pay the market, allowing the odd rupee in either row. Keep augments distinct from separately owned capabilities. |
| 22 / 115 | Britain Recoils | Remove four British cylinders, reserve first; add one Afghan reserve cylinder. Same effect as Splendid Isolation, a separate deck card. |

### Capabilities and augments (J7)

On purchase, choose Augment or Capability immediately; neither enters hand. Augment an existing regular tableau card: +1 rank, maximum 3, place one unit of the host's mode, and permit multiple augments within that cap. An augment leaves whenever its host leaves **that player's** tableau, including Bribe, Hiding, cleanup, Purge and Honeymoon. It does not travel to the bribing player's tableau. Use the effective rank everywhere relevant: stars, limits, actions, costs, unit placement, tie-breaks and activation. Avoid changing only action strength.

A Capability enters a separate area inactive. Activation is an optional strategic choice as soon as its conditions are met; do not automatically activate a player's card. Once active it stays active if qualifications later disappear unless the card says otherwise. Inactive capabilities are discarded at Purge/Honeymoon. Capability Standard Actions may be taken twice in a turn, unlike a tableau card's Special Action. Separate their action accounting.

Activation conditions below use M/I/P/E for military/intelligence/political/economic stars; thresholds are inclusive. These are outline data to transcribe and test, not permission to infer missing conditions from the card name.

| Asset / printed | Capability | Activation | Effect and implementation reach |
| --- | --- | --- | --- |
| 23 / 116 | Sistani Pirates | I2 + M1 | Optional steal one rupee when an opponent uses Commerce from Persia/Herat. Needs a reaction after income and a defined once-per-action point. |
| 24 / 117 | Propaganda | E3 | Owner's tableau cannot be Bribed. Filter targets and ability availability. |
| 25 / 118 | Conscription | P2 + M2 | Standard Action: remove one own tribe in a location, place two friendly armies there; handle recycling. |
| 26 / 119 | Ghilzai Outreach | E3 | Standard Action: pay two to place an own tribe in Herat or Kandahar. |
| 27 / 120 | Hiding | I2 + E1 | Standard Action: pay two per rank to return an own tableau card to hand regardless of limit; clear spies and remove augments. Leveraged repayment also applies under the glossary's general return-to-hand rule. |
| 28 / 121 | Spy Recruiter | I1 + E2 | Standard Action: pay two to place an own spy on any own tableau card. |
| 29 / 122 | Dungeon | Rule at least one location | Standard Action: capture an opponent's spy on an own tableau card. Captives remain unavailable to their owner; release at any time onto any captor tableau card. Account for cubes, release timing and what happens if the capability is lost. |
| 30 / 123 | Terror Tactics | M3 | Standard Action: remove an own spy and remove any two coins from the game. Choose sources from players/market; allow splitting and handle insufficient total money. |
| 31 / 124 | Critical Intelligence | Change loyalty | Double own spies for the Topple supremacy check, not their band influence. Requires an activation opportunity at the loyalty-change event. |
| 32 / 125 | Legendary Victory | Remove four units in one turn using Campaigns | Double the owner's empire's armies for Topple supremacy. Track removals across campaigns this turn; do not count unrelated event/recycling losses. |
| 33 / 126 | Dynasty Building | P2 + E2 | Double own tribes for Topple supremacy; no doubling of ordinary Ruler/Tax counts. |
| 35 / 128 | Koh-i-Noor | Pay two to market | Each own Gift cube is worth two influence. Activation has a real payment and can change Favor or scoring. |
| 36 / 129 | Trustworthy | Hold starting Loyalty card | Each own Patriot is worth two influence. Discard this Capability immediately upon loyalty change. |
| 37 / 130 | Logistical Innovations | One star of every mode | During a failed Topple, preserve own tribes and the current empire's armies/roads from the purge. Do not preserve unrelated players' tribes or all tableau cards. |
| 38 / 131 | Supply Raid | I3 | Pay two to cancel an opponent's Campaign; action stays spent and baggage cost is still paid. Requires a reaction window at the appropriate stage, not after attacks have resolved. |
| 39 / 132 | Man on the Inside | I3 | Remove an own spy to cancel any Intelligence Special Action; attempted action and its costs remain spent. Cover Travel, Counter-Espionage, Bribe and Assassinate, including Wazir-enabled Travel. |
| 40 / 133 | Khyber Pirates | M3 | Sistani Pirates mechanism for Commerce in Kabul/Punjab. |
| 41 / 134 | Intelligence Infrastructure | E2 + I2 | Each rank of Travel can move a spy one or two cards. Preserve allocation among spies and combine correctly with same-location adjacency. |
| 42 / 135 | Safe House | I4 | Assassination's triggering spy is relocated to any own tableau card instead of lost. Select destination at a defined point; account for Strawman killing the only host. |
| 44 / 137 | Strange Bedfellows | Tableau has four different locations | Travel can treat any same-location tableau card as adjacent. The frontend's simple circular distance helper is insufficient. |
| 45 / 138 | Charismatic Courtiers | E3 | No Play-card costs; skip tribe payment and discount negotiation. Does not waive purchase or Special Action costs. |
| 46 / 139 | Claim of Ancient Lineage | P3 | If turn starts with zero rupees, take two from market/players, possibly split sources. Needs an opening-turn decision before normal actions and no Tax shelter restriction. |
| 47 / 140 | Harem | E4 | No hand limit, including purchases from other players. Keep hands projected privately. |
| 48 / 141 | Reputation for Cruelty | M3 | Hand Discard can always be free; each pair discarded earns one rupee from anywhere. Distinguish this from the ordinary bonus. Count only E2 hand Discard actions and reset pairs at the end of each turn; no unmatched discard carries over (owner-approved Q13). |
| 51 / 144 | Jihad | P3 | Own tribes act as armies in own Campaigns and defend as armies when attacked. Changes battle-group composition, movement, attacker losses, defender priority, Intel and Overthrow; retain tribes' ownership/type for other rules. |
| 52 / 145 | Guerrilla Warfare | P2 + E1 | Rank-1 Campaign vs an army does not lose a friendly army. Use current effective action rank under the Badal/augment wording; a printed rank-one card acting at rank two does not qualify. |
| 54 / 147 | Political Machine | One star of every mode | No tableau limit; effective when cleanup evaluates the limit, including after losing another card. |

### Seven regular cards

These enter the ordinary deck, hand, Play/Bribe/Assassinate and tableau flows. Use the established card data representation; inspect slot order and bands, not just names.

| Asset / printed | Name | Location, mode/rank | Bands | Ordered slots |
| --- | --- | --- | --- | --- |
| 16 / 109 | Zorawar Singh Kahluria | Punjab, M2 | None | Campaign, Travel |
| 19 / 112 | Joseph Wolff | Persia, I2 | British Patriot; Afghan prize | Travel, Gifts |
| 34 / 127 | Hazara Chiefs | Herat, P2 | None | Tax, Garrison |
| 43 / 136 | Andar Chiefs | Kandahar, P2 | None | Campaign, Garrison |
| 49 / 142 | Sir John Keane | Kandahar, M1 | British Patriot; Russian prize | Campaign |
| 50 / 143 | Harry Flashman | Punjab, I2 | None | Travel, Counter-Espionage |
| 53 / 146 | Maqpon Dynasty | Punjab, P2 | None | Leveraged |

No additional regular-card special prose was found. All seven are represented by ordinary attributes and slots once the identity/art mapping is extended.

## Rules clarification follow-up

The [reread and online research report](RULES_CLARIFICATIONS.md) supersedes this audit's original broad uncertainty list. It records source references, answers found directly in the text, owner decisions, and eleven interpretation decisions approved by the owner, with Reputation for Cruelty corrected to reset at turn end. These are settled implementation decisions, not claimed verified designer rulings.

The owner explicitly settled the J2.4 source conflict on 2026-12-11: **full Khyber Knives requires Nation Building**, following the living PDF. The separate booklet recommends it instead; that difference no longer needs a decision.

The owner also settled Q6: **Leveraged debt uses the effective augmented rank immediately before the card leaves**. Removing augments afterward does not reduce the debt.

Rereading settles Hiding's Leveraged repayment, pre-move Bribe/Hiding prices, lost augments, immediate capability activation, any-time prisoner release, cancelled action/card/cost consumption, and the absence of a location requirement on Man on the Inside's payment spy. There is only one Legendary Victory, so the earlier concern about several holders doubling the same empire's armies was impossible. The two Pirate cards cover disjoint locations. The suspected double-vacancy purchase payment bug also lacks a reachable legal path under the two-purchase limit. Do not design generic multiple-holder priority rules or unreachable payment fallback branches for those imagined cases.

Owner-approved decisions cover passing; Wazir rehosting; British Favor/debt timing; automatically discarded Topples and streaks/event expiry; Dungeon prisoner survival/release; unnamed event-removal chooser; simultaneous Headline order; Bad Weather's own removal; event-based capability qualification; unspecified capability payment destination; and Reputation for Cruelty's pair counting. Use Q1–Q13 in the follow-up report for the exact scenarios and readings; Q4 is closed after the caller/reachability check and Q6 is settled by the owner.

The printed expansion booklet's Shere Khan solo variant is absent from the requested living PDF and outside this scope. Its pp. 13–15 errata confirms the changed Tax targets, Leveraged repayment and VP system. Its Tax requirement to hold the Wazir represents the same Ruler qualification in full expansion games; the living PDF states the qualification directly for base games without Wazirs.

## Architecture and complete impact surface

Keep PPF's native Rust engine as the single legality source. Suggested local separation is a small expansion data module plus cohesive rule implementation files for Headlines and Capabilities; split only where real code requires it. Existing `state.rs` remains the state-machine coordinator. Avoid a general event bus/plugin registry and avoid mechanically moving unrelated base rules. FCM's separation of module predicates, rules and display is the inspiration; it is not a dependency.

| Surface | Required work |
| --- | --- |
| `PPF/engine/src/cards.rs`, `action.rs`, `state.rs`, `lib.rs` and new local expansion files as needed | Typed card kinds, stable identity, dynamic force pools, augments/effective rank, VP, event state, captives, Wazirs, activation/reaction decisions, legal action enumeration, resolution, projection and passive choices. Bump `RULES_VERSION` (currently 2). |
| `PPF/engine/src/python.rs` | New same-actor decision boundaries, handoffs, private hand-sale offers/choices, off-turn activation/release policy, reaction costs, private history redaction, deterministic replay and viewer projection. `transition` and `decision_row` currently special-case the old Offer decisions; removing them requires updating both. |
| `PPF/rules_engine.py`, `gameplay.py`, `views.py` | Propagate normalized new configuration, preserve stale/mutex/retry checks and commit-before-reveal behavior, route every new decision actor correctly, auto-answer departed seats without strategic present-player automation. Review `MAX_BATCH=64` and `MAX_PASSIVE_STEPS=200` against real expanded turns rather than increasing them speculatively. |
| `PPF/PPFconstants.py`, `PPF/common.py` | Replace obsolete optional flags, add expansion selection, canonicalize dependent choices, save the resolved options. Rules remain in Rust; Django stores/coordinates them. Keep 2–5 players and existing practice identity handling. |
| `Lobby/templates/Lobby/createPPF.html`, `Lobby/static/Lobby/createPPF.js`, `Lobby/views.py::createPPFpage` | Expansion and optional-mode controls, short descriptions/dependencies, rematch restoration, no stale Weak States checkbox. Follow FCM's complete option wiring without its random/draft features. |
| `Lobby/sharedFunctions/sharedRefs.py`, `sharedFunctions.py`, `Lobby/models.py`, `PPF/views.py` | Trace and add PPF starting-option badge/name rendering where existing games use their per-game option helper. PPF currently has no `SR_getPPFstartingOptionsHTML`. Verify lobby rows and game page both identify the selected expansion/rules; use existing serializer/presenter seams. |
| `Lobby/presenters.py::PPFpresenter`, `PPF/views.py::finish_order` / `commit_state` | `finish_order` currently puts the winner first and everyone else in seat order; the presenter records positional results with zero point values. Pass correct engine standings and points where needed; winner flags, draw handling and final notification rankings must agree with VP scoring. Define tied placing through the site's existing result contract rather than inventing a winner from seat order. Preserve `clearGeneralDataOnGameEndWithoutSave`, save-before-notify, stable seat IDs, missing-seat handling and flex-time bookkeeping. |
| `vuePPF/src/art.js`, `labels.js`, `regionalLeader.js` and tests | Expansion art namespace, Wazir/card lookup, new context/action/history labels, correct region lead, private offer description, dynamic rank/cost display, expanded travel targeting. All user-facing text stays translated. |
| `vuePPF/src/App.vue` and components | Select actions by clicking game cards/players/pieces, including Wazirs and capabilities; use buttons only for confirmations/amounts/pass. New capability area, augment display, event markers/pots/weather, captive cubes, supply totals, activation/reaction prompts and VP. Keep inspection, Undo/Reset, save-failure drafts, spectator controls and practice hotseat behavior working. |
| `PlayerArea.vue`, `BoardArea.vue`, `MarketArea.vue`, `GameOverPanel.vue` | Show effective ranks, real rulers, no Favors under Nation Building, supply changes, pre-Topple gains and cumulative VP breakdown. Final winner alone is insufficient; show why that player won. |
| Existing top menu, utility/replay panels, Django show template | Preserve the site's shell, translated utilities, history/replay/resign placement, navigation and script attributes. Compare complex expansion controls with FCM and one other finished donor in-browser. Do not redesign unaffected chrome. |
| Rule/help documents and `art.js` rules link | Link the living PDF, update `PPF/rulebook.md` as source transcription separately from this audit, engine README, card audit, asset notes, `docs/UNIT_TESTS.md`, and any affected architecture/config descriptions. Help must explain the expansion and revised Nation Building, including source decisions. |
| Build/release | Rebuild native binding using the existing script; production already builds it from source. Build Vue through `node tools/build_vue.mjs`; do not commit generated dist, native binaries or temporary contact sheets. No need to introduce browser Wasm for this task. |

The guide's full new-game registry checklist is a **verification list**, not a reason to add PPF again or add unsupported tournaments/statistics. PPF is already registered. Recheck creation, joining, notifications and finished results; change shared registries only where the new option display or an actual affected path requires it. Official Khyber Knives is not automatically a fan module excluded from stats merely because FCM's fan modules are excluded.

### Assets

Already present: all 20 Headline fronts, 27 Capability fronts, 7 regular fronts, 6 Wazir fronts, a reverse sheet, 16 booklet pages and cover art. Additional cylinders and event markers can use existing piece drawing/rendering. No missing front artwork was found. The current frontend imports only base fronts; wire expansion assets rather than redrawing cards. Split the reverse sheet only if the UI needs distinct backs. Verify readability at real card/inspection sizes and choose an existing-art badge for the expansion. Source art can contain superseded text; rules descriptions/tooltips must explain the authoritative behavior without editing historical scans.

### Persistence, rewind and visibility

No old-rules engine, old action replay adapter, save migration or legacy expansion-format support is requested. Existing games/logs may fail or change meaning under the new rules; do not delete/reset live data without a separate instruction. A clear obsolete-rules response is distinct from supporting old gameplay. Keep browser freshness rejection via the rules version.

For new games, every persistent rule effect must reconstruct from config plus actions: activation state, attachments, event pots/expiry, weather, force availability, prisoners, VP, streak and per-turn achievement counters. Do not derive a past action from today's ruler/loyalty/rank. Keep history and replay projections private even at game end; hand-sale/Confidence Failure/free-hand-discard choices must not reveal other hand contents through options, contexts or history rows. A public card returning to hand does not grant permission to expose the entire hand.

Rewind must restore decision actor, action costs/used hosts, attachments, prisoners and pending effects together. No rewind across a newly exposed private choice in normal games. Reload midway through someone else's purge, payment, interrupt or activation must notify and show the actual next actor. Two browser tabs must converge after each such boundary; same actor does not imply the same editable decision context.

## Verification plan and baseline evidence

Fresh baseline checks completed before any implementation changes:

- `cargo test --manifest-path PPF/engine/Cargo.toml`: 56 passed.
- `cargo test --manifest-path PPF/engine/Cargo.toml --features python`: 58 passed.
- `npm --prefix PPF/vuePPF test`: 9 passed.

Those tests establish the current baseline only. Several deliberately assert superseded behavior (free offers, optional Bribe loyalty, direct cull discard, army-only regional lead). Update those expectations with source-based scenarios, not only new tests that bypass the old ones.

Required lasting regressions, grouped by behavior:

| Area | Independent outcomes to cover |
| --- | --- |
| Trades/Gifts | Hand sale accepted/refused, seller pricing, insufficient buyer money, full hand vs Harem, no military doubling of a negotiated price, completed purchase costs an action, no free transfer option; Gifts transfer with filled slots, rank bounds/Badal decision and economic free-action/card-use accounting. |
| Tax | Army-only actor rejected; local-tribe ruler tie-break; target with local tableau but no tribes/roads eligible; target with only old-style roads/tribes ineligible; shelter; market-only targets; split player/market collections; exhaustion; Famine. Use the PDF's rank-3 Herat example as a worked scenario. |
| Money | Double market vacancy, chosen row for odd payment, every rupee conserved except explicit gains/removals/debts; paid-to cards blocked; Overhead and event pots including rounding. |
| Intelligence | Optional center vs each free band; multiple same-color spies limited per band; travel through bands and across courts; same-location adjacency combined with extended Travel; Counter-Espionage budget across cards; mandatory Bribe loyalty with coup/recycling/debts. |
| Purge/Honeymoon | Left-first wrap includes every seat, forced hand return beyond limit, old-hand free discard, no action/bonus/repeated debt; all spies gone before Honeymoon debt; gifts preserved; chained Leveraged shortfalls resume correct player; active/inactive Capability and augment cleanup differ. |
| VP/Topple | Every sequence listed above, non-loyal spy scoring, sole-loyal +2 vs multiple loyal players, final-success points, failed/discarded-final VP winner, military/rupee/full ties; preview matches actual hypothetical next Topple in every regime. |
| Setup/data | 2–5 players, 147-card combined pool, no Wazirs in draw pool, 50+8N recipe and four Topples; seven regular cards match faces; all 27 capability requirements; 60 front mappings without base/Topple collisions; 14/12/12 physical limits and 10/8/6 opening pools. |
| Wazirs | Ruler needs tribe; immediate transfer on army/tribe/loyalty/star/money changes, exact tie, unused host/effective rank, free action uses action mode, mixed Consolidate choices/cost/recycling, all six printed action pairs. |
| Headlines | One focused source-based scenario per card, plus shared failures: sabotage vs automatic cleanup, reserve exhausted, absent ruler, partial available units, multi-seat private discard/payment, duplicate persistent pots, next-Topple expiry, weather countdown, cancellation of Isolationism and resumed cleanup. |
| Capabilities | One activation and effect scenario per card; persistent effect survives qualification loss; optional activation; event-triggered activation; action twice vs Special Action once; active/inactive purge behavior; all host departure paths; rank cap and effective-rank prices/debt. |
| Reactions/combat | Both cancellations preserve action/cost and prevent effects; eligible reaction/pass/handoff/reload; pirates take once per Commerce; Jihad tribes move/defend/pay casualties/trigger Overthrow as intended; Guerrilla with effective ranks; Safe House, prisoners and recycled cube supply invariants. |
| Native adapter/site | Preview opaque on reveal/handoff, correct private projection on every new decision, retries idempotent, wrong seat/stale/version rejected without mutation, late reaction racing with next move, departed seat terminates, normal/practice finish and VP standings, save-before-notify. |
| Browser | Actual click paths for every new choice; optional center/activation not auto-selected; long card areas, keyboard/inspection, translated labels, native failures retain draft, same-seat decision boundaries, every replay exit, reload midway through reaction and hand sale, two independent accounts/tabs. |
| Full game | Deterministic action replay and native projection tests; expanded 2–5 player randomized completions with invariants; representative late-game save/transfer/rewind size and load/replay CPU; final game playable through normal controls. |

After engine changes run native engine+adapter tests, rebuild the binding, run `manage.py test tests.test_ppf_setup`, the affected shared creation/option-display tests, frontend tests, and the production frontend build. Browser and payload measurements are required before calling the expansion playable. Do not repeatedly broaden tests without a new reason.

## Implementation order

1. Record the interpretation choices above and complete typed card/asset metadata. Keep rules transcription separate from this report.
2. Correct base transfers, Tax, money, intelligence, loyalty and culling/debt behavior with small regressions.
3. Implement revised Nation Building scoring, projections, standings and removal of superseded Weak States.
4. Add expansion selection/setup, identifiers, dynamic force pools, Wazirs and augmented ranks.
5. Add resumable Headlines, persistent events and all per-card scenarios.
6. Add capability activation, passive/Standard/Topple powers, then reaction windows, prisoners and Jihad. Test their interactions with base fixes, not just isolated effects.
7. Complete FCM-style option integration, help, contextual UI, history/replay and finish behavior; build and exercise the full lifecycle with real local accounts.

The initial audit preceded implementation and fresh validation. The subsequent reread and online research are recorded in [RULES_CLARIFICATIONS.md](RULES_CLARIFICATIONS.md). Owner-approved interpretations are listed there; distinguish them from verified designer rulings. Implementation evidence follows below.

## Implementation evidence — 2026-12-11

The implementation covers B1–B13, cumulative Nation Building, all six Wazirs, all 20 Headlines, all 27 Capabilities and all seven additional regular cards. Full Khyber Knives requires Nation Building; Badal remains independent and Wazirs alone remain supported. The existing expansion artwork supplies all 60 fronts; no new raster assets were needed.

Rust remains the single rules source. Expansion effects and their resumable choices are grouped in `src/state/expansion.rs`; the existing coordinator handles ordinary actions, payments, debt and cleanup. Django carries configuration, permissions, persistence and notifications. Vue renders native legal choices, public event effects, Wazirs, augments, captives, effective rank, available supplies and VP. Creation, rematch and lobby/game-page labels use the same normalized options.

The [rulebook](rulebook.md) now transcribes the complete living PDF, including Khyber Knives, glossary and historical notes, preserving all 132 distinct numbered rule references. The source transcription remains separate from the [approved interpretations](RULES_CLARIFICATIONS.md). Engine, card-identity, asset and test documentation were updated as well.

### Measured full-game behavior

A local five-player full-expansion/Badal game on the final native build completed in 271 native decisions. Its configuration plus action log occupied 6,376 bytes (compressed log: 1,030 bytes). Its final projected view occupied 10,988 bytes (2,118 compressed). Reloading from the full log took a median 0.550 ms, maximum 0.683 ms over 30 runs. Generating every replay position took 132.502 ms: 3,109,343 bytes raw, 38,734 compressed. The Python/native measurement process peaked at 98,304 KiB; that is process memory, not browser memory. These local measurements are evidence for this representative log, not service latency guarantees.

The public API regression completes 12 deterministic full-expansion/Badal games across 2–5 players and three seeds, checking replay equality, cube limits, physical cylinder limits and spectator privacy along the way. Focused scenarios separately assert printed activation thresholds, each Headline's effects, each Capability's behavior, Wazir costs/action modes, prisoner release, reaction costs and continuations, Jihad group/casualty selection, revised scoring and the owner's per-turn Cruelty correction.

### Completed automated checks

- Rust with the Python adapter: **151 passed** (148 unit scenarios, two API tests, one test completing 12 expanded games). This includes 15 base living-rule regressions and 55 focused expansion regressions, plus flow and adapter scenarios.
- Strict Clippy: `cargo clippy --all-targets --features python -- -D warnings` passed. `cargo fmt --check` and whitespace checks passed.
- Frontend: **15 tests passed** after the final browser fixes. The official `node tools/build_vue.mjs` production build completed for all 16 clients again. Existing warnings in unrelated clients were left alone; generated lockfile churn was removed, and generated bundles/binaries remain ignored build output.
- Django on the final rebuilt binding: **26 PPF tests passed**, covering setup, permissions/stale writes, new module selection, private sales/events, departures, tied scored results, rewind and replay. The closest existing recipient-language notification test also passed after extending its shared result-label translations.

### Site and browser evidence

Two independent local accounts created, joined and started a full Khyber Knives/Badal game through the real endpoints. Browser clicks completed loyalty selection, a market purchase and turn handoff; the next account saw the purchased hand only as a count. All card fronts loaded, and the browser reported no console errors on these paths. Creation/rematch dependency controls and option badges were checked as well.

A second disposable multiplayer game was advanced through 51 legal fixture actions using the mutating endpoint with outbound notifications mocked. In the browser, purchasing Confidence Failure handed the private discard to the other account, hid controls and hand identities from the buyer, saved the discard, and resumed the buyer. Reload and historical replay preserved the other hand as a count and exposed no legal options. This is a real endpoint/browser handoff check; the setup sequence was advanced programmatically, not manually clicked in full.

A disposable practice game completed through the endpoints; the browser displayed its final VP/military/rupee ranking. Replay reload, moving the slider to the opening, and returning to the live final position succeeded. The finished game's database `gameData` was 5,466 bytes (669 compressed), with no remaining rewind data. The event game's `gameData` was 2,188 bytes (533 compressed), with 90 bytes of rewind data. Approximate browser heap readings were 6 MB at finish, 10.5 MB during replay and 11 MB after closing replay; garbage collection was not forced, so these are snapshots, not retained-memory or leak measurements.

The show-page shell was compared in-browser with WEB. FCM supplied the module-option and complex-flow implementation references; available local FCM sample games had unrelated loading/script failures, so they did not provide a clean final visual comparison.

The compiled production page was also loaded with source mode disabled: Django served the built JavaScript and CSS, the finished position displayed correctly, every loaded image resolved, and the Rules link returned the living PDF as `application/pdf`. No browser console errors were reported. Approximate heap on that compiled page was 2.75 MB. The existing notification recipient-language test and new shared-place/departed-result translation regression both passed.

### Follow-up: complete manual multiplayer game

Disposable multiplayer game 334 was created, joined, started and played to its rules-based end through rendered browser controls in two independent account sessions. All **194 native decisions** were selected by the operator through the page, including loyalty setup; this game used no injected state, legal-action setup prefix, endpoint move script or automatic move-selection loop. The click driver only located explicitly chosen controls. Browser reloads checked persisted handoffs and the finished result.

The game exercised regular purchases and plays, augment purchases and extra military/political/intelligence impacts, voluntary cylinder recycling, road choices, Capability activation during a pending play, Commerce, split player/market Tax, purchased and automatic Headlines, sabotage, isolation, Wazir Consolidate and regime change, and effective-rank host selection. The first Russian supremacy awarded 3 VP, cleared the map and all spies, and handed the Honeymoon to the other player first. Both players returned their entire tableau to hand beyond hand limits and freely discarded cards. Attached augments were discarded, active Capabilities survived, and the augmented Leveraged Bandits cost 3 rupees to return. Free cull discards did not grant the ordinary two-discard bonus.

After rebuilding their tableaus, the players contested supremacy again. An active Dynasty Building and a Wazir's extra tribe changed the final Political preview from British to Russian supremacy. Purchasing the second successful Russian Topple ended the game with **6 VP to 0**, matching the preview and both accounts' reloaded standings. The database marked the game finished and the correct seat as winner; rewind data was cleared. The saved position occupied 7,266 bytes (1,214 compressed). All 195 replay positions were reconstructed for each participant and a spectator: other hands remained counts and replay exposed no legal moves. Browser controls also visited the opening and a Honeymoon position, then returned to the live finished position.

### Follow-up: targeted browser coverage

The following disposable positions were reached by replaying legal native actions through the public turn endpoint. These **setup prefixes were programmatic**; the listed checks then used rendered controls, saved their choices and verified them after reload. They supplement the complete manual game rather than representing additional manually played full games.

| Local game | Browser-verified behavior |
| --- | --- |
| 335 | Wazir Consolidate selected two units, placed a tribe and an army, and charged 4 rupees. |
| 336 | Harem activation interrupted a card play and resumed its pending road placements. |
| 337 | Augmenting Claude Wade from rank 2 to 3 required and saved the extra spy placement. |
| 338 | Man on the Inside cancelled the attempted action and consumed the chosen spy. |
| 339 | Dungeon captured a spy, handed off an immediate release and placed it on its owner's card. |
| 342 | Jihad selected a tribe-only group, moved, joined a friendly army, selected a tribe casualty, completed combat and saved the turn. |
| 344 | Gifts transferred two rupees directly between players. |
| 345 | One rank-two Tax action collected from a local market card and an eligible opponent. |
| 346 | Travel offered a free Prize band and accepted the explicit choice to stay in the center. |
| 347 | One rank-two Counter-Espionage action removed spies from two different cards. |
| 348 | Supply Raid cancelled Campaign and paid two rupees to the correct market cards. |
| 349 | Two independent multiplayer accounts negotiated a paid hand sale, privately chose the seller's card and price, reloaded at the buyer response, accepted and preserved hand privacy. The Military regime did not double the negotiated price. |
| 351 | A failed Topple handed culling to the other player, returned Jan-Fishan Khan from tableau to hand, allowed a free discard of the older Madali Khan hand card, and resumed the triggerer's turn. Reload retained the returned card, removed the freely discarded card and preserved money. |
| 352 | Independent multiplayer accounts tested both a seller refusing the request and a buyer refusing a quoted price. Neither changed money or hands or spent an action; the buyer's legal actions matched the original position before ending the turn. |
| 353 | Bribing the Russian Patriot Panjdeh Oasis automatically changed British loyalty to Russian, discarded the player's British Patriot William Moorcroft, cleared an existing Gift and charged four rupees. There was no optional loyalty decision. |

The browser pass found and fixed actual UI defects: Campaign highlighted both empires' army piles instead of only the defender; placement confirmation said only Yes; Travel/Counter-Espionage displayed a placeholder or stale source card; utility panels did not receive/return keyboard focus or close with Escape; an action menu could extend above the viewport and lose focus on dismissal; augment inspection incorrectly said Inactive. Regression tests cover the changed decision labels, army targeting and actual utility-component focus behavior. Menu positioning, dismissal and augment inspection were rechecked in-browser.

One local preview returned a SQLite database-lock error while fixture tests mutated different games concurrently. The saved game and previous draft choices remained intact, and retry succeeded. Subsequent coordinated saves and reloads passed. This was local development database contention; no shared database or mutex behavior was changed. Editing Vue source during testing also reset unsaved development drafts through hot reload, so moves were replayed through controls after source edits settled.

### Follow-up: presentation

Desktop Chrome was checked at **1024×768 and 1366×768**, with application/map zoom at **50, 75, 100, 125 and 200 percent** at both widths. The page had no horizontal overflow; enlarged maps scrolled inside their container, including a real mouse-drag test at 200 percent. Crowded legal positions with a ten-card tableau and up to fifteen visible cards in a court wrapped within the page. Ordinary cards and attached augments were inspected with actual keyboard focus.

Actual Enter, Tab and Escape events checked Chat, Bug, Notes, History, Rewind, Votes and card action menus. Focus entered the opened panel and returned to its opener on close. A menu previously clipped at -13 pixels was rechecked at an 8-pixel visible boundary. Finished standings and keyboard replay navigation were checked at 1024 pixels. German locale loading and date formatting worked; untranslated PPF labels fall back to English in the existing catalog. English was restored after the locale check.

After the final production build, game 334 loaded the built `main.js` and `main.css`, with no Vite script. Its 6–0 result, all 52 loaded images, the living PDF, actual Notes keyboard behavior, a crowded card menu and the corrected Travel heading passed again without browser console errors. The local source flag was temporarily disabled for this check, then its exact original value was restored and the managed web process restarted. No additional test web server was left running.

PPF's initial process-compose failure was caused by the earlier test Vite process holding its port; an earlier test Django process also held the web port. Only those stale test processes were stopped, and the existing process-compose PPF and web processes were restarted. The user's worker and other services were left running.

Manual browser checks do not exhaust every card combination, locale, viewport or interrupt sequence. Firefox, Safari, phone layouts, operating-system screen readers and native browser UI zoom were not tested. No live outbound notifications were delivered. The Shere Khan solo variant, bots, tournament support and old-rule compatibility remain outside the requested scope. The work has not been deployed and existing games have not been deleted or migrated.
