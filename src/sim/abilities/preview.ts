/**
 * Placement previews. The same function drives the on-screen preview, the commit check and bot
 * aiming, so what the player sees is exactly what deploys.
 */
import { ABILITY } from '../../config/abilities';
import { MOVE } from '../../config/tuning';
import type { Vec3 } from '../../core/math';
import { addS, clone, distance, dot, flatForward, forwardFromAngles, hdir, hdistance, normalize, sub, vec } from '../../core/math';
import { Flag } from '../../world/brush';
import { eyePos } from '../actor';
import { chestPos } from '../combat/hitbox';
import { sightClear } from '../combat/vision';
import type { Sim } from '../sim';
import type { Actor } from '../types';
import { GUST_LENGTH } from '../wake';

export interface AbilityPreview {
  slot: 'tactical' | 'ultimate';
  kind: 'tow' | 'gust' | 'spindle' | 'thread' | 'yard';
  valid: boolean;
  /** Why it cannot be placed. */
  reason: string;
  /** Lane ends, spindle spot, thread anchors, sensor spots or tow path. */
  points: Vec3[];
  target: number | null;
}

const invalid = (p: AbilityPreview, reason: string): AbilityPreview => ({ ...p, valid: false, reason });

/** Room to stand a thing of this size on flat ground. */
function flatGround(sim: Sim, x: number, fromY: number, z: number, drop = 3): Vec3 | null {
  const g = sim.world.groundAt(x, fromY, z, drop);
  if (!g || g.normal.y < 0.9) return null;
  if (sim.world.overlaps(vec(x, g.y + 0.55, z), 0.3, 0.45, Flag.Solid)) return null;
  return vec(x, g.y, z);
}

/**
 * A tow needs the rigger to see the ally (no wall or sight cloud between) and a clean run for
 * the cable (glass and railings stop it although they can be seen through).
 */
export function towSight(sim: Sim, rigger: Actor, ally: Actor): boolean {
  const eye = eyePos(rigger);
  const chest = chestPos(ally);
  return sightClear(sim, eye, chest) && sim.world.lineClear(eye, chest, Flag.Shot);
}

/** Where the view ray lands, or a point `fallback` meters ahead. */
function aimPoint(sim: Sim, a: Actor, reach: number, fallback: number): { point: Vec3; normal: Vec3 | null } {
  const eye = eyePos(a);
  const dir = forwardFromAngles(a.yaw, a.pitch);
  const h = sim.world.ray(eye, addS(eye, dir, reach), Flag.Shot);
  if (h.fraction < 1) return { point: h.point, normal: h.normal };
  return { point: addS(eye, forwardFromAngles(a.yaw, 0), fallback), normal: null };
}

function towPreview(sim: Sim, a: Actor): AbilityPreview {
  const base: AbilityPreview = { slot: 'tactical', kind: 'tow', valid: false, reason: '', points: [], target: null };
  const eye = eyePos(a);
  const dir = forwardFromAngles(a.yaw, a.pitch);
  let best: Actor | null = null;
  let bestAngle = Math.PI;
  let anyDowned = false;
  for (const t of sim.actors) {
    if (t.squad !== a.squad || t.id === a.id || t.life !== 'downed') continue;
    anyDowned = true;
    const c = chestPos(t);
    if (distance(eye, c) > ABILITY.towRange || !towSight(sim, a, t)) continue;
    const angle = Math.acos(Math.min(1, dot(normalize(sub(c, eye)), dir)));
    if (angle < bestAngle) {
      bestAngle = angle;
      best = t;
    }
  }
  if (!best) return invalid(base, anyDowned ? 'No line of sight to a downed ally' : 'No downed ally');
  base.target = best.id;
  base.points = [clone(best.pos)];
  if (bestAngle > ABILITY.towCone) return invalid(base, 'Look at the ally to tow');
  const dist = hdistance(best.pos, a.pos);
  const pull = Math.min(ABILITY.towPull, dist - 1.1);
  if (pull < 0.5) return invalid(base, 'Already within reach');
  const d = hdir(best.pos, a.pos);
  const x = best.pos.x + d.x * pull;
  const z = best.pos.z + d.z * pull;
  const g = sim.world.groundAt(x, best.pos.y + 1, z, 2.2);
  if (!g || Math.abs(g.y - best.pos.y) > 1.1) return invalid(base, 'No floor to pull onto');
  const dest = vec(x, g.y + 0.01, z);
  base.points = [clone(best.pos), dest];
  const half = MOVE.downedHeight / 2;
  const swept = sim.world.trace(vec(best.pos.x, best.pos.y + half + 0.05, best.pos.z), vec(x, dest.y + half + 0.05, z), MOVE.radius - 0.05, half - 0.02, Flag.Solid);
  if (swept.fraction < 1 || swept.startSolid) return invalid(base, 'Tow path is blocked');
  return { ...base, valid: true };
}

function gustPreview(sim: Sim, a: Actor): AbilityPreview {
  const base: AbilityPreview = { slot: 'ultimate', kind: 'gust', valid: false, reason: '', points: [], target: null };
  const dir = flatForward(a.yaw);
  const start = clone(a.pos);
  const from = vec(start.x, start.y + 1, start.z);
  const hit = sim.world.ray(from, addS(from, dir, GUST_LENGTH), Flag.Solid);
  const len = hit.fraction * GUST_LENGTH;
  base.points = [start, addS(start, dir, len)];
  if (!a.move.grounded) return invalid(base, 'Stand on the ground');
  if (len < ABILITY.gustMinLength) return invalid(base, 'Not enough open lane');
  return { ...base, valid: true };
}

function spindlePreview(sim: Sim, a: Actor): AbilityPreview {
  const base: AbilityPreview = { slot: 'ultimate', kind: 'spindle', valid: false, reason: '', points: [], target: null };
  const aim = aimPoint(sim, a, ABILITY.spindlePlace, 3);
  const back = aim.normal ? addS(aim.point, aim.normal, 0.35) : aim.point;
  const g = flatGround(sim, back.x, back.y + 0.6, back.z);
  if (!g) return invalid({ ...base, points: [back] }, 'Needs flat ground');
  base.points = [g];
  if (!sim.world.lineClear(eyePos(a), vec(g.x, g.y + 0.6, g.z), Flag.Shot)) return invalid(base, 'No line of sight to that spot');
  return { ...base, valid: true };
}

function threadPreview(sim: Sim, a: Actor): AbilityPreview {
  const base: AbilityPreview = { slot: 'tactical', kind: 'thread', valid: false, reason: '', points: [], target: null };
  const anchor = a.ability.anchor;
  if (anchor) base.points = [clone(anchor)];
  const eye = eyePos(a);
  const dir = forwardFromAngles(a.yaw, a.pitch);
  const h = sim.world.ray(eye, addS(eye, dir, ABILITY.threadReach), Flag.Solid);
  if (h.fraction >= 1) return invalid(base, 'Aim at a wall, post or rail');
  const nh = hdir(vec(0, 0, 0), vec(h.normal.x, 0, h.normal.z));
  const out = addS(h.point, h.normal, 0.08);
  const g = sim.world.groundAt(out.x, out.y + 0.3, out.z, 3);
  if (!g) return invalid(base, 'No floor under that anchor');
  const p = vec(out.x, g.y + ABILITY.threadHeight, out.z);
  // The anchor must still be fixed to something at thread height.
  if (Math.abs(nh.x) + Math.abs(nh.z) < 0.5 || sim.world.lineClear(p, addS(p, nh, -0.5), Flag.Solid)) {
    return invalid({ ...base, points: [...base.points, p] }, 'Aim at a wall, post or rail');
  }
  base.points = [...base.points, p];
  if (!anchor) return { ...base, valid: true };
  const len = distance(anchor, p);
  if (len < ABILITY.threadMin) return invalid(base, 'Second anchor is too close');
  if (len > ABILITY.threadMax) return invalid(base, 'Second anchor is too far');
  if (Math.abs(anchor.y - p.y) > 0.6) return invalid(base, 'Anchors are at different heights');
  if (!sim.world.lineClear(anchor, p, Flag.Solid)) return invalid(base, 'Something blocks the filament');
  return { ...base, valid: true };
}

function yardPreview(sim: Sim, a: Actor): AbilityPreview {
  const base: AbilityPreview = { slot: 'ultimate', kind: 'yard', valid: false, reason: '', points: [], target: null };
  const aim = aimPoint(sim, a, ABILITY.yardPlace, 10);
  const center = aim.normal ? addS(aim.point, aim.normal, 0.4) : aim.point;
  if (!sim.world.lineClear(eyePos(a), addS(center, vec(0, 0.5, 0), 1), Flag.Shot)) return invalid(base, 'No line of sight to that spot');
  base.points = yardSpots(sim, center, a.yaw);
  // All three or none: a short yard would cost the full recharge for less.
  if (base.points.length < 3) return invalid(base, 'Not enough open ground');
  return { ...base, valid: true };
}

/** Sensor spots around `center`: the usual triangle, else whatever open ground is left. */
function yardSpots(sim: Sim, center: Vec3, yaw: number): Vec3[] {
  const spot = (angle: number, r: number) =>
    flatGround(sim, center.x + Math.cos(angle) * r, center.y + 2, center.z - Math.sin(angle) * r, 5);
  const points: Vec3[] = [];
  for (let i = 0; i < 3; i++) {
    const angle = yaw + Math.PI / 2 + (i * Math.PI * 2) / 3;
    const g = spot(angle, ABILITY.yardSpread) ?? spot(angle, ABILITY.yardSpread * 0.55);
    if (g) points.push(g);
  }
  if (points.length === 3) return points;
  // Fill the gaps from a ring of other bearings and distances, each time taking the spot farthest
  // from those already chosen.
  const spare: Vec3[] = [];
  for (const k of [1, 0.75, 0.55, 1.2, 0.35]) {
    for (let i = 0; i < 24; i++) {
      const g = spot(yaw + Math.PI / 2 + (i * Math.PI) / 12, ABILITY.yardSpread * k);
      if (g) spare.push(g);
    }
  }
  while (points.length < 3) {
    let best: Vec3 | null = null;
    let bestGap: number = ABILITY.yardMinGap;
    for (const p of spare) {
      const gap = points.reduce((m, q) => Math.min(m, distance(p, q)), Infinity);
      if (gap >= bestGap && (best === null || gap > bestGap)) {
        best = p;
        bestGap = gap;
      }
    }
    if (!best) break;
    points.push(best);
  }
  return points;
}

/** The preview for the ability the actor is currently aiming, or null. */
export function abilityPreview(sim: Sim, a: Actor): AbilityPreview | null {
  const slot = a.ability.preview;
  if (slot !== 'tactical' && slot !== 'ultimate') return null;
  if (a.specialist === 'spool') return slot === 'tactical' ? towPreview(sim, a) : spindlePreview(sim, a);
  if (a.specialist === 'gauge') return slot === 'tactical' ? threadPreview(sim, a) : yardPreview(sim, a);
  return slot === 'ultimate' ? gustPreview(sim, a) : null;
}
