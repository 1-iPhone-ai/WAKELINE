/** Geometry used by unit tests. */
import { MapBuilder } from '../world/map';
import { vec } from '../core/math';
import { Flag, SOLID_ALL, SOLID_CLEAR } from '../world/brush';
import type { MapDef } from '../world/map';

export function testMap(): MapDef {
  const b = new MapBuilder('test', 'Test', { min: vec(-60, -10, -60), max: vec(60, 30, 60) }, -8);
  // Floor, split by a 4.6 m drainage gap running along x at z in [-24.6, -20].
  b.box(-50, -1, -20, 50, 0, 50, 'concrete');
  // The far lip of the drainage channel is slick: it cannot be grabbed.
  b.box(-50, -1, -50, 50, 0, -24.6, 'concrete', SOLID_ALL | Flag.NoMantle);
  b.box(-50, -4, -24.6, 50, -3, -20, 'dark'); // channel floor
  // Pipe across x = 20 leaving 1.25 m clearance.
  b.box(18, 1.25, -10.4, 22, 1.7, -9.6, 'pipe');
  // A 1.9 m ledge at x = -20 and the same ledge under a low ceiling at x = -30.
  b.box(-22, 0, -8, -18, 1.9, -6, 'steel');
  b.box(-32, 0, -8, -28, 1.9, -6, 'steel');
  b.box(-32, 2.7, -8.5, -28, 3.2, -4, 'steel');
  // Thin wall at x = 30, and a railing at x = 36.
  b.box(28, 0, -5.05, 32, 3, -4.95, 'ceramic');
  b.railing(34, -5, 38, -5, 0);
  // Stairs up and a ramp.
  b.stairs(8, 0, 10, 12, 1.5, 14, 'z+', 'deck');
  b.box(8, 0, 14, 12, 1.5, 18, 'deck');
  b.ramp(-12, 0, 10, -8, 2, 18, 'z+', 'deck');
  b.box(-12, 0, 18, -8, 2, 22, 'deck');
  // Glass pane (solid, see-through).
  b.box(-2, 0, 30, 2, 3, 30.1, 'glass', SOLID_CLEAR);
  // A 1.5 m wall: a standing shooter sees over it while the muzzle may not.
  b.box(43, 0, -5.1, 47, 1.5, -4.9, 'concrete');
  // A cable 3 m up.
  b.cable(-40, 3.4, 20, -40, 3.4, -10);
  b.spawn('a', 0, 0.01, 40, 0);
  return b.build();
}
