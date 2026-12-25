# Modular artwork kit

Run a static server in this folder (`python3 -m http.server 8000`) and open
http://localhost:8000. Opening the HTML with `file://` will not work because the
composer fetches local JSON, fonts and SVG symbols. There are no dependencies,
API keys, build tools or image-generation calls. This is an art/composition kit;
it does not implement game rules, networking or the original game's interface.

## Contents

- `art/portraits/`: 90 individual WebP illustrations, 455 × 365, with alpha.
- `art/terrain/`: 32 WebP illustrations, 819 × 819, shared by 44 terrain IDs.
- `components/`: 15 reusable symbols as SVG and lossless transparent WebP,
  plus an SVG symbol sheet. Standalone files are white silhouettes: tint them
  in your engine or use the SVG API's `color` option.
- `catalog.json`: verified names, factions, squad letters, initiative, actions,
  unit defence, terrain rules, source-art references, colours and layout positions.
- `composer.js`: framework-free SVG renderer and SVG/WebP export helpers.
- `demo.js`, `index.html`, `styles.css`: editable browser example.
- `fonts/`: the regular, bold and italic fonts used by the renderer, with licence.

The 212 recipes cover 90 cards, 44 terrain tiles, 44 unit tokens (22 units in
ready/suppressed states), 31 markers, two card backs and the hunker arrow.
Shared terrain uses one illustration but keeps each tile's own ID and rules.
Unit illustrations reference existing portraits rather than duplicating images.

## Compose a card

```html
<div id="piece"></div>
<script type="module">
  import {createComposer} from './composer.js';
  const composer = await createComposer(new URL('./catalog.json', location.href));
  const preset = composer.catalog.cards[0];
  const recipe = {
    kind: 'card',
    id: preset.id,
    artId: preset.artId,
    data: {name: preset.name, initiative: preset.initiative},
    layers: {faction: true},
  };
  document.querySelector('#piece').append(composer.compose(recipe));
</script>
```

Recipe `kind` is `card`, `terrain`, `unit`, `marker`, `back` or `component`.
`id` selects a catalog record; back IDs are `USA` / `AXIS`, and component IDs
are the keys in `catalog.components`. `artId` overrides the illustration for
cards, units and terrain. Partial `data` overrides replace record fields without
changing the catalog. An overridden `actions` array replaces the whole array.
Action `area` selects an entry in `catalog.layouts.card.actionPositions`; retain
the original area and code when changing only a printed label or value. A changed
printed label does not change your engine's rules.

```js
const card = composer.card(composer.catalog.cards[0].id, {
  data: {name: 'Custom name', initiative: 7},
  layers: {name: true, symbols: false},
});
const tile = composer.terrain('3B');
const token = composer.unit(composer.catalog.units[0].id, {suppressed: true});
const back = composer.back('USA');
const marker = composer.marker('VP50');
const shield = composer.component('shield', {
  x: 20, y: 20, width: 72, height: 105, color: '#315c42',
});
const numberedShield = composer.badge(4, {
  x: 20, y: 20, width: 72, height: 105, color: '#315c42',
});
// Append the shield/badge to an SVG element in your own scene.
```

Returned pieces are live SVG DOM elements: illustration `<image>`, shape and
`<text>` nodes remain separate. A piece does not contain a flattened finished
card image. Named groups use `data-layer`; symbols use `data-component`; image
nodes use `data-art-id`. Each call creates fresh nodes and unique mask/clip IDs.
`layers: {name: false}` hides a layer; unspecified layers remain visible.
Layer names are background, art, initiative, name, title, squad, actions,
symbols, values, badges, defence, faction, frame, shade and suppression.
Only relevant layers occur on a given piece. `badges` hides badge shapes and
`values` hides their numbers/letters; `symbols` controls decorative symbols.
`onlyArt: true` retains the illustration and any base paper/background.
For the untouched illustration alone, load its WebP `src` directly.

Mutate `composer.theme` before rendering to change paper, ink, faction or squad
colours. For custom layouts, use the lower-level `component`, `badge` and
`action` methods or your engine's own drawing primitives. Card/unit `layout`
overrides support their documented catalog bounds; title/action geometry is
otherwise designed for the supplied sizes. All coordinates use the piece's
viewBox units, so scale the root SVG to resize the complete piece.

## Use another browser engine

You can ignore the JavaScript renderer and consume only `catalog.json`, WebP
images, SVG symbols and fonts. Draw the portrait with the listed placement,
draw/tint badge and icon shapes, then draw text and numbers from the record.
For example, `catalog.layouts.card` gives the 455 × 631 canvas, illustration
bounds, title band, name baseline and the action positions. Further placement
details are readable in `composer.js`. Faction and squad colours come from
`catalog.theme`; units carry their own defence. Values of zero and negative
terrain defence are meaningful. Use `null` to mean no value.

Component WebP files preserve transparency and use lossless compression.
They contain shapes only, with no names or stat values. SVG keeps shapes crisp
at any size; for Canvas/WebGL, tint the white WebP with your engine's sprite tint
or `source-in` compositing. Regular illustration WebPs use quality 94.

## Export or save

```js
const svgBlob = await composer.exportSVG(card);  // art and fonts embedded
const webpBlob = await composer.exportWebP(card); // flattened optional export
const larger = await composer.exportWebP(card, {scale: 2, quality: 0.95});
// Persist the small recipe JSON to keep composition editable later.
const restored = composer.compose(JSON.parse(savedRecipeJSON));
```

For runtime display, keep using live SVG (or your engine's equivalent layers).
Exporting WebP deliberately flattens a selected composition. The optional SVG
export embeds fonts and illustrations for portability; browser support for
embedded fonts in SVG image contexts can vary. The live demo preloads its fonts.

## Portrait preparation and limits

The source soldier images were already flattened illustrations with generated
lettering and corner emblems. This kit crops the bottom 90 px from the 455 × 455
source and makes the upper-left 105 × 121 px transparent. That missing corner
has not been reconstructed. The provided card initiative layout fills it;
the unit portrait crop positions it outside the circular token. Cropping/tinting
these WebPs in a different layout may expose the cutout. The artwork still
contains drawn uniform details and insignia that are part of the illustration.

All added gameplay names, labels, stat numbers, badge shapes and symbols are
separate browser elements. Names and values come from the verified playable-art
dataset. This package makes no new rights or redistribution claims for the
underlying game or illustrations; the included font licence covers the fonts.
