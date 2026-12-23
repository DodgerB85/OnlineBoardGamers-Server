# ppf-engine

Native Rust rules engine for **Pax Pamir, first edition**, following the
[Living Rules v1.2, May 1, 2016](../Pax_Pamir_Living_Rules_%281.2%29.pdf),
[rulebook transcription](../rulebook.md), expansion card faces and
[owner-approved clarifications](../RULES_CLARIFICATIONS.md).

Django stores the private configuration and action timeline; Rust owns legality,
resolution, previews and per-viewer projection. Vue renders the native options.
PPF ships no browser Wasm. See [the Rust integration guide](../../docs/rust-backend.md).

## Build and verification

```sh
cargo test --manifest-path PPF/engine/Cargo.toml
cargo test --manifest-path PPF/engine/Cargo.toml --features python
PPF/engine/build_native.sh
.venv/bin/python manage.py test tests.test_ppf_setup tests.test_ppf_options --noinput
npm --prefix PPF/vuePPF test
```

Speed: `cargo run --release --example rollout [games]` times random playouts
and prints a hash of every game; a speed-only change must keep the hash.
Search and self-play use `State::apply_legal` (no legality re-check).

Training helpers live in `src/state/rl.rs`; Django does not use them:
`action_index` (fixed numbering below `ACTION_SPACE`), `State::observe`
(per-viewer features, nothing hidden leaks), `State::determinize` (re-deal what a
viewer cannot see, for information-set search), `State::state_hash`, and `VecEnv`
(many games stepped on threads). The Python binding exposes `VecEnv` with the GIL
released. A game with no legal action before its end, or longer than
`MAX_STEPS` (about 3x the median game), is an engine bug or a stall: `VecEnv::step`
and the rollout bench stop with an error that holds the config and log to replay;
self-play keeps a game stopped at `MAX_STEPS` as a stall (see below) and lists it
in `stalled_games`; a game that panics is skipped and listed in `failed_games`.

Self-play training (ported from bob-app): `src/az.rs` is PUCT search over
`worlds` determinizations per decision, `src/net.rs` the MLP forward pass,
`src/bin/selfplay.rs` writes samples and plays evals, `train/az.py` runs the
loop (`--check` self-tests it). Best-move play skips a move that returns the
game to a position already seen (start an action, then cancel it).

### Value discount (since 2026-12-15, run `az2`)

Why: in run `az1` (gen 240-330) self-play kept hitting `MAX_STEPS`. Replaying one
(gen 330 game 75) showed the leader at 0.95 win estimate with 0 rupees and the
last Topple in the market at cost 3: a win now and a win in 200 moves were worth
the same, so the leader never went for the rupees to end it, and the only seat
that could afford it would lose by buying it. Strength fell (gen 300 lost to gen
250 at 3p and to rollout search at 2p).

What: a result `k` steps ahead counts `gamma^k` (`Params::gamma`, default 0.999),
in sample targets and in rollouts. The value head has one extra output,
"nobody", that takes the share lost to discounting; a game stopped at
`MAX_STEPS` puts it all there (0 for every seat). Seats losing anyway stay
indifferent; the leader now prefers to finish. Search values inside the tree are
not discounted (`shortcut: a few dozen steps, about 3% at 0.999; discount per
edge if it matters`).

Watch: `stalled_games` per generation should fall to about 0 and `steps_median`
below about 550 within about 30 generations. Risk: the net trades a little win
chance for speed (0.999^100 = 0.90); raise `--gamma` to 0.9995 if evals drop.

Revert: `train/az.py --gamma 1` (selfplay `--gamma-permille 1000`) disables it;
"nobody" then only takes stalled games. Run `az1` (no discount, 5 value outputs)
is kept on the training machine; its weights do not load into this engine
(the value head shape check fails), so going back fully means reverting this
change in git.

### Aggressive AI (2026-12-23)

`State::standing` is, per seat, its share of the four regimes it would lead if a
Topple came now against the best rival's share (0..1). With a weight, the search
picks moves on win share + weight x standing, so blocking the leader counts even
when it does not raise the blocker's own win chance. Search only: the net and the
training targets are unchanged, and weight 0 (the default) plays as before.

Gen 1850, one seat with the weight against two without, 300 games each, 400 sims:

| Weight | Turns begun behind that cut the leader's regimes (others) | Win share (fair 0.33) |
|---|---|---|
| 0.1 | 30% (26%) | 0.34 +-0.05 |
| 0.3 | 34% (25%) | 0.33 +-0.05 |
| 1 | 35% (27%) | 0.39 +-0.05 |

With weight 1 in every seat against 0 in every seat (150 games each, same 50
deals), the lead changed 5.4 times a game instead of 3.9, games took 54 turns
instead of 48 (within error), and none stalled.

The browser's "Aggressive" option uses 1 (`az::AGGRESSIVE`).

### Tried and dropped: finishing-place reward (2026-12-22, run `tf` gens 1872-1967)

Search and targets used 0.9 x win + 0.1 x finishing place, to make trailing seats
block instead of pass. Over 60 traced 3-player games trailing seats turned out to
pass no more than leaders, and 80 generations changed neither passing nor strength.

Evals before 2026-12-22 dealt each game twice (about 25 different deals in 50
setups), so their error ranges are too narrow.

The native script builds `PPF/ppf_engine.so` (`Compile_Engine.cmd` is the Windows
alternative). Restart an existing Django process after rebuilding the binding.
Production builds the binding from source. Do not commit generated binaries.

## Rules and modules

Base games support 2–5 players. Setup selects 40 + 8 cards per player from the
93-card pool and adds four Topples using the six-stack recipe. Standard actions
are Discard, Purchase (market or a negotiated hand-card sale) and Play.
A refused hand sale cannot be asked of the same seller again that turn.
Special actions belong to their printed regimes and use a tableau card once per
turn. Matching-regime actions are free; other actions use the turn's two actions.
Passing with fewer than two actions is permitted.

There are no action-free card/money offers. Gifts can instead transfer up to the
acting rank in rupees to another player. Tax requires a local-tribe ruler and
collects from local tableau owners or local market cards, retaining shelter and
a shared rank budget. Travel can end in the center; Counter-Espionage can split
its rank across eligible cards. Bribing a foreign Patriot changes loyalty.

Failed-Topple culls begin left of the triggerer. Cards return to hand, even above
its limit; optional free hand discards follow. Returning a Leveraged card incurs
debt at its pre-departure effective rank. Those free discards earn no E2 bonus.
European Arms cannot raise an effective rank above three.

Optional configuration flags use camel case:

```json
{"players":3,"seed":123,"nationBuilding":true,"badal":true,"wazirs":true,"khyberKnives":false}
```

- `nationBuilding`: removes all Favors. Successful Topples award each player
  influence in the supreme empire as VP, plus two to its sole loyal player.
  Totals persist. The fourth Topple or consecutive supremacies by the same
  empire end the game; compare VP, military stars, then rupees. Otherwise a
  Honeymoon clears map units and all spies, retains gifts, and returns whole
  tableaus to hand with debt and optional free discards.
- `badal`: ten revenge tokens; acquisition, taking from another seat and spending
  for an action's effective rank (maximum three) are explicit decisions.
- `wazirs`: the six regional Wazirs with the base draw pool and supplies. Rulers
  require a tribe. Wazir actions use an unused tableau host and its effective
  rank. Each Wazir acts once per turn and uncouples at cleanup.
- `khyberKnives`: full expansion, requiring Nation Building and including Wazirs.
  Adds 20 Headlines, 27 Capabilities and seven regular cards. Selects 50 + 8 cards
  per player from the combined 147-card pool. Physical cylinder limits are
  14/12/12 and initial force pools are 10/8/6 (Britain/Russia/Afghan).

Badal is independent. The obsolete Weak States rule has been removed. The full
expansion is selected as a whole; Wazirs alone are the separately permitted mode.

Capabilities are bought directly as inactive capabilities or as rank augments.
Augments cap rank at three and disappear when their host leaves that owner's
court. Activation is optional when qualified, including off-turn opportunities;
activated powers survive lost qualifications unless their text says otherwise.
Inactive capabilities are lost on Purge/Honeymoon. Capability Standard Actions
can be repeated; they do not consume a tableau card's Special Action.

Headlines resolve on purchase unless sabotaged, and automatically in zero-cost
slots during cleanup (top row first). Event decisions can hand control to other
seats and then resume cleanup. Persistent pots, isolation, famine, weather,
force pools, prisoners, activation and turn achievements reconstruct from the log.
Reputation for Cruelty counts E2 hand Discard actions only, awarding a rupee for
each pair **within one turn**, with no unmatched carryover.

## State, actions and projection

`legal_actions()` enumerates the current decision's exact legal actions;
`apply()` rejects any other action. Compound actions pause at explicit choices
for payments, private sales, consent, recycling, debt, culls, events, hosts,
activation, reactions, prisoners and unit placement. No strategic choice is
selected automatically for a present player. Departed-seat (resigned or kicked) choices follow the
server's passive policy: pass (Done, else No) when allowed, otherwise a legal option picked
by a hash of the game's progress, so replays repeat it.

Card IDs are distinct from printed numbers and art:

| Engine identity | Cards | Artwork |
| --- | --- | --- |
| 0–92 | Base regular cards | Printed 1–93 |
| 93–96 | Topples | Base fronts 99–102 |
| 97–150 | Expansion draw cards | `expansionAsset` 1–54 |
| 151–156 | Wazirs (not shuffled) | `expansionAsset` 55–60 |

Card views include `id`, `number`, `kind`, `expansionAsset`, effective rank,
attachments or active state as appropriate. All actions use engine IDs.
See [CARD_AUDIT.md](CARD_AUDIT.md) and [the implementation inventory](../LIVING_RULES_AUDIT.md)
for face-by-face source mapping.

`State::view(Some(seat))` exposes public map/market/courts and only that seat's
hand and current options. Other hands are counts, even at game end. A seat
outside the game is a spectator. `view(None)` is unrestricted rules tooling,
never a normal response. Empire arrays use Britain/Russia/Afghan; players use
stable seat IDs; locations use Transcaspian/Persia/Herat/Kabul/Kandahar/Punjab.

The view includes configuration flags, real available supplies, Wazirs,
capabilities, prisoners, VP, event effects, scoring previews under all four
regimes, last supremacy, termination reason and standings. Standings carry
`seat`, shared `place`, `points`, `military` and `rupees`; complete ties do not
invent a winner from seating order. Decision context describes the unfinished
action; private hand-sale details are restricted to its parties.

The browser sends options unchanged with `latestUpdate`, `rulesVersion` and a
retry-stable `actionID`. Preview is opaque when a batch reveals information,
hands off to another actor, or finishes the game. Commit saves before notifying.
A batch cannot cross those boundaries, including during practice play. The
private timeline records choices once; history and replay are derived and
projected for their viewer. Rewind restores the complete pending decision.

`RULES_VERSION` changes with setup/rules. The owner waived old-rule compatibility;
there is no old-rules engine or automatic migration/deletion of existing games.
Existing old timelines may cease to replay under these rules.
