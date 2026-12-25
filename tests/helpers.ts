import { DT } from '../src/config/game';
import type { ActorSpec, Loadout } from '../src/sim/actor';
import { emptyCommand } from '../src/sim/commands';
import type { Command } from '../src/sim/commands';
import { testRules } from '../src/sim/modes/test';
import { Sim } from '../src/sim/sim';
import type { SimOptions } from '../src/sim/sim';
import { testMap } from '../src/maps/testmap';
import { eyePos } from '../src/sim/actor';
import { pitchFromDir, sub, yawFromDir } from '../src/core/math';
import type { Vec3 } from '../src/core/math';
import type { Actor } from '../src/sim/types';
import type { MapDef } from '../src/world/map';

export function makeSim(specs: Partial<ActorSpec>[], opts: Partial<SimOptions> = {}, loadout?: Loadout, map: MapDef = testMap()): Sim {
  return new Sim(map, testRules(specs, loadout), 1234, opts);
}

export interface Ctl {
  move?: [number, number];
  held?: number;
  pressed?: number;
}

/** Step the sim for `ticks`, building actor commands with `fn` (pressed edges derived from held). */
export function run(sim: Sim, ticks: number, fn: (actor: Actor, tick: number) => Ctl | null = () => null): void {
  for (let t = 0; t < ticks; t++) {
    const cmds = new Map<number, Command>();
    for (const a of sim.actors) {
      const c = fn(a, t);
      if (!c) continue;
      const cmd = emptyCommand();
      if (c.move) [cmd.moveX, cmd.moveY] = c.move;
      const heldNow = (c.held ?? 0) | (c.pressed ?? 0);
      cmd.held = heldNow;
      cmd.pressed = (c.pressed ?? 0) | (heldNow & ~a.heldButtons);
      cmd.released = a.heldButtons & ~heldNow;
      cmds.set(a.id, cmd);
    }
    sim.step(cmds);
  }
}

export const seconds = (s: number): number => Math.round(s / DT);

export function aimAt(a: Actor, p: Vec3): void {
  const d = sub(p, eyePos(a));
  a.yaw = yawFromDir(d);
  a.pitch = pitchFromDir(d);
}

export const hspeed = (a: Actor): number => Math.hypot(a.vel.x, a.vel.z);

/**
 * Milliseconds of processor time this thread has used. Cost tests read this rather than the clock on
 * the wall, so that waiting for a core on a busy machine does not count against the code. It moves in
 * steps of a scheduler tick (a few ms): time one long call, or add up many short ones.
 */
export function cpuMs(): number {
  // Node before 22.19 has only the whole process's figure.
  const u = process.threadCpuUsage?.() ?? process.cpuUsage();
  return (u.user + u.system) / 1000;
}
