# ppf-engine

Rust rules engine for **Pax Pamir, first edition (Sierra Madre Games, 2015)**.
It follows `PPF/rulebook.md` and the printed `Pax_Pamir_Rules_5.1.2015.pdf`,
using the card faces in `PPF/assets/cards/fronts` for the 93-card deck.

The crate is plain Rust plus `serde`. A `wasm` feature adds a thin wasm-bindgen
wrapper, the same split used by `bob-app/engine`.

## Build and test

```sh
cd PPF/engine
cargo test
cargo clippy --all-targets
cargo check --features wasm --target wasm32-unknown-unknown
```

Django loads the `python` feature as `PPF/ppf_engine.so`; build it with
`sh build_native.sh`, or run `PPF/Compile_Engine.cmd` on Windows (it writes
`PPF/ppf_engine.pyd`). `src/python.rs` replays a saved `{config, log}` and
returns the viewer's projection.

`rust-toolchain.toml` installs the wasm target. To build the browser package
after installing wasm-pack:

```sh
wasm-pack build --target web --release --no-pack --out-dir <front-end>/src/engine -- --features wasm
```

## What is implemented

- Setup: 2-5 players, 40 + 8 per player cards, four topples, six-stack deck
  build, 12-card market, four rupees, five two-sided Loyalty cards with seating
  numbers, starting Favor cards.
- Turn: two paid actions, unlimited free actions of the current Regime, one
  action per card per turn, Done, cleanup, turn order, and explicit
  money/hand-card offers.
- Standard actions: Discard, Purchase, Play, including column costs, doubled
  purchase costs in Military Struggle, vacant-spot payments, rupees on cards,
  the "two discards for a rupee" bonus, hand and tableau limits.
- Play: left/right placement, negotiated tribe payments, Patriots and Loyalty Change,
  Garrison / Informants / Leveraged / Regime Change impacts, all four modes of
  unit placement, road-connection choice, component limits.
- Special actions: Travel, Counter-Espionage, Bribe (including coup), Assassinate
  (including Strawman and Loyalty Prizes), Commerce, Gifts, Tax, Campaign
  (move, roads or baggage train, Intel, army losses, Overthrow).
- Influence, Favor holder and all three Favor bonuses, Supremacy, Topple
  resolution, final-Topple tiebreak, failed-Topple purge, cleanup.
- Optional rules behind config flags: Nation Building (Honeymoon and two
  consecutive supremacies), Weak States and Badal tokens.
- Hidden hands in per-seat views; deterministic seed replay; JSON actions.

## State and decisions

The engine is a state machine. A compound move is a chain of small decisions
(`TravelStep`, `CampaignAttack`, `TaxAmount`, ...). `legal_actions()` returns the
complete list for the current decision; `apply()` only accepts one of those.
This keeps the server and a future front end from re-implementing legality.
Rulebook choices are decisions too: `recycle` (which cube/cylinder to give up),
`leveragedChoice` (cube or tableau card), `badalSpend`, `badalTake`,
`badalSource`, `honeymoonCard`/`honeymoonDisposition`,
`playPay`/`discountAmount`/`discountResponse`,
`campaignConsent`/`consentResponse`, and `offer`/`offerResponse`.

Card ids are 0-based (`0..92` are the printed cards 1..93, `93..96` are the
four topples). Views expose both `id` (use this in actions) and `number` (the
printed card number, for card art).

## Protocol

`State::view(Some(seat))` returns one JSON object. It contains:

- `over`, `winner`, `endReason`, `regime`, `turn`, `turnOrder`,
  `currentPlayer`, `topplesLeft`, `deck`, `discard`.
- `players`: loyalty, rupees, hand (objects for the viewer, a count for other
  seats), tableau, prizes, gifts, cube count, stars, shelter, limits, influence.
- `market`: two rows of card/rupees/blocked or `null`.
- `locations`, `connections`, `spies`, `favor`.
- `toppleOutcomes`: for each regime, what a topple would do now: `{empire,
  player}` (`player` null on an influence tie), `{empire, honeymoon}` under
  Nation Building, `{tieBreak}` when no topples are left, or `null` (play goes
  on). `null` as a whole until setup ends.
- `flags`, `badal`, `badalBank`, `badalTakenThisTurn`, `lastSupremacy` for the
  optional rules.
- `decision`: `{player, kind}`, `context`: the half-finished move (card,
  location, steps, target, `null`), and `options`: the legal actions for that
  seat.
- `events`: short strings from the last applied action.

Arrays use the same order everywhere: players by seat index, empires
`britain, russia, afghan`, locations `transcaspian, persia, herat, kabul,
kandahar, punjab`. `options` are only filled for the seat that must choose;
Django always uses a concrete seat, including for administrative seat switching
and replay. A seat number outside the game hides all hands and options. The
engine's unscoped `view(None)` is for rules tooling only.

Actions are serialized with `serde`. Examples:

```json
"done"
{"purchase":{"row":0,"col":0}}
{"play":{"card":12,"side":"left"}}
{"ability":{"card":4,"ability":"travel"}}
{"card":7}
{"spy":{"card":7,"zone":"center"}}
{"step":1}
{"attack":"army"}
{"loyalty":"russia"}
{"amount":1}
{"recycle":{"tribe":0}}
{"recycle":{"army":0}}
{"offer":1}
```

A new game starts from a tiny config:

```json
{"players":3,"seed":123}
```

Optional rules are off unless asked for:

```json
{"players":3,"seed":123,"nationBuilding":true,"weakStates":true,"badal":true}
```

The browser sends options unchanged in `actions`, together with the saved
`latestUpdate`, `rulesVersion`, and an `actionID` it keeps across retries.
`preview` validates the batch and projects the next decision for its acting
seat. When the last choice draws a card, hands off to another seat, reveals
setup loyalties, or ends the game, preview returns only `{"commitRequired": true}`.
`move` persists the batch and returns the committed projection. Both operations
reject any choice after a boundary, including in practice games.

The private save contains the `Config` (`players`, `seed`, optional-rule flags)
and an append-only timeline. The native engine derives each replay step from
its decisions. Resignation and kickout are system events. Rewind events point
to an earlier length of the active action log, preserving the original moves
in replay. Earlier saves with a plain action log still load. The history index
contains projected entries, and a replay link returns the board and history
through that step. `RULES_VERSION` is in `state.rs` and must be bumped when
rules or setup change.

## Card data

`src/cards.rs` is generated from the 93 card-front scans and has been audited
card by card against all 93 images (see [CARD_AUDIT.md](CARD_AUDIT.md)). First-edition cards have icon abilities and
no per-card rule prose, so the data is the printed attributes only: name,
location, mode, rank, Patriot band, Loyalty Prize band and the ordered
middle-row slots (actions and impacts).

The map in `src/map.rs` is read from the mounted board: eight connections
between the six locations, including Khyber and Bolan.

## Optional rules

All three base optional rules are behind `Config` flags and default to off.

- `nationBuilding`: a Supremacy before the 4th Topple does not end the game the
  first time. It triggers the Honeymoon: all map/connection units are removed,
  all Gift cubes are returned, and every player culls their entire Tableau
  (discard or take into hand, as in a purge). The same Empire must then achieve
  Supremacy a second consecutive time before the 4th Topple; the 4th Topple
  still ends the game normally. `lastSupremacy` and the Honeymoon decisions are
  visible in the view.
- `weakStates`: an Empire no longer needs at least one unit of every Mode.
- `badal`: the ten red discs are Badal tokens. The bank starts with 10. A player
  whose personal cubes or Tableau cards are eliminated by another player may
  take one token, at most once per opponent turn; if the bank is empty they
  choose a player to take it from. Spending a token raises the effective rank
  of a rank-based Special Action by one, to a maximum of 3, and returns the
  token to the bank. Acquisition and spending are explicit decisions.

## Negotiations and Consent

The mechanical parts of G1 are explicit decisions filled by the other player:

- `offer` -> `offerRupees` -> `offerCard` -> `offerResponse`: the current player
  proposes giving rupees and/or one hand card to another seat. The recipient
  accepts or declines. On acceptance the rupees and card move; a card needs
  hand room.
- `campaignConsent` -> `consentResponse`: when a Campaign wants Intel, the
  attacker can ask the owner of a spy at the attack location. That owner accepts or declines
  in `consentResponse`; only an accepted consent enables the Intel bypass.
  Asking a second owner after a refusal is allowed until the attacker gives up
  or one owner consents.
- `playPay` -> `discountAmount` -> `discountResponse`: when playing a card with
  tribes in its location, the current player may propose a lower payment to
  each tribe owner. That owner accepts or declines; a decline means the full
  printed payment for that owner. The play happens only when the agreed total
  is affordable; otherwise it is cancelled with no payment and no action spent.

Offers are made from the Turn menu and do not consume one of the two actions.
They are available whenever the current player has something to give and a
recipient can take it. The play-cost negotiation is part of the Play action.
The engine does not allow an offer during another player's decision, and a
recipient can decline but not counter-offer in the same prompt; they can make
their own offer on their turn. Conditional bundles that mix a transfer, a
discount and a consent are separate proposals, so only the executed transfers
and consents are binding.

What remains table talk is promises and any part of a deal that is not a
payment to a tribe owner, money transfer, hand-card transfer or Intel Consent.

## Interpretations and known gaps

These are deliberate, and none changes the common case:

- **Component recycling is a decision.** When a placement needs a unit and the
  supply is full, the engine pauses with `recycle` and lists every legal own
  cube or cylinder source (tribe, spy, gift, army, road). The player picks one;
  the placement continues. Gift placement and a Bribe coup use the same choice.
- **A Leveraged shortfall is a decision.** The owner pays what they can in
  rupees, then `leveragedChoice` asks them, once per unpaid rupee, to remove a
  personal cube (tribe, spy or gift) or discard a tableau card. Nothing is
  picked automatically.
- **Badal acquisition and spending are decisions.** A harmed player chooses
  whether to take a token (and from whom when the bank is empty), and each
  rank-based Special Action asks whether to spend tokens before it runs.
- **Campaign attacks where the armies end up.** E12 runs move, then defender,
  then attack, so the attack (and the Intel consent) is at the destination when
  armies moved, otherwise at the location picked in step 1.
- **A card may act on the turn it is played.** Playing it does not count as the
  card's one action (E1).
- **Bribing a foreign Patriot leaves the Loyalty change optional** ("may enact",
  E7); a declined change keeps the Patriot, which counts for its own Empire.
- **The starting Loyalty card is discarded on any Loyalty change** (E4), so its
  +1 influence goes with it; a player left with no Loyalty card, Patriot or
  Prize defaults to Afghan (glossary, LOYALTY).
- **European Arms has no rank cap**: a rank-3 attack can be boosted to 4.
- **Done is allowed at any time**, including before two actions. The rulebook
  says both "up to two" and "at least two"; passing an empty action is the
  practical reading.
- **Travel onto a banded card** forces a band when one is free. If both bands
  already hold the mover's spy, the spy stays in the centre (the rules do not
  cover that state).
- **Own-tableau band spies never arise**: Travel only places a band spy on a
  card not on your tableau, and Bribe moves your band spy to the card centre.
- **Khyber Knives** is not implemented. The three base optional rules are
  behind the config flags above.
- **Leaving/kickout is server-side.** The engine has no `Leave` action; the
  server keeps sending legal passive choices for that seat (normally `Done` at
  `Turn`, and the passive option where `Done` is not legal).
- **Setup Loyalty choices are applied in seat order.** Only the chooser can see
  their own committed Loyalty until all choices are in. The chooser's projection
  also exposes `context.seatNumbers` (empire -> the card's printed seating order
  number) so the screen can show which orientation starts earlier. The projection
  hides influence and Favor that could reveal another seat's choice.
- **No round counter or event animation data**; `events` is a short log for the
  UI and `turn` is the seat index in `turnOrder`.
