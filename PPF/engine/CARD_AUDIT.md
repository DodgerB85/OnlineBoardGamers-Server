# Card data audit

The 93 entries in `src/cards.rs` were compared card by card against:

`PPF/tempAssets/Pax Pamir Print Files/Card Fronts (Color)/Pax_Pamir(3.26.15)Cardfront_ N.webp`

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
