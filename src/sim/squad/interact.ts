/**
 * One interaction button, one locked target. Revives take priority; the action is fixed on
 * press, so releasing a cancelled channel never does something else.
 */
import { DT } from '../../config/game';
import { SQUAD } from '../../config/tuning';
import { clone, flatForward, hdir, hdistance, hlength, vec } from '../../core/math';
import { Flag } from '../../world/brush';
import { eyePos } from '../actor';
import { Btn } from '../commands';
import type { Command } from '../commands';
import { chestPos } from '../combat/hitbox';
import { cancelHeal, cancelReload, startReload } from '../combat/weapons';
import { attachCable, cableInReach, canStand } from '../movement';
import type { Sim } from '../sim';
import type { Actor, InteractCandidate, Interaction } from '../types';

const DOOR_REACH = 2.2;

/** Actions that start something else and therefore cancel a channel. */
const OTHER_ACTIONS =
  Btn.Fire | Btn.Melee | Btn.Throw | Btn.Tactical | Btn.Ultimate | Btn.Jump | Btn.Slot1 | Btn.Slot2 | Btn.Swap |
  Btn.Heal | Btn.Holster;

export function inReviveReach(sim: Sim, a: Actor, t: Actor): boolean {
  if (hdistance(a.pos, t.pos) > SQUAD.reviveReach || Math.abs(a.pos.y - t.pos.y) > 1.2) return false;
  return sim.world.lineClear(eyePos(a), chestPos(t), Flag.Shot);
}

export function candidates(sim: Sim, a: Actor): InteractCandidate[] {
  if (a.life !== 'alive' || a.move.mantle || a.move.cable || a.dive) return [];
  const list: InteractCandidate[] = [];
  for (const t of sim.actors) {
    if (t.squad !== a.squad || t.id === a.id || t.life !== 'downed') continue;
    if (t.revivedBy !== null && t.revivedBy !== a.id) continue;
    if (!inReviveReach(sim, a, t)) continue;
    list.push({ kind: 'revive', targetId: t.id, priority: 100 - hdistance(a.pos, t.pos), duration: SQUAD.reviveTime, label: `Revive ${t.name}` });
  }
  const f = flatForward(a.yaw);
  for (const door of sim.doors) {
    if (door.broken) continue;
    const def = sim.map.doors[door.id]!;
    const d = hdistance(a.pos, def.center);
    if (d > DOOR_REACH || Math.abs(a.pos.y - def.center.y) > 1.5) continue;
    const to = hdir(a.pos, def.center);
    if (d > 0.8 && to.x * f.x + to.z * f.z < 0.4) continue;
    list.push({ kind: 'door', targetId: door.id, priority: 40, duration: 0, label: door.open ? 'Close door' : 'Open door' });
  }
  const cable = cableInReach(sim, a);
  if (cable) list.push({ kind: 'cable', targetId: cable.id, priority: 30, duration: 0, label: 'Ride cable' });
  if (sim.rules.candidates) list.push(...sim.rules.candidates(sim, a));
  list.sort((x, y) => y.priority - x.priority);
  return list;
}

/** The candidate the button would act on right now. */
export function currentTarget(sim: Sim, a: Actor): InteractCandidate | null {
  const list = candidates(sim, a);
  if (!list.length) return null;
  if (list[0]!.kind === 'revive' && a.interactCycle === 0) return list[0]!;
  return list[a.interactCycle % list.length]!;
}

/** What each actor cycled to, and what was in reach at the time. */
const cycled = new WeakMap<Actor, { choice: string; among: string }>();
const idOf = (c: InteractCandidate): string => `${c.kind}:${c.targetId}`;
const inReachKey = (list: readonly InteractCandidate[]): string => list.map(idOf).sort().join();

/** The ping wheel's "Cycle target": move on to the next thing in reach. */
export function cycleTarget(sim: Sim, a: Actor): void {
  const list = candidates(sim, a);
  if (list.length < 2) return;
  a.interactCycle = (a.interactCycle + 1) % list.length;
  cycled.set(a, { choice: idOf(list[a.interactCycle]!), among: inReachKey(list) });
}

/**
 * A cycled choice lasts only while the same things stay in reach. After that the button goes back
 * to the top one, so a teammate who goes down beside you is revived first.
 */
function trackCycle(sim: Sim, a: Actor): void {
  const held = cycled.get(a);
  if (!held) return;
  const list = candidates(sim, a);
  if (held.among === inReachKey(list)) {
    // The choice is a thing, not a place in the list, which reorders as distances change.
    a.interactCycle = list.findIndex((c) => idOf(c) === held.choice);
    return;
  }
  cycled.delete(a);
  a.interactCycle = 0;
}

export function cancelChannel(sim: Sim, a: Actor): void {
  const it = a.interaction;
  if (!it) return;
  a.interaction = null;
  if (it.kind === 'revive') {
    const t = sim.actor(it.targetId);
    if (t && t.revivedBy === a.id) t.revivedBy = null;
    sim.emit({ t: 'reviveCancel', actor: a.id, target: it.targetId });
  } else {
    sim.rules.cancelInteraction?.(sim, a, it);
  }
}

function performInstant(sim: Sim, a: Actor, c: InteractCandidate): void {
  if (c.kind === 'door') {
    const d = sim.doors[c.targetId]!;
    sim.setDoor(c.targetId, !d.open);
  } else if (c.kind === 'cable') {
    const r = cableInReach(sim, a);
    if (r && r.id === c.targetId) attachCable(sim, a, r.id, r.t);
  } else {
    sim.rules.completeInteraction?.(sim, a, { ...c, progress: 0, button: 0 });
  }
}

function begin(sim: Sim, a: Actor, c: InteractCandidate, button: number): void {
  cancelReload(sim, a);
  cancelHeal(sim, a);
  a.ability.preview = null;
  a.move.sprinting = false;
  a.interaction = { ...c, progress: 0, button };
  if (c.kind === 'revive') {
    const t = sim.actor(c.targetId)!;
    t.revivedBy = a.id;
    sim.emit({ t: 'reviveStart', actor: a.id, target: t.id, pos: clone(t.pos) });
  }
}

export function updateInteraction(sim: Sim, a: Actor, c: Command): void {
  a.interactLatch &= c.held;
  if (c.released & Btn.Interact) a.interactLatch &= ~Btn.Interact;
  if (c.released & Btn.Use) a.interactLatch &= ~Btn.Use;
  trackCycle(sim, a);
  if (a.life !== 'alive') {
    cancelChannel(sim, a);
    return;
  }
  if (a.interaction) {
    if ((c.held & a.interaction.button) === 0) {
      cancelChannel(sim, a);
      return;
    }
    if (c.pressed & OTHER_ACTIONS) {
      a.interactLatch |= a.interaction.button;
      cancelChannel(sim, a);
      return;
    }
    a.interaction.progress += DT;
    return; // Completion happens after damage is resolved.
  }
  const use = (c.pressed & Btn.Use) !== 0;
  const interact = (c.pressed & Btn.Interact) !== 0;
  if (!use && !interact) return;
  const button = use ? Btn.Use : Btn.Interact;
  if (a.interactLatch & button) return;
  const target = currentTarget(sim, a);
  if (!target) {
    if (use) startReload(sim, a);
    return;
  }
  if (target.duration <= 0) {
    a.interactLatch |= button;
    performInstant(sim, a, target);
    // The choice is spent: the next press starts from the top again.
    a.interactCycle = 0;
    cycled.delete(a);
    return;
  }
  begin(sim, a, target, button);
}

/** Is an in-progress channel still allowed after this tick's damage? */
export function channelValid(sim: Sim, a: Actor, it: Interaction): boolean {
  if (a.life !== 'alive') return false;
  if (it.kind === 'revive') {
    const t = sim.actor(it.targetId);
    return !!t && t.life === 'downed' && t.revivedBy === a.id && inReviveReach(sim, a, t);
  }
  return candidates(sim, a).some((c) => c.kind === it.kind && c.targetId === it.targetId);
}

export function completeChannel(sim: Sim, a: Actor): void {
  const it = a.interaction!;
  a.interactLatch |= it.button;
  a.interaction = null;
  if (it.kind === 'revive') {
    const t = sim.actor(it.targetId);
    if (!t || t.life !== 'downed') return;
    t.life = 'alive';
    t.health = SQUAD.reviveHealth;
    t.shield = 0;
    t.down = null;
    t.revivedBy = null;
    t.damageLog = [];
    t.move.crouched = !canStand(sim, t);
    a.stats.revives++;
    sim.metrics.revives++;
    sim.emit({ t: 'revived', actor: t.id, by: a.id, pos: clone(t.pos) });
  } else {
    sim.rules.completeInteraction?.(sim, a, it);
  }
}

/** Short label of where the revive would happen, used by rescue prompts. */
export function reviveDistance(a: Actor, t: Actor): number {
  return hlength(vec(a.pos.x - t.pos.x, 0, a.pos.z - t.pos.z));
}
