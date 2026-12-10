# PPF assets

Source art for Pax Pamir (1st edition) and the Khyber Knives expansion, all WebP.
The rulebook PDF and `rulebook.md` stay in `PPF/`.

```
board/board.webp                    full map board (7087x3544); the frontend draws it under the SVG pieces
cards/fronts/NNN.webp               120 card fronts, N = printed card number
cards/backs/*.webp                  card backs; pairing.txt says which back goes with which card
icons/                              small icons cut from the board legend, cards and rulebook (see below)
expansion/khyber-knives/
  cards/fronts/NN.webp              60 fronts (wazir, capability, headline, ... order of the print file)
  cards/backs/reverse-all.webp      one sheet with every reverse
  rules/NN.webp                     16 rulebook pages
  cover/front.webp, back.webp       box cover
```

## Card numbers

| Number | What | Used by the frontend |
|---|---|---|
| 1-93 | draw deck (engine id + 1) | yes |
| 94-98 | starting Loyalty cards | no (the view never sends them) |
| 99-102 | Topple cards (engine id + 6) | yes |
| 103-106 | Regime cards | no (regime is shown as text) |
| 107-111 | player aid cards | no |
| 112-114 | Favor cards (British, Russian, Afghan) | no |
| 115-120 | region history cards | no |

`cards/backs/pax-pamir-logo.webp` is the deck back and market pile image. The other backs
(anatomy, trade, war, ...) are printed for 94-120 only and are unused.
Khyber Knives art is unused: the engine has no expansion cards yet (only the Badal option).

## Icons

Cut from the board legend (`action-*`), card fronts (`suit-*`, `star-*`, `faction-*`) and rulebook page 4 (`piece-*`, line drawings made transparent).

| File | Used in |
|---|---|
| suit-{military,intelligence,political,economic} | PlayerArea stat chips and the printed card icons for armies, spies, tribes and roads |
| star-{military,intelligence,political,economic} | exported by `art.js`, not placed yet |
| faction-{britain,russia,afghan} | PlayerArea loyalty and favor chips |
| action-{travel,counter-espionage,assassinate,bribe,campaign,commerce,gifts,tax} | card ability choices (App.vue) |
| piece-{army,tribe,road,spy} | rulebook piece drawings; the illustrated set uses the spy cube |
| unit-{cannon,cube,stone-path} | supplied silhouettes used by the PPF unit marker set |

Pax Pamir Preferences sets the unit art and the map layout. The card layout uses the six location backs listed in `cards/backs/pairing.txt`, with the same region and connection targets as the full board.

No printed art exists for the rupee (physical white discs, drawn in CSS as `.rupee`), the Badal
token, Topple or dominance check.
