import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildNav } from '../src/ai/nav';
import type { NavMesh } from '../src/ai/nav';
import { buildBasinMap } from '../src/maps/basin';
import { buildBreakwaterMap } from '../src/maps/breakwater';
import { buildGreatBasinMap } from '../src/maps/great-basin';
import type { MapDef } from '../src/world/map';

/** Nodes that can be walked (climbed, leapt) to from `start` but not back to it. */
function traps(nav: NavMesh, start: number): number[] {
  const { count, eStart, eTo } = nav.d;
  const back: number[][] = Array.from({ length: count }, () => []);
  const on = (v: number): number[] => Array.from(eTo.subarray(eStart[v]!, eStart[v + 1]!));
  for (let v = 0; v < count; v++) for (const w of on(v)) back[w]!.push(v);
  const flood = (next: (v: number) => readonly number[]): Uint8Array => {
    const seen = new Uint8Array(count);
    const open = [start];
    seen[start] = 1;
    while (open.length) {
      for (const w of next(open.pop()!)) {
        if (seen[w]) continue;
        seen[w] = 1;
        open.push(w);
      }
    }
    return seen;
  };
  const there = flood(on);
  const home = flood((v) => back[v]!);
  return [...there.keys()].filter((v) => there[v] && !home[v]);
}

for (const build of [buildBasinMap, buildGreatBasinMap, buildBreakwaterMap] as (() => MapDef)[]) {
  const map = build();
  test(`${map.name}: nowhere a bot can get to is somewhere it cannot get away from`, () => {
    const nav = buildNav(map);
    // Start where a match does: by a supply spot, or a spawn on the maps with none.
    const spot = nav.nearest(map.lootSpots[0]?.pos ?? Object.values(map.spawns)[0]![0]!.pos)!;
    const { count, px, py, pz } = nav.d;
    let start = 0;
    for (let v = 1; v < count; v++) {
      if (Math.hypot(px[v]! - spot.x, py[v]! - spot.y, pz[v]! - spot.z) < Math.hypot(px[start]! - spot.x, py[start]! - spot.y, pz[start]! - spot.z)) start = v;
    }
    const stuck = traps(nav, start);
    assert.deepEqual(stuck.slice(0, 5).map((v) => [px[v], py[v], pz[v]].map((n) => Math.round(n! * 10) / 10)), [], `${stuck.length} one-way places`);
  });
}
