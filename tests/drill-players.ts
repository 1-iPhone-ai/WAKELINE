/**
 * Scripted players for the rescue drill, used by the tests and by scripts/drill-figures.ts. They
 * stand in for a person when the drill is measured; they are not a substitute for a playtest.
 */
import type { createBotDirector } from '../src/ai/director';
import { DT } from '../src/config/game';
import { clamp, hdistance, pitchFromDir, sub, vec, wrapAngle, yawFromDir } from '../src/core/math';
import type { Vec3 } from '../src/core/math';
import { Rng } from '../src/core/rng';
import { eyePos } from '../src/sim/actor';
import { chestPos, headPos } from '../src/sim/combat/hitbox';
import { sightClear } from '../src/sim/combat/vision';
import { Btn, emptyCommand } from '../src/sim/commands';
import type { Command } from '../src/sim/commands';
import type { GameEvent } from '../src/sim/events';
import { canStand } from '../src/sim/movement';
import type { Sim } from '../src/sim/sim';
import type { Actor } from '../src/sim/types';
import { seconds } from './helpers';

/**
 * A plain human-like trigger finger: after a moment to react it turns, at a limited rate, onto the
 * nearest enemy it can see and fires. Before the rescue only somebody close is worth stopping for.
 * True while it has the command, which puts the route on hold.
 */
export function gunner(sim: Sim, me: Actor, seed: number): (cmd: Command, rescued: boolean, midJump: boolean) => boolean {
  const rng = new Rng(seed * 7 + 3);
  let seen = -1;
  let since = 0;
  let errY = 0;
  let errP = 0;
  let errAt = 0;
  return (cmd, rescued, midJump) => {
    const eye = eyePos(me);
    let foe: Actor | null = null;
    let near = Infinity;
    for (const o of sim.actors) {
      if (o.squad === me.squad || o.life !== 'alive') continue;
      if (!sightClear(sim, eye, chestPos(o)) && !sightClear(sim, eye, headPos(o))) continue;
      const d = hdistance(me.pos, o.pos);
      if (d < near) [near, foe] = [d, o];
    }
    if (!foe) {
      seen = -1;
      return false;
    }
    if (foe.id !== seen) [seen, since] = [foe.id, sim.time];
    if (sim.time - since <= 0.35 || (!rescued && (near >= 10 || midJump))) return false;
    if (sim.time >= errAt) [errY, errP, errAt] = [rng.gaussian() * 0.025, rng.gaussian() * 0.015, sim.time + 0.2];
    const to = sub(chestPos(foe), eye);
    const yaw = yawFromDir(to) + errY;
    cmd.dYaw = clamp(wrapAngle(yaw - (me.yaw + me.recoilYaw * 0.6)), -5 * DT, 5 * DT);
    cmd.dPitch = clamp(pitchFromDir(to) + errP - (me.pitch + me.recoilPitch * 0.6), -5 * DT, 5 * DT);
    if (me.holstered) cmd.held |= Btn.Slot1;
    const gun = me.weapons[me.active];
    if (gun && gun.ammo === 0 && !me.reload) cmd.held |= Btn.Reload;
    if (Math.abs(wrapAngle(yaw - me.yaw)) < 0.04 && near < 40) cmd.held |= Btn.Ads;
    if (Math.abs(wrapAngle(yaw - (me.yaw + me.recoilYaw + cmd.dYaw))) < 0.05) cmd.held |= Btn.Fire;
    return true;
  };
}

/**
 * Shoots without stopping: once past the jump, at the nearest enemy within 30 m it can see, with no
 * reaction time or aiming error, walking on the way it was going. Never during the revive.
 */
export function onTheMove(sim: Sim, me: Actor): (cmd: Command, pastJump: boolean) => void {
  return (cmd, pastJump) => {
    if (!pastJump || me.interaction) return;
    const eye = eyePos(me);
    let foe: Actor | null = null;
    let near = 30;
    for (const o of sim.actors) {
      if (o.squad === me.squad || o.life !== 'alive' || !sightClear(sim, eye, chestPos(o))) continue;
      const d = hdistance(me.pos, o.pos);
      if (d <= near) [near, foe] = [d, o];
    }
    if (!foe) return;
    const to = sub(chestPos(foe), eye);
    const yaw = yawFromDir(to);
    // The feet go on while the view comes round.
    const off = wrapAngle(me.yaw + cmd.dYaw - yaw);
    const walk = cmd.moveY;
    cmd.moveY = walk * Math.cos(off);
    cmd.moveX = -walk * Math.sin(off);
    cmd.dYaw = wrapAngle(yaw - me.yaw);
    cmd.dPitch = pitchFromDir(to) - me.pitch;
    const gun = me.weapons[me.active];
    cmd.held = gun && gun.ammo === 0 ? Btn.Reload : Btn.Fire;
  };
}

/**
 * The drill's intended route, run by a scripted player (actor 0): holster, sprint off the ramp head,
 * slide under the pipe, jump the gap (leaving a wake), revive the ally at the winch and hold beside
 * it. Given a `gunner` it also fights whoever it sees; `onTheMove` shoots without leaving the route.
 * Stops when the drill is decided.
 */
export function runDrill(
  sim: Sim, director: ReturnType<typeof createBotDirector>, limit: number, onEvent: (e: GameEvent) => void,
  shoot?: ReturnType<typeof gunner>, onTick?: () => void, shootBack?: ReturnType<typeof onTheMove>,
): void {
  const [me, ally] = sim.actors as [Actor, Actor];
  let phase = 0;
  let slid = false;
  let jumped = false;
  const cmds = new Map<number, Command>();
  for (let i = 0; i < seconds(limit) && !sim.rules.outcome?.(sim); i++) {
    cmds.clear();
    director.think(sim, cmds);
    const cmd = emptyCommand();
    const face = (p: Vec3): void => void (cmd.dYaw = wrapAngle(yawFromDir(sub(p, me.pos)) - me.yaw));
    const head = vec(0, 2.4, 15);
    const beside = vec(ally.pos.x, 0, ally.pos.z + 1.2);
    if (me.life === 'downed') {
      cmd.held = Btn.Ads;
    } else if (shoot?.(cmd, phase === 5, phase === 2 && slid && me.pos.z > -10)) {
      // Aiming: the route waits.
    } else if (phase === 0) {
      cmd.held = Btn.Holster;
      phase = 1;
    } else if (phase === 1) {
      face(head);
      cmd.moveY = 1;
      if (hdistance(me.pos, head) < 0.6) phase = 2;
    } else if (phase === 2) {
      cmd.dYaw = wrapAngle(-me.yaw);
      cmd.moveY = 1;
      const slide: boolean = !slid && me.pos.z <= 3.5;
      const jump: boolean = slid && !jumped && me.pos.z <= -2.6 && canStand(sim, me);
      cmd.held = slid && !jumped ? Btn.Crouch : Btn.Sprint;
      cmd.held |= (slide ? Btn.Crouch : 0) | (jump ? Btn.Jump : 0);
      slid ||= slide;
      jumped ||= jump;
      if (me.pos.z <= -11) phase = 3;
    } else if (phase === 3) {
      face(beside);
      cmd.moveY = 1;
      if (hdistance(me.pos, beside) < 0.4) phase = 4;
    } else if (phase === 4) {
      face(ally.pos);
      cmd.held = Btn.Interact;
      if (ally.life !== 'downed') phase = 5;
    } else {
      const post = vec(1.5, 0, -14.5);
      face(post);
      if (hdistance(me.pos, post) > 0.8) cmd.moveY = 1;
    }
    if (me.life === 'alive') shootBack?.(cmd, phase >= 3);
    cmd.pressed = cmd.held & ~me.heldButtons;
    cmd.released = me.heldButtons & ~cmd.held;
    if (me.life !== 'out') cmds.set(me.id, cmd);
    sim.step(cmds);
    for (const e of sim.events) onEvent(e);
    onTick?.();
  }
}
