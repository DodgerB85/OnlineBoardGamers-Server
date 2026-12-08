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

Cut from the board legend (`action-*`), card fronts (`suit-*`, `star-*`, `faction-*`), the player aid
card 108 (`stat-*`) and rulebook page 4 (`piece-*`, line drawings made transparent).

| File | Used in |
|---|---|
| suit-{military,intelligence,political,economic} | exported by `art.js`, not placed yet |
| star-{military,intelligence,political,economic} | military star chip (`star-military`) |
| stat-tableau-size, stat-hand-size, stat-tax-shelter | PlayerArea stat chips |
| faction-{britain,russia,afghan} | PlayerArea loyalty and favor chips |
| action-{travel,counter-espionage,assassinate,bribe,campaign,commerce,gifts,tax} | exported by `art.js`, not placed yet |
| piece-{army,tribe,road,spy} | exported by `art.js`; board pieces keep their coloured SVG shapes |

No printed art exists for the rupee (physical white discs, drawn in CSS as `.rupee`), the Badal
token, Topple or dominance check.
