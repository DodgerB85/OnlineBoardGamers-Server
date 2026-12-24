# Undaunted: Normandy — implementation rules notes

Authoritative rules source: `UND/static/UND/rules/undaunted_normandy_rulebook.pdf` (Osprey Games rulebook, included under static rules).
Scenario setup for scenarios 1–21 comes from the original browser prototype's `Scenarios.js` with card IDs mapped to the modular catalog card IDs.

## Base rules implemented

- Round: draw 4 cards, choose initiative cards secretly, reveal simultaneously (highest initiative takes the marker; ties keep the current holder; chosen cards go to discard), then both players take a turn in initiative order.
- Turns: play cards one at a time from hand to the play area, or hunker down (return a card to supply). At end of turn, remaining hand and play area go to discard.
- Actions: Move, Guide, Scout, Stalk, Bolster, Command, Conceal, Control, Inspire, Recon, Target, Attack, Suppress, Blast, Hunker down. Action values and squads are read from the modular catalog.
- Fog of War cannot be played or hunkered; only Recon removes it from hand to the eliminated pile (then draws one).
- Suppressed counters: playing a card of a suppressed unit flips the counter ready and consumes the card without taking the action. Hunkering a suppressed unit's card does not flip the counter.
- Off-board units enter at their matching reinforcement/spawn marker before taking a card action (never on hunker down).
- Combat: base defence + tile cover + range bonus (no range bonus for Blast). Dice are 0–9; a 0 always succeeds. Hills use cover 1 when the attacker is also on a hill or when the attack is a Blast; otherwise 3.
- Casualties: remove a matching card from hand, then discard, then deck (then shuffle the deck), otherwise remove the combat counter from the board. Attack/Suppress/Blast are one roll per target; Suppress only suppresses with no casualty.
- Win conditions: objective points, pinning (no opposing Rifleman counters on the board), both sides pinned (most points, ties to the initiative holder), and Beyond All Hope (a points side with no Rifleman cards left outside the eliminated pile counts as pinned and loses if the opponent has an objective-pin goal or leads on points). Scenario 14/18/21 use their custom conditions below.

## Asynchronous initiative

The tabletop round simultaneously reveals initiative cards. Online play keeps that secrecy with a commit/reveal protocol instead of the prototype's host-side race:

1. The US player draws 4 and commits a salted SHA-256 hash of their chosen card.
2. The Axis player draws 4, commits their card and immediately reveals it (the US choice is already locked).
3. The US player reveals their committed card and both cards resolve together.

The forced reveal is automatic when the US player's client loads or receives the turn handoff. Determined actions that reveal no hidden information stay local until End Turn (Undo/Reset Turn work); hidden draws, dice rolls and handoffs save immediately and move the Reset Turn checkpoint past the reveal.

## Scenario-specific interpretations

- **10, 19 — Radio intel:** the US may take Control on the radio tile without changing VP while it does not yet control it; once the US already controls the radio tile, further Control actions add +1 VP each (no enemy counter on the tile). Axis control does not add VP.
- **13 — Night Owls:** four US A-squad cards (two Riflemen, two Scouts) start in the eliminated pile as printed.
- **14 — Paratrooper at Sainte-Mère-Église:** river bank tiles 13A/14A/15A cannot be occupied; 17A and 18A are the two bridges. The radio tower tile 2B does not add VP; instead US Bolster actions require US control of 2B. A killed US Scout C card returns to supply instead of being eliminated. A US Rifleman or Machine Gunner counter moving onto the church tile 1B becomes the rescue squad; moving it to the A/B extraction tile 8A wins for the US. Axis wins by pinning the US or by removing the entire rescue squad.
- **15 — Castle Itter:** the setup uses the extracted coalition card lists (US A/C squads alongside the Axis A/B squads); tile 1B follows the hill 3/1 cover rule.
- **18 — Trapped:** the two hill-unit cards missing from the prototype's piles (US Rifleman B5 and Machine Gunner B3) are restored to the US starting deck so every hill-unit card is present. Hill units (Rifleman A/B and Machine Gunner A/B) cannot be hunkered or taken from supply. Reaching the safe house tile 1B rescues a hill unit. The US wins when two hill units are rescued; Axis wins when fewer than two can still make it (rescued plus hill units still able to reach the safe house is less than two).
- **20 — Utah Beach:** water tiles keep cover −1. German Machine Gunners are stationary (cannot Move or be Guided) and may only Attack/Suppress from a BUNKER1 tile against tiles in a lower-numbered row (up the map). Axis decks have no Scouts as printed.
- **21 — The Great Escape:** the US takes a pre-turn (draw 4, use up to three cards; the fourth card and play area are discarded), then round 1 starts normally with the printed US initial initiative. US units inside Stalag Luft III (1B) may only use Move/Scout/Stalk (movement); US command cards cannot use Guide/Bolster/Inspire until a US unit has left 1B. US counters inside 1B cannot shoot and cannot be shot. Attacks require line of sight (a line between tile centres that does not cross an EMPTY tile). Hunkering a US unit card while its counter is on exit tile 7A, 9B, 5A or 12B escapes that unit: all remaining cards of that unit outside the eliminated pile move to supply and its counter leaves the board (a Scout must therefore still have another card in hand to hunker). River tile 14A cannot be occupied; 17A is the bridge. When every possible US unit has either escaped or all of its cards are in the eliminated pile, score the number of cards of escaped units in supply (max 23). The printed scenario is a two-game match; in a single online game the US wins with 12 or more escapees and Axis wins below 12.
- **Scenario 21** starts with no eliminated cards and pre-scouted exit tiles as extracted.
