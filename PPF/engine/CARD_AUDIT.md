# Card data audit

The 93 entries in `src/cards.rs` were compared card by card against:

`PPF/assets/cards/fronts/NNN.webp`

where printed card `N` is internal id `N - 1`.

Checked for every card:

- name
- location
- mode
- rank
- Patriot band
- Loyalty Prize band
- ordered action/impact slots
- absence of non-flavor rules text

Result: **93 cards checked, 0 discrepancies.** The only items deliberately not
audited were the tiny bottom-right page numbers and the per-slot cost marks,
which are not fields in `cards.rs`.

## Khyber Knives living-rules work

All 60 expansion fronts were visually inspected during the living-rules audit:
20 Headlines, 27 Capabilities, seven regular cards and six Wazirs. The complete
face-to-effect and activation inventory is in
[the living-rules audit](../LIVING_RULES_AUDIT.md#headlines-j6). The seven regular
fronts were checked for location, mode, rank, bands and ordered slots separately
from their historical flavor text.

Expansion asset stems 01–60 are scan order, distinct from both printed numbers
94–147 and engine IDs. Regular/base Topple IDs retain their local namespace;
expansion draw IDs are 97–150 and Wazirs are 151–156. `expansionAsset` selects the
front so a Headline printed 94 cannot accidentally display a base Loyalty card.

This source inspection is not itself proof that every effect works. Fresh engine
and interface evidence is recorded in the implementation audit.
