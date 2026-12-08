# jcs-engine

Rust rules engine for John Company, 2nd edition (3-6 players). Same shape as `PPF/engine`:
`State::new(config)`, `legal_actions()`, `apply(&action)` (returns a new state or an error,
never mutates), `view(seat)` (hides facedown blackmail, the RNG seed and deck orders),
optional `wasm` feature. Seeded splitmix64 RNG; the engine rolls dice and shuffles.

Scenarios: 1710, 1758, 1813, Long 1710. Binding transfers are explicit actions any seat may take.

## Status: PARTIAL

Implemented: setup (all scenarios), London (attrition, retirement, prestige, spouse
compliance), Family, new shares, Hiring (incl. Chairman election), Company Operation
(Chairman, Trade/Governor General, Shipping, Military, Presidencies: trade, commander
deploy, governors; China), Bonuses, Revenue (expenses, loans, Royal Protection,
dividends), turn loop to game end.

NOT implemented (pass-through stubs in `src/stubs.rs`):
- Parliament and the Vote phase (laws, dilemmas, policy dial, opposition, taxes), including
  the Deregulation vote (the Deregulation call can only be declined).
- Events in India (storm die, event tiles, region loss, attacks on the Company, Elephant's March).
- Upkeep refresh steps (only the turn counter advances).
- Final scoring, failure cards, winner.
- Firms (formation, strategy, expenses, dividends).
- Blackmail windows and effects; scandal play.
- Transfers other than cash.
- Tests of the rulebook worked examples (loot division is coded but not unit-tested).

Tests: `cargo test` runs random playouts for all scenarios and 3-6 players, illegal-action
immutability, determinism, cash transfer, view hiding. Clippy clean; wasm32 check passes.

## Rule interpretations
- Chairman setup card gives one Chairman slot piece (no extra court share); "2 Prize" is one piece on prize slot 2.
- "Commander ... in X Presidency" on a setup card means a commander plus a writer there.
- Out of family pieces: the engine auto-takes from the lowest-VP prize slot.
- Letters of Introduction is a flag on `Retire`; spouse discounts apply automatically once per season.
- Promise cards are transferable; only nepotism consent and vote-with-enterprises have effect.
- Military Oversight skips the nepotism consent; Board of Control is offered per major office only.
- Local alliances: once per turn.
- Sepoy Recruitment: regiments are free of expenses (reading of the rule text).
- A repeat family action with nothing left to buy is skipped.

## Data TODOs
- Prize slot 1 VP is unprinted (0 used).
- Scenario last turns read from the printed bars (`TODO(data)` in `setup.rs`).
- Border shape marks and redirect arrow shapes, read by eye from the board image (`BORDER_SHAPE`).
- Firm value track values are not in the data files.
- Foreign Invasion tile shape.
- Elephant tail/head reading of the setup art.
- Policy dial and northernmost-order ranks were read from images, not data files.
