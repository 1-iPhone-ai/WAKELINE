/** Door state lamps are placed where they can be seen. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildBasinMap } from '../src/maps/basin';
import { lampSpots } from '../src/render/doors';
import { Flag } from '../src/world/brush';
import type { Brush } from '../src/world/brush';
import type { DoorDef, MapDef } from '../src/world/map';

const contains = (b: Brush, x: number, y: number, z: number): boolean => {
  for (let i = 0; i < b.planes.length; i += 4) if (b.planes[i]! * x + b.planes[i + 1]! * y + b.planes[i + 2]! * z > b.planes[i + 3]! + 1e-6) return false;
  return true;
};

function inSolid(map: MapDef, def: DoorDef, [x, y, z]: [number, number, number]): boolean {
  const wx = def.center.x + (def.axis === 'x' ? x : -z);
  const wz = def.center.z + (def.axis === 'x' ? z : x);
  return map.brushes.some((b) => b.flags & Flag.Solid && !(b.flags & Flag.Door) && contains(b, wx, def.center.y + y, wz));
}

test('no door on the basin has a lamp buried in a wall or a roof', () => {
  const map = buildBasinMap();
  let beside = 0;
  for (const def of map.doors) {
    const spots = lampSpots(map, def);
    assert.equal(spots.length, 2);
    for (const spot of spots) {
      const [x, y, z] = spot;
      // The lamp's face, across its width.
      for (const dx of [-0.16, 0, 0.16]) assert.ok(!inSolid(map, def, [x + dx, y, z + Math.sign(z) * 0.006]), `door ${def.id} lamp at ${spot} is buried`);
      assert.ok(Math.abs(x) < def.width / 2 + 0.5 && y > def.height - 0.5 && y < def.height + 0.5, `door ${def.id} lamp stays by its door`);
      if (x !== 0) {
        beside++;
        assert.ok(inSolid(map, def, [x, y, z - Math.sign(z) * 0.02]), `door ${def.id} lamp beside it is mounted on a wall`);
      }
    }
  }
  // The control room's doors reach its roof, so their lamps go on the glass beside them.
  assert.ok(beside > 0);
});
