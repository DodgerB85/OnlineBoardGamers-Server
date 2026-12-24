# DDL icons

Extracted and rederived component-art icons for Duck Dealer. Runtime files are
written to `DDL/static/DDL/images/` as 128x128 RGBA WebP (quality 85, transparent
background). The DDL client resolves them through the `DDLview.js` helpers
(`gearImage`, `energyImage`, `pointsImage`, `privilegeImage`, `pathwayImage`,
`shipImage`) and directly as `/static/DDL/images/gear-*.webp` in
`GearPickerModal.vue`; `HistoryEntry` renders the token images returned by
`historyActionTokens`.

Sources are the repository's own scans: `DDL/Duck-Dealer-Rules.pdf` (9 scanned
pages; each embedded page is a 1142x1654 JPEG at ~200 DPI, so the original scan
pixels are small), `DDL/static/DDL/images/board.jpg` (2400x1600), and
`DDL/static/DDL/images/player-aid.jpg` (1200x1600).

| File | What it is | Source and processing | Frontend use |
|---|---|---|---|
| `gear-cargo.webp` | Cargo hold counter (dark-green rectangular counter) | Rules PDF page 4 = printed rulebook page 5, "Cargo hold counters" photo (embedded scan, rotated upright). Cropped to the counter, white page removed, brightness/contrast lifted so the green border/texture reads at small sizes. | `ShipPanel` slots, `GearPickerModal` choices, `PlayerTable` gear stacks, history gear rows. |
| `gear-navigator.webp` | Navigator crew quarter (red disk) | No crew-quarter pictogram is printed: the rulebook says a crew quarter is an energy-marker disk placed on the ship slot (red = navigator). Disk rederived from the printed round disk icon on rules page 4 (PDF page 3, "Spaceyards" example), recoloured with the red palette sampled from the player aid's Move marker. | `ShipPanel` slots, `GearPickerModal`, `PlayerTable` gear stacks, history gear rows. |
| `gear-builder.webp` | Builder crew quarter (yellow disk) | Same disk rederivation; yellow palette sampled from the player aid's Build marker (rulebook: yellow = builder). | Same as navigator for builder crew quarters. |
| `gear-merchant.webp` | Merchant crew quarter (blue disk) | Same disk rederivation; blue palette sampled from the player aid's Trade marker (rulebook: blue = merchant). | Same as navigator for merchant crew quarters. |
| `energy-movement.webp` | Movement energy marker | Player aid, "Use Energy Tiles" legend under Turn Actions: red trapezoid "Move". Cropped from the 1200x1600 JPEG (marker is only ~36x24 px), background removed, cleaned/upscaled. | Energy counts/controls in `ShipPanel`, `PlayerTable`, `ActionPanel` (collect energy/pre-orders), `DiscardModal`, history energy rows. |
| `energy-build.webp` | Build energy marker | Player aid, yellow trapezoid "Build", same processing. | Same surfaces as movement, for Build energy. |
| `energy-trade.webp` | Trade energy marker | Player aid, blue trapezoid "Trade", same processing. | Same surfaces as movement, for Trade energy. |
| `privilege.webp` | Neutral wooden factory-privilege disk | Rulebook: privileges are 10 plain small wooden disks in each player's colour; no symbol is printed on them. Neutral tan disk rederived from the same printed disk icon on rules page 4 (PDF page 3). Pair with the owner's seat colour badge/dot or tint in the UI. | Privilege counts in `ShipPanel`/`PlayerTable`, history privilege rows; also used by map privilege markers once wired (`MapArea`). |
| `points.webp` | Score/VP symbol | Board score track header cell (bottom-right of `board.jpg`), a white "C" currency mark on blue. Money is score/points in Duck Dealer; cropped cell cleaned and rounded. (The consumer track prints "3vp/10vp/30vp" as text; there is no separate printed VP icon.) | `DDLview.js` `historyActionTokens` points token (replaces the Economics good), build/site/consumer score rows and other VP figures as wired. |
| `pathway-in.webp` | Schrödinger pathway entrance marker | Rules PDF page 4 = printed rulebook page 5, "Schrödinger pathway markers" photo (embedded scan, rotated upright). Right-hand marker (black arrow pointing up-right into the orange vortex) cropped to its square with rounded corners. | Resolved by `view.pathwayImage("in")` for pathway placement/selection and history/help. |
| `pathway-out.webp` | Schrödinger pathway exit marker | Same photo; left-hand marker (black arrow pointing down-left out of the vortex) cropped to its square. | Resolved by `view.pathwayImage("out")` for the exit marker. |
| `ship.webp` | Spaceship pawn | Rules PDF page 4 = printed rulebook page 5, "Space Ships" green pawn illustration (embedded scan, rotated upright). Main green ship silhouette cut from the white page; faint cyan assembly guide lines and detached assembly slivers removed. The illustration is printed green; actual pawns come in player colours. | `ShipPanel` header/pawn icon via `view.shipImage()` and `getImage("ship")`. |

## What is missing or approximate

- **No printed art exists** for crew-quarter gear (navigator/builder/merchant)
  or factory privileges: the rulebook describes both as plain coloured wooden
  disks and prints only a generic round disk icon. Those four files are
  rederived from that printed disk, using the player-aid marker colours; they
  are not photos of separate components.
- **No standalone component art** was extracted for mine/factory/consumer/
  spaceyard tile faces, intergalactic highway cubes, player-colour pawn
  variants, unused consumer tiles, the box cover, or the player aid itself.
  The rulebook only shows low-resolution example photos of those tiles (rules
  page 4), and the frontend already ships `board.jpg` and `player-aid.jpg`.
  Existing goods icons are already in `DDL/static/DDL/images/`.
- Source resolution is low: the rulebook scans are 200 DPI and the player-aid
  markers are ~31 px wide, so clean-up/upscaling to 128 px is necessarily
  interpolated. At 24-32 px display size the shapes, colours and arrows read
  cleanly.
- `DDL/vueDDL/src/DDL/images/` contains older duplicate copies of
  `board.jpg`, `player-aid.jpg` and the goods icons. They were left untouched;
  these new icons live only in `DDL/static/DDL/images/` and are requested at
  runtime through `/static/DDL/images/...`, which both the local Django server
  and production serve.
