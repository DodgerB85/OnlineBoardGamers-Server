# Undaunted modular art source

The runtime kit lives in `UND/static/UND/modular/`:

- `catalog.json` — live SVG composition recipes, card/unit/tile/marker stats and labels.
- `art/portraits/` and `art/terrain/` — 122 separate WebP illustrations.
- `components/` — 15 reusable SVG symbols (and WebP silhouettes).
- `fonts/` — DejaVu Sans Condensed faces used by the renderer.

The Vue client composes every card, tile, unit and marker in the browser with the
live SVG renderer in `UND/vueUND/src/js/UNDcomposer.js`; card names, numbers,
symbols and artwork are not flattened into images. To replace a name, symbol or
illustration later, edit `catalog.json` / replace the component or WebP files in
`static/UND/modular/` and rebuild the client (`node tools/build_vue.mjs`).

`INTEGRATION.md` and `composer.js` here are the original kit reference copies.
Source art, symbols and fonts were produced from the modular kit in
`~/Documents/undaunted` and the fan-made prototype assets.
