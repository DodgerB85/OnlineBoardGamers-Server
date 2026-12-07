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
  elephant.webp, dome.webp, tower-level.webp   Blender renders of the STLs
  family/<colour>-01..18.webp                  6 colours x 18 portraits (Wood Manifest p1)
  vp/<colour>.webp                             +20 VP markers (p2)
  pawns/red|black|silver.webp                  (p3)
  storm-die/4|2e|1|3s|2w.webp                  storm die faces; "4" is on two faces (p4)
  flags/<gold|silver|bronze>-<large|small>.webp  large = with star, x1; small = plain, x4
```

Colours are purple, blue, pink, gray, yellow, green, sampled from the Wood Manifest
swatches. Family pieces are baked: background oval (20 x 23.4 mm ratio) in the light
colour, portrait line art in the dark colour.

Not extracted, because a colour is enough: firm cubes (the 6 light player colours),
uprising cubes (Pantone 471C), Crown promise cubes (200C), the regular red dice, the
clear glass beads and the dial rivet.

STL renders: orthographic, 25 degrees up, transparent background, toon shading with
a black Freestyle outline to match the rulebook drawings (orange tower/dome, gray
elephant). One version each: towers and domes are region pieces, not player pieces;
empires are told apart by the flag colour. Tower level and dome use the same camera
angle so they stack. The elephant faces left.
Each STL is a single piece; the number in its file name is how many come in the box.

Scripts are in `JCS/tools/`: `wood_family_pieces.py`, `crop_blobs.py` (page crops at
600 dpi), and `blender_render_stl.py` sent with `blender_send.py` to the blender-mcp
socket on port 9876.

## Rulebook

`JCS/rulebook.md` is the marker conversion of `John Company Rules.pdf`, run
with the local Ollama model described in `../../marker/example.txt`.
