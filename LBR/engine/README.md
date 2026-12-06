# LBR rules engine

One Rust crate owns Land Between Rivers' rules. Django loads it natively and
the browser loads the same crate as WebAssembly.

- `src/maps.rs` holds the four boards.
- `src/rules.rs` holds the position, legality, actions, draws, scoring and the
  per-viewer visibility projection.
- `src/python_bindings.rs` is the Django module.
- `src/wasm_bindings.rs` is the browser module.

## Build

```sh
LBR/engine/build_native.sh   # writes LBR/lbr_rules.so for Django
LBR/engine/build_wasm.sh     # writes LBR/static/LBR/engine/
```

The Docker image runs the native build. The Wasm files are committed static
assets like the AI policy, so a deploy does not need the Rust toolchain for the
browser build. Rebuild both after changing the crate. Bump `RULES_VERSION` when
rule behavior changes; Django rejects a browser running an older version.

## Test

```sh
cd LBR/engine && cargo test
cd LBR/vueLBR && npm test
```

The Rust tests cover the rulebook cases. The browser tests run the Wasm export
through the same facade the game uses.

## State

`Game.gameData` is the private position: it contains every hand, the bag
contents and order (`bagOrder`) and the seed. Requests get a projection of it:

- the viewer's own hand (all hands for a practice game);
- the AI hands only when the request may run the AI;
- no private scores before the game ends;
- no bag contents or `bagOrder`; only `bagCount`, `seed` or recorded draws.

The server applies each submitted action batch to the private position and
records the previous position for rewind.

Live hands live in that private position rather than `GamePlayer.moveDataJSON`,
so the board, hands, bag, draw record and rewind point save atomically. No
request or page receives another seat's hand unless it may run that seat's AI.
