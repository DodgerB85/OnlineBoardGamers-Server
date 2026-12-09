# JCS assets

WebP conversions of the print-and-play PDFs that were in `JCS/tempAssets`.
Those PDFs may be deleted: everything needed from them is here, and every
double-sided piece has its front/back pairing written down in a manifest
(`front` and `back` columns), so nothing depends on the sheet layout any more.

## Layout

```
board/
  game-board.webp              full board, 150 dpi
  divided/board-p01..p08.webp  the same board as eight trimmed sections
cards/
  bridge/fronts/               individual bridge-sized cards
  bridge/backs/                individual card backs / unique backs
  minieuro/fronts/             individual mini cards, pages 1-6 rotated upright
  minieuro/backs/              individual mini card backs, pages 1-6 rotated upright
  <deck>/<side>-manifest.csv   print position -> file map
tiles/ganjifa/
  fronts/, backs/              20 fronts and 20 backs, circular with transparency
  manifest.csv                 one row per tile: front, back
punchboard/
  fronts/, backs/              one file per token design, same name on both sides
  manifest.csv                 one row per printed token: front, back
pieces/                        hard components, see below
aids/
  player-aid-front/back.webp
  letter-to-player-front/back.webp
handbook/
  crown-handbook-p01..p16.webp
```

## Cards

Each PDF sheet is a regular grid, so cards were cut at 300 dpi on the grid
(3x3 for bridge, 4x4 for mini). Identical designs *on the same sheet* are
stored once; the manifest lists every print position that uses the file and
`copies_in_group` records how many copies were on that sheet.

- `file` is the image to use.
- `duplicate_of` is set when the row points at another position's file.
- `title` is the first text found in the card, useful for identification but
  not a guaranteed card name (some cards are picture-only or text is rotated).
- `page`/`row`/`col` are the print-sheet position, not a game zone.

When a whole sheet is one repeated back, the file is `page-NN.webp` rather
than `pNN-rXcY.webp`. Where a sheet mixes backs and unique cards, each cell is
kept separately.

MiniEuro sheets 1-6 are printed sideways; those images were rotated upright.
The print-position columns in the manifest still refer to the original sheet.

## Ganjifa tiles

The tiles are cut to circles with a transparent background. 20 physical tiles,
each double-sided: `manifest.csv` has one row per tile with its `front` and `back`
file. Use those columns; the file names alone do NOT pair up (`fronts/p01-r1c1`
goes with `backs/p01-r1c2`).

How the pairing was derived (only needed to redo it): the sheets are mirrored for
duplex printing, so on the same page and row the back in column 1 pairs with the
front in column 2, and vice versa. The small circle printed next to each back was
only a print check of its front and is not extracted.

## Punchboard

`punchboard/fronts/X.webp` and `punchboard/backs/X.webp` are the two sides of the
same token: here the file name IS the pairing. `manifest.csv` spells it out anyway,
one row per printed token with `front` and `back`. Tokens are cut along the printed die-cut lines (the cyan
strokes), with the cut shape as transparency, at 300 dpi. Made by `JCS/tools/punchboard.py`.

- The Backs PDF mirrors the Fronts PDF left-right on the same page, the same rule as the
  Ganjifa tiles; the script asserts every front has a mirrored back.
- `manifest.csv` lists all 264 printed tokens (`page`, `index`, cut box in PDF points)
  with `front`/`back`; `duplicate_of` is set when the token reuses another's files.
  Count rows per `front` to get how many copies of a token the game has.
- Identical tokens are stored once (122 files). Two tokens count as identical only when
  their text, inner art images, size and centre pixels all match. This deliberately errs
  towards keeping copies: some true copies (e.g. Company ships, trophy hexes, regiments)
  are separate files because the paper texture differs between copies. Nothing distinct
  is merged.
- Some tokens are printed upside down on the sheet (e.g. Company/Extra ships); the
  images keep the sheet orientation.

## Pieces (hard components)

```
pieces/
  elephant-0..7.webp, dome.webp, tower-level.webp   Blender renders of the STLs
  family/<colour>-01..18.webp                  6 colours x 18 portraits (Wood Manifest p1)
  vp/<colour>.webp                             +20 VP markers (p2)
  pawns/red|black|silver.webp                  (p3)
  storm-die/4|2e|1|3s|2w.webp                  storm die faces; "4" is on two faces (p4)
  flags/<gold|silver|bronze>-<large|small>.webp  large = with star, x1; small = plain, x4
```

Colours are purple, blue, pink, gray, yellow, green, sampled from the Wood Manifest
swatches. Family pieces are baked: background oval (20 x 23.4 mm ratio) in the light
colour, portrait line art in the dark colour.

Not extracted, because a colour is enough: firm cubes (2 per family in the player colours: one marks Value,
one the total dividends, rulebook p.2 and p.37), the 30 orange cubes that mark unrest on regions and fatigue on
office cards (rulebook p.2 drawing, sampled #b2511d), Crown promise cubes (red), the regular red dice, the
clear glass beads and the dial rivet. Negative VP is not a token: the board prints black -1/-2/-3 spaces at the
top left of the VP track and the family VP marker sits on them.

STL renders: orthographic, 25 degrees up, transparent background, toon shading with
a black Freestyle outline to match the rulebook drawings (orange tower/dome, gray
elephant). One version each: towers and domes are region pieces, not player pieces;
empires are told apart by the flag colour. Tower level and dome use the same camera
angle so they stack. The elephant comes in 8 headings (0 = east, then every 45 degrees
anticlockwise), rendered by `JCS/tools/render_elephant.py`.
Each STL is a single piece; the number in its file name is how many come in the box.

Scripts are in `JCS/tools/`: `wood_family_pieces.py`, `crop_blobs.py` (page crops at
600 dpi), and `blender_render_stl.py` sent with `blender_send.py` to the blender-mcp
socket on port 9876.

## Rulebook

`JCS/rulebook.md` is the marker conversion of `John Company Rules.pdf`, run
with the local Ollama model described in `../../marker/example.txt`.

## Frontend use

`JCS/vueJCS/src/cardArt.js` maps engine ids to these files (one `import.meta.glob`, lookups by engine index).
Every mapping was checked by eye against the card text and `JCS/engine/data`. Ids are engine indices unless noted.

- `londonCard(0..29)` blackmail, spouses, prestige; `lawCard(0..24)` laws then dilemmas; `deregulationCard()`;
  `failureCard(0..5)`; `officeCard(Office::ix, 0..16)`; `scenarioCard("1710"|"1758"|"1813"|"long1710")`.
- Mini cards: `shipyardCard(0..21)`, `luxuryCard()`, `workshopCard()` (all copies are one design), `setupCard(0..53)`,
  `promiseCard(seat, kind 0..4)`, `firmCard(seat, zone|null)` (zone 0 West, 1 South, 2 East, null Hobnob), `firmBack(seat)`.
- `back(deck)`: `blackmail`, `london` (spouses/prestige), `law` (laws and dilemmas), `failure`, `workshop` (invested side),
  `1710`/`1758`/`1813` (setup cards).
- `tileFront(0..19)` is the region picture (what the draw stack shows); `tileBack(0..19)` is the event side.
- `token(name)` shows one face and `tokenBack(name)` the other. Names: `coin1/2/5/10` (value face first),
  `power-social|shares|shipping|manufacturing`, `ship-0..21` (back = fatigued; `upsideDown` lists the ones printed
  rotated), `company-ship`/`extra-ship` (one two-sided token), `ally-0..6`, `regiment`, `trophy`/`passed-law`,
  `order-filled`/`order-closed`, `loot-0..7` and `governor-0..7` (region index; the governor overlay doubles as the
  Presidency control token), `governor-general`, `china-superintendent`, `dial`, `dial-arm`, `chairman`,
  `opposition-leader`, `share-vp`.
- Pieces: `familyPiece(seat, 0..17)`, `vpMarker(seat)`, `pawn(red|black|silver)`, `stormDie("4"|"2e"|"1"|"3s"|"2w")`,
  `flag(id 0..2, capital)`, `elephant(heading 0..7)`, `dome()`, `towerLevel()`. Seat colour comes from `seatColourNames` in `art.js`.
- `reference("pocketGuide"|"commanderActions")`.

Verified: shipyard index = mini-card letter order (A..Z minus M, P, V, X), and `ship-N` tokens carry the same
names (Atlas, Britannia, ... Zenobia); the families are Hastings blue, Paxton gray, Walsh green, Benyon pink,
Sykes purple, Larkins yellow (promise/firm card names and colours).
Arbitrary by design: flag ids 0, 1, 2 are three interchangeable empire identities (the rulebook does not name flag
colours, setup cards print flags grey); gold, silver, bronze is only our pick. The seat order in `seatColourNames`
is our choice, the engine has no colours.

### Unused

- [ ] AI cards 1-10 (`cards/bridge/fronts/p10-r1c3` to `p11-r1c3`): the Crown AI deck is not modelled by the engine. Deliberate omission.
- [ ] Office card backs (`cards/bridge/backs/p07-*`, `p08-*`, `p09-r1c1`): hiring pools are shown by the hiring UI, not the printed back. Missing UI only if players want the printed text.
- [ ] Promise card backs (30 files, "Timing and Clarifications"): the rules text is shown by the UI. Deliberate omission.
- [ ] Shipyard, luxury and the other mini backs that are copies of fronts or scenario colours: not facedown cards in the game.
- [ ] Family boards (`punchboard/fronts/p01-13`, `p02-13`, `p03-13`, `p04-13`, `p05-18`, `p06-18`): the firm charter is drawn by the Vue firm panel. Deliberate omission.
- [ ] The Crown reference card (`punchboard/fronts/p07-30`): Crown rules are not modelled (the Crown is the 2-player and solo AI). Deliberate omission.
- [ ] Red dividers (6, `p06-22/23/26`, `p08-02/03`): the engine has no divider state. Deliberate omission.
- [ ] Duplicate token copies (extra coins, Filled orders, trophies, regiments, Company/Extra ships, 1-copy variants of each luxury/workshop): same art as the file used, only the paper texture differs.
- [ ] `board/divided/*`, `aids/*`, `handbook/*`, `icons/*`: not card or token art; `art.js` uses the board and player aid cover only.
- [ ] No art exists for: orange cubes (unrest on regions, office fatigue; draw #b2511d), firm value and dividend cubes (the family's two firm cubes, player colour), Crown promise cubes (red). The negative VP spaces are printed on the board. The client draws these itself.
- [ ] Presidency control tokens: no separate art found; `governor-<region>` overlays are reused (unconfirmed). Resolved: the office cards (Governor of Delhi = spears and shield, grey; Governor of Maratha = crossed sabres, orange) and the board region colours (Delhi grey, Maratha orange) say Delhi owns the spears token (£8) and Maratha the sabres token (£3). `engine/data/board.json` has them the other way round (Delhi £3 sabres, Maratha £8 spears); that data needs the same swap.
