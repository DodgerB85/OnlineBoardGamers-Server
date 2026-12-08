# JCS engine data audit

Sources re-read: `assets/board/game-board.webp` (zoomed crops), tile fronts/backs, scenario card backs
(`bridge/backs/p09-*`), setup mini cards, office cards, and the PDF `John Company Rules.pdf`
(rendered pages 30, 33, 42; `pdftotext`). Note: `rulebook.md` has invented image descriptions and drops
glyphs; use the PDF for anything printed as a symbol.

Verdicts: CONFIRMED, CORRECTED, STILL UNKNOWN.

## 1. Firm Value track (`scoring.rs` firm_expense/firm_vp_halves, `firms.rs` MAX_VALUE, `FormFirm` value 0) - CORRECTED  (applied)
Source: Rules PDF p.42, Walsh & Co. firm charter image (zoomed). The track has 10 spaces numbered 1..10.
Printed VP diamonds under them: -1, 0, 1/2, 1/2, 1, 1, 1, 1 1/2, 1 1/2, 2.
- Expense is the space number: the p.42 example puts the cube on 5 and pays "£5 for the value". So `firm_expense` = value is right.
- VP per share per space in halves is [-2, 0, 1, 1, 2, 2, 2, 3, 3, 4]. The engine uses `value` halves (wrong). It must be signed (space 1 is -1), and `score_firms` uses `u32`.
- `MAX_VALUE` is 10, not 12.
- A new firm starts on the leftmost space = 1 (rules p.38 "leftmost space of the Value track"). The engine starts at 0.
- Emergency investment lowers value by 1 per investment; the floor is space 1 (engine saturates at 0).
- Rules also say final-scoring fractions are rounded down after totalling (engine already does `h / 2`; with negative halves use floor division).

## 2. Storm die faces (`events.rs` FACES) - CONFIRMED (one caveat)
Images show five faces: 4 (no storm), 2 with E, 1 with three storm clouds, 3 with S, 2 with W.
Engine table matches: (3 storms, 1), (E, 2), (W, 2), (S, 3), (none, 4) x2.
Caveat: "4 on two faces" comes only from `assets/README.md` (Wood Manifest p4, not in the repo). A d6 with five distinct images must repeat one; I cannot verify from the images which one. A photo of the physical die (or the Wood Manifest p4) would settle it. The rules never give a count per face.

## 3. Elephant border shapes (`data.rs` BORDER_SHAPE) - CORRECTED (table was 10 of 24)
Reading: every region carries exactly one circle, one triangle and one square mark printed inside the region, next to the border it names ("from R, shape s -> neighbour"). 24 marks in total. Confirmed against the rules examples: Mysore circle -> Bombay (p.30), Mysore triangle -> Hyderabad (p.31), Mysore square -> Madras by elimination (p.32 shows the square border). Note the shape comes from the tile just resolved; the destination region comes from the new top tile (engine does this right), so all 24 pairs can occur.

Full table (region: circle / triangle / square):
- Punjab: Bombay / Bombay / Delhi (circle and triangle both sit by the Bombay border)
- Delhi: Maratha / Bengal / Punjab (Bombay border unmarked)
- Bengal: Maratha / Delhi / Delhi
- Bombay: Maratha / Punjab / Hyderabad (Delhi and Mysore unmarked)
- Maratha: Bombay / Bengal / Delhi (Hyderabad unmarked)
- Hyderabad: Madras / Maratha / Bombay (Mysore unmarked)
- Mysore: Bombay / Hyderabad / Madras
- Madras: Hyderabad / Mysore / Mysore (square and triangle both by the Mysore border)

The 10 existing entries all agree with this. 14 are missing (Punjab square/triangle, Delhi square/circle, Bengal circle/square, Bombay triangle, Maratha square/triangle, Hyderabad square/circle, Mysore circle/triangle, Madras square); the engine falls back to the first neighbour for them. Remaining doubt: Punjab circle, Bengal square and Madras square are placed near the same border as another mark, so their target is read by position only.
Tile shapes (all re-checked on the tile backs): 1 circle, 2 triangle, 3 square, 4 circle, 5 triangle, 8 square, 13 triangle, 14 triangle, 15 triangle, 16 square, 18 circle, 19 square, 20 circle. All match `board.json`.

## 4. Leader tiles 13/14/19/20 shape marks - CONFIRMED
Triangle, triangle, square, circle (tile backs, small mark beside the burst). Role is no longer unknown: it is the Elephant's March shape, used only when a Company-controlled region rebels and the Elephant was fully inside it (PDF "Leader" text, "Elephant Redirect"). The engine already uses it that way.

## 5. Foreign Invasion shape (tile 17) - CORRECTED
PDF p.33: "Elephant Redirect ... perform an Elephant's March using [filled circle] for the shape." Tile 17 itself prints no shape. Set tile 17 `shape` = "circle" (engine currently has none and takes the first neighbour).

## 6. Clockwise neighbour order (`board.json` adjacent lists, used by `events.rs` march) - CORRECTED for 3 regions
Derived from the map geometry (bearing of each shared border from the region centre; adjacency itself re-checked and fine). Clockwise cycles:
- Punjab: Delhi, Bombay (list ok)
- Delhi: Bengal, Maratha, Bombay, Punjab (list is the reverse; WRONG)
- Bengal: Maratha, Delhi (2 neighbours, order irrelevant)
- Bombay: Punjab, Delhi, Maratha, Hyderabad, Mysore (list ok)
- Maratha: Delhi, Bengal, Hyderabad, Bombay (list has Bombay and Hyderabad swapped; WRONG)
- Hyderabad: Maratha, Madras, Mysore, Bombay (list is the reverse; WRONG)
- Mysore: Bombay, Hyderabad, Madras (ok)
- Madras: Hyderabad, Mysore (irrelevant)
`adjacent` is also used for windfall and Cascade so do not reorder it for those; add a separate clockwise table. Confidence is good for Delhi and Hyderabad, good for Maratha. No printed source states the order.

## 7. Which flags carry the star - CONFIRMED
`assets/README.md` and the PDF: each colour has one large flag (with star, capital) and four small plain flags. PDF p.30/31: "place any flag with a star still in the supply". So three empires at most, one per colour. Engine `free_flag` (any of 3 colours not in use) is equivalent. Scenario cards print flags in grey only, so flag colour on setup is arbitrary (engine uses colour 0); harmless.

## 8. Elephant redirect arrow / fully-formed empires (`events.rs`, fizzles) - STILL UNKNOWN
The "Elephant redirect arrow" is almost certainly the red circular arrow around the shape at the bottom of every tile back (it is the icon circled in red in the rules example on p.30). If so its shape is just the tile's own shape, and the rule says: when every neighbour is already dominated, put the Elephant on that shape's border pointing "at the empire's capital". The text does not say what that means when the acting region is itself the capital. The engine fizzles (Elephant inside the region). Needs a designer ruling or errata, not a component. Rare (Delhi with 4 or Bombay with 5 dominated neighbours).

## 9. Sea zones per region (`board.json` `sea_zones_touching` = "UNREADABLE") - STILL UNKNOWN, unused
The engine never reads this field. The board draws zones W, S, E as open sea with one visible dividing line (E/S, from the Hyderabad/Madras coast). Home ports are the only rule-relevant link (Bombay W, Madras S, Bengal E; PDF Foreign Invasion). No engine change needed.

## 10. Prize box 1 name/VP (`data.rs` PRIZES) - CONFIRMED
Board crop: box 1 shows only a £2 cost disc. No upkeep, no windows, no VP diamond, no name (all others have diamonds 2/4/8/12). So VP 0, upkeep 0, windows 0 is the correct reading. Extra: the 1813 setup card "2 Prize" is printed in the same VP diamond, i.e. it names the prize by its VP (2 = £4 box). Engine uses `num - 1` as slot, which works only for 2. Only value 2 occurs in the data today (2 cards), so no bug now.

## 11. Office costs/salaries - CONFIRMED (nothing missing)
Office cards print no cost or salary. The only office numbers are on the cards and already in `bridge_cards.json`: Chairman £5 per D, ship fitting £2/£3/£5, dice pools, Governor initial pools. The `board.json` note is just wrong. The engine has no office price or salary code to fill.

## 12. Court share VP start (`setup.rs` share_vp) - CONFIRMED
Court prints -1/+1 (base 1). The 1813 card puts the share token on its +2/-2 side. Law failure "places (or flips)" the token: 1 -> 2 -> 3, max 3 (PDF Deregulation). Engine: 1 for 1710/1758, 2 for 1813, +1 per failed vote up to 3. Matches.

## 13. Scenario end turns (`setup.rs` turns()) - CONFIRMED
Turn track crop: start dates on spaces 1 (1710), 3 (1758), 5 (1813). Printed bars with year after turn 5 (1710), 7 (1758), 8 (1813). Engine (1,5), (3,7), (5,8), Long 1710 (1,8) matches ("up to 8 turns" in PDF).

## 14. Scenario starting maps - CONFIRMED (1758 Bengal hidden dome resolved)
Read each card back at full size. Engine `plan()` matches all three: dome tower levels, flags, closed orders (7 each), elephant. Standing/debt/treasury/regiments/passed laws match the card fronts.
- 1710: Punjab 0 plain flag, Delhi 1 star flag, Maratha 2 plain flag, other domes 1. Closed: PUN-1, DEL-B, DEL-C, BOM-B, MAR-B, HYD-1, MAD-A. Elephant tail Maratha, head Delhi.
- 1758: Punjab 1 plain, Delhi 1 star, Maratha 2, Bombay 2, Hyderabad 1, Mysore 2, Madras 1. Closed: PUN-1, DEL-B, DEL-C, HYD-1, MYS-B, MAD-H, MAD-A. Elephant Delhi -> Bengal.
- 1813: Punjab 2, Delhi 1, Maratha 2, Hyderabad 1, Mysore 2; Bombay/Bengal/Madras control tokens. Closed: PUN-1, DEL-B, DEL-C, BEN-A, BEN-B, MAR-B, MAD-A. Elephant Mysore -> Madras.
- 1758 Bengal: the red Governor overlay sits where the dome would be and the text places the Bengal control token. A Company-controlled region has no dome (PDF Region Loss: "place a dome back"; the 1813 card shows control tokens instead of domes). So Bengal has no dome and tower 0; the engine's (0, None) plus `ctrl` is right. The "UNREADABLE" in `bridge_cards.json` is moot.

## 15. Power track values - CONFIRMED
Board: marker 2 at the top (Social), 1 in the middle (Company Share); PDF Final Scoring: "The bottom two spaces are worth 0". Start labels printed on the spaces: Social top, Company Share middle, Shipping and Manufacturing bottom. Engine matches.

## 16. Order connections - CONFIRMED
Zoomed the dotted lines for Delhi, Punjab, Bombay, Mysore, Hyderabad, Madras, Maratha and Bengal. All connections in `board.json` match, including MYS-B to HYD-1 and MAD-A to MYS-B. North-to-south order lists (`NORTH`) also match: Delhi is DEL-A, DEL-C, DEL-B (DEL-C is north of DEL-B).

## 17. Family board names - STILL UNKNOWN, unused
Only Hastings, Welsh and Sykes were identified from the punchboard; the other three are not named anywhere in inputs. The engine never uses family names (promise cards use "Hastings" labels only as data). A photo or scan of the six family boards would settle it.

## Other guesses found in the engine
- `firms.rs` FormFirm starts value at 0 and `saturating_sub` floors at 0 (see item 1).
- Debt track limit: board.json says "UNREADABLE"; engine `DEBT_MAX` = 8 matches the rightmost printed space. Low risk.
- Fully-formed empire handling, "first neighbour when no mark" fallback (items 3, 8).
- README rule interpretations that are guesses by design (auto-exhaust order in defence, Out of Family Pieces auto-picks lowest prize instead of letting the player choose, board.json `badge` meaning). Not data audits; left alone.

## What the owner must supply
1. A ruling or errata on the "Fully-Formed Empires / Elephant redirect arrow" rule (item 8).
2. Photo of the storm die (or Wood Manifest p4) to confirm which face repeats "4" (item 2).
3. Scans of the six family boards for names (item 17), only if names ever matter.
4. Optional: a second look at the Punjab circle, Bengal square and Madras square marks on a physical board, to confirm which neighbour each points at (item 3).
