# Asset and license register

## Game content

| Asset | Source | Notes |
| --- | --- | --- |
| Characters, weapons, equipment, props, maps | Procedural geometry in `src/render/` and `src/maps/` | Original, made for this project |
| Surface textures, signs, ping marks | Drawn to canvas at run time (`src/render/textures.ts`, `signs.ts`, `pings.ts`) | Original |
| Icons, controller glyphs, favicon | Inline SVG and text (`src/ui/`, `index.html`) | Original; button names are generic labels |
| Fonts | None bundled; the CSS names common system fonts with fallbacks | Nothing is downloaded |
| Audio | None | The game is silent until cleared files are added (see README) |
| Names (WAKELINE, specialists, weapons, places) | Written for this project | Working title is not trademark-checked |

## Libraries

| Package | Version | License | Shipped in the build |
| --- | --- | --- | --- |
| three | 0.188.0 | MIT | Yes |
| vite | 8.4.5 | MIT | No (build tool) |
| typescript | 6.0.3 | Apache-2.0 | No |
| tsx | 4.23.16 | MIT | No |
| playwright | 1.63.0 | Apache-2.0 | No (smoke test) |
| @types/three, @types/node | 0.188.0, 22.20.8 | MIT | No |

No license has been chosen for this repository's own code.
