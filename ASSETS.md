# Asset and license register

The repository holds no third-party art, models, sounds or fonts. The only binary files are the
screenshots in `docs/captures/`.

## Game content

| Asset | Source | Notes |
| --- | --- | --- |
| Characters, weapons, equipment, props | Procedural geometry in `src/render/` | Original, made for this project |
| Maps: range, Breakwater, the Basin, the Wide Basin | Map data and procedural geometry in `src/maps/` | Original |
| Surface textures, signs, ping marks | Drawn to canvas at run time (`src/render/textures.ts`, `signs.ts`, `pings.ts`) | Original |
| Sky, particles, wake ribbons and other effects | Shaders and geometry in `src/render/` | Original |
| Interface, icons, controller glyphs, favicon | HTML, CSS, inline SVG and text (`src/ui/`, `index.html`) | Original; button names are generic labels |
| Fonts | None bundled; the CSS names common system fonts with fallbacks | Nothing is downloaded |
| Audio | None | The game is silent until cleared files are added (see README) |
| Names (WAKELINE, specialists, weapons, places) | Written for this project | Working title is not trademark-checked |

## Screenshots

| File | What it shows |
| --- | --- |
| `docs/captures/range-slide.jpg` | The range's intake course |
| `docs/captures/rescue.jpg` | The rescue drill |
| `docs/captures/squad-fight.jpg` | A Breakwater skirmish |
| `docs/captures/wake-lane.jpg` | The range's wake lane |

All four are taken from this game by `scripts/capture.mjs` and show only the content above, drawn
with the system fonts of the machine that took them.

## Libraries

| Package | Version | License | Shipped in the build |
| --- | --- | --- | --- |
| three | 0.188.0 | MIT | Yes |
| vite | 8.4.5 | MIT | No (build tool) |
| typescript | 6.0.3 | Apache-2.0 | No |
| tsx | 4.23.16 | MIT | No (tests and scripts) |
| playwright | 1.63.0 | Apache-2.0 | No (smoke test, profile and screenshots) |
| @types/three, @types/node | 0.188.0, 22.20.8 | MIT | No |

`package-lock.json` records the packages these pull in.

three.js is under the MIT License (copyright the three.js authors), which asks for its notice to
travel with copies. Minifying strips it from the code, so `npm run build` also writes
`dist/THIRD-PARTY-LICENSES.md` with the notices of the bundled libraries: keep that file with any
copy of the build.

No license has been chosen for this repository's own code.
