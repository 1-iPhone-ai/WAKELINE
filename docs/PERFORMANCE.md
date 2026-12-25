# Performance

The same crowded fight at 6, 18, 36 and 60 contestants (2, 6, 12 and 20 squads of three).

**No real GPU was measured. The target of a steady 60 FPS at 1080p is unverified.** The frame
times below are from a headless browser that draws in software. They compare the sizes with each
other and say nothing about frame rate on a player's machine.

## Setup

| | |
| --- | --- |
| Hardware | Intel Xeon processor at 2.10 GHz, 4 cores, no GPU (a shared cloud container) |
| Runtime | Node 22.24.0 for bot and simulation cost; Chromium 159.0.8154.112, headless, software WebGL for frames |
| Resolution and preset | 1920x1080, medium |
| Seed | 1 |
| Code | commit `6c34f8e` |
| Command | `npm run profile -- --match 90 --render` |

The encounter: a Trios match with everyone already on the ground, armed, in one patch of open
ground. Health and ammunition are topped up all the time, so the number of contestants does not fall.
Sizes from 27 contestants up play on the Wide Basin, as in the game.

## Bot and simulation cost per tick (headless node)

A tick at 60 Hz is 16.7 ms. Times are in milliseconds, as median / 95th / 99th percentile.

### Crowded encounter, 20 s after 2 s of warm-up

| Contestants | Map | Bots | Simulation | Total | 95th percentile share of a tick | Shots per second |
| --- | --- | --- | --- | --- | --- | --- |
| 6 | Basin | 0.10 / 0.26 / 0.47 | 0.05 / 0.11 / 0.21 | 0.15 / 0.35 / 0.79 | 2% | 25 |
| 18 | Basin | 0.28 / 0.80 / 1.47 | 0.09 / 0.25 / 0.93 | 0.38 / 1.08 / 1.74 | 7% | 32 |
| 36 | Wide Basin | 0.88 / 1.71 / 2.24 | 0.17 / 0.31 / 1.04 | 1.07 / 1.98 / 2.58 | 12% | 97 |
| 60 | Wide Basin | 1.96 / 2.83 / 3.26 | 0.29 / 0.44 / 1.16 | 2.26 / 3.21 / 3.67 | 19% | 171 |

### First 90 s of an ordinary all-bot match, drop and looting included

| Contestants | Map | Bots | Simulation | Total | 95th percentile share of a tick | Shots per second |
| --- | --- | --- | --- | --- | --- | --- |
| 6 | Basin | 0.03 / 0.16 / 0.32 | 0.02 / 0.05 / 0.10 | 0.05 / 0.20 / 0.43 | 1% | 0 |
| 18 | Basin | 0.13 / 0.36 / 0.71 | 0.04 / 0.09 / 0.15 | 0.17 / 0.44 / 1.01 | 3% | 0 |
| 36 | Wide Basin | 0.34 / 0.69 / 1.35 | 0.11 / 0.18 / 0.33 | 0.46 / 0.90 / 1.58 | 5% | 1 |
| 60 | Wide Basin | 1.04 / 1.97 / 2.63 | 0.30 / 0.48 / 1.38 | 1.37 / 2.44 / 3.10 | 15% | 19 |

Building the bots' navigation takes 1.6 s on the Basin and 2.8 s on the Wide Basin, once per map.

## Frames and draw calls (headless, software rendering)

The crowded encounter, watched by the player from the middle of it: 4 s of warm-up, then a 15 s
window. A window holds only a few dozen frames at this speed, so the percentiles are rough.

| Contestants | Map | Frame time, median / 95th percentile (ms) | Draw calls (max) | Triangles (max) | Simulated seconds per real second |
| --- | --- | --- | --- | --- | --- |
| 6 | Basin | 300.0 / 316.7 | 63 | 76,358 | 0.34 |
| 18 | Basin | 300.0 / 333.2 | 68 | 86,444 | 0.33 |
| 36 | Wide Basin | 350.0 / 516.6 | 81 | 135,978 | 0.28 |
| 60 | Wide Basin | 383.3 / 449.9 | 91 | 159,508 | 0.27 |

The simulation runs at about a third of real time here because it catches up at most six ticks a
frame, and software frames take 0.3 s or more.

## What this does and does not show

- On this processor the bots and the simulation use under a fifth of a 60 Hz tick at 60
  contestants (95th percentile 3.2 ms), measured in node, not in a browser.
- Draw calls and triangle counts do not depend on the machine. How long a GPU takes to draw them
  has not been measured.
- Not measured: a real GPU, the low and high presets, other resolutions, other browsers, memory use.
- The figures are from commit `6c34f8e`. Bot behavior has changed since (listed under "Changes after
  commit `6c34f8e`" in `PROGRESS.md`) and they were not taken again. The profiled encounter is a
  Trios one; the latest changes, to Breakwater, leave all-bot Trios matches as they were (same output
  on seeds 1-30).

Sizes above 18 contestants stay labelled experimental in the menus until frame rate has been
measured on real hardware and someone has played them.
