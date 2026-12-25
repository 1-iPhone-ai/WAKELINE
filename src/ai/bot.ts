/**
 * One bot: senses, a periodic decision, and the per-tick translation of that decision into the
 * same command a player produces.
 */
import { DT } from '../config/game';
import { WEAPONS } from '../config/weapons';
import type { Vec3 } from '../core/math';
import { clone, distance, dot, forwardFromAngles, hdir, hdistance, normalize, sub, vec, yawFromDir } from '../core/math';
import type { Rng } from '../core/rng';
import { eyePos, magazineSize } from '../sim/actor';
import { Btn, emptyCommand } from '../sim/commands';
import type { Command } from '../sim/commands';
import { chestPos } from '../sim/combat/hitbox';
import { bestConsumable } from '../sim/combat/weapons';
import type { Sim } from '../sim/sim';
import { inReviveReach } from '../sim/squad/interact';
import type { Actor, Device } from '../sim/types';
import { atOnceWithin, BEHAVIORS, hurtFirst, outOfTime, provoked } from './behaviors';
import type { Behavior, Ctx, Memory, Plan } from './behaviors';
import {
  aimOff, aimPoint, bestSlot, chooseTarget, EFFECTIVE_RANGE, lookAngles, muzzleClear, newAim, newTrigger, pullTrigger,
  turnToward, wander,
} from './combat';
import { newCast, ready, runCast } from './kit';
import type { Cast } from './kit';
import { pathLength } from './nav';
import type { NavGraph, NavStats } from './nav';
import { Perception } from './perception';
import type { Contact } from './perception';
import type { Profile } from './profile';
import type { Member, Order, Squad } from './squad';
import { Steering } from './steering';
import * as T from './tactics';
import { TRIOS_BEHAVIORS } from './trios/behaviors';
import type { DropPlanner } from './trios/drop';
import { gift, spareGun } from './trios/gear';
import { Stash } from './trios/stash';
import { useHands, useLook, useReach } from './trios/use';
import type { Use } from './trios/use';

const ALL_BEHAVIORS: readonly Behavior[] = [...TRIOS_BEHAVIORS, ...BEHAVIORS];
/** A far-off enemy is in a follower's way within about 25 degrees of where it is headed. */
const IN_THE_WAY = 0.9;

/** The gun to have out when nothing is in sight: the first slot, unless the second is the real one. */
function primarySlot(a: Actor): number {
  const [first, second] = a.weapons;
  if (!second || second.id === 'dart') return first ? 0 : 1;
  return !first || first.id === 'dart' || (first.ammo === 0 && a.ammo[WEAPONS[first.id].ammo] === 0) ? 1 : 0;
}

/**
 * Landmark name for callouts: the first area containing the point (maps list specific places
 * before the wide ones around them), else the closest.
 */
export function place(sim: Sim, p: Vec3): string {
  let best = '';
  let bestD = Infinity;
  for (const a of sim.map.areas) {
    const flat = hdistance(a.center, p);
    const dy = Math.abs(a.center.y - p.y);
    if (flat <= a.radius && dy < 2.5) return a.name.toLowerCase();
    const d = flat + dy * 3;
    if (d < bestD) {
      bestD = d;
      best = a.name;
    }
  }
  return best.toLowerCase() || 'there';
}

export class Bot implements Member {
  readonly senses: Perception;
  /** Squadmates still in the round; the director refills it each tick. */
  readonly allies: Actor[] = [];
  private readonly steering: Steering;
  private readonly memory: Memory;
  private readonly cmd = emptyCommand();
  private readonly aim = newAim();
  private readonly trigger = newTrigger();
  private readonly dealt = new Map<number, number>();
  private plan: Plan | null = null;
  private cast: Cast | null = null;
  private lastCastAt = -100;
  private nextThink = 0;
  private decidedAt = -100;
  /** Buttons held last tick, to derive press and release edges. */
  private held = 0;
  private travelYaw: number | null = null;
  private faceYaw: number | null = null;
  private lastAimAt = -100;
  private lastPingAt = -100;
  private lastSwapAt = -100;
  private lastShieldCallAt = -100;
  private sawHurtAt = -100;
  /** Peeking from half cover: ducked until then, and after that up at least until then. */
  private duckUntil = -100;
  private upUntil = -100;
  private halfCover = false;
  private checkedCoverAt = -100;
  /** When any enemy was last in view. */
  private visibleAt = -100;
  /** Id of the enemy under the crosshair this tick, or -1. */
  private engaged = -1;
  /** Where hostiles were believed to be at the last decision. */
  private hot: Vec3[] = [];
  /** Using a consumable this tick (or about to): hands off the gun until it is in. */
  private patching = false;
  /** Trios: the supplies this bot knows of. */
  private readonly stash = new Stash();
  /** When the current errand came within reach, and when it was last acted on. */
  private reachedAt = -1;
  private usedAt = -100;
  private lastGiftAt = -100;
  private usedOn = -1;
  private reported = '';
  /** Rescue jobs already announced to a downed player. */
  private readonly promised = new Set<string>();
  why = 'just arrived';
  /** The goal before the current one, and when the current one began (for the developer overlay). */
  previousGoal: string | null = null;
  changedAt = 0;

  constructor(
    readonly id: number, private readonly profile: Profile, private readonly rng: Rng,
    private readonly nav: NavGraph, stats: NavStats, private readonly drops: DropPlanner,
  ) {
    this.senses = new Perception(profile, rng);
    this.steering = new Steering(nav, stats, rng);
    this.memory = {
      spot: null, spotGoal: '', spotAt: -100, spotThreat: vec(), side: rng.chance(0.5) ? 1 : -1, screenedAt: -100,
      clearFor: -1, clearSince: 0, brokeOffAt: -100, closeAt: -100, rotating: 0, urgent: 0, arrived: 0, pullUntil: 0, breaking: null, follow: null, passed: null,
    };
  }

  get goal(): string {
    return this.plan?.goal ?? 'idle';
  }

  /** Take a new plan (or none), noting when the goal changes. */
  private adopt(sim: Sim, next: Plan | null): void {
    const goal = next?.goal ?? 'idle';
    if (goal !== this.goal) {
      // Before the first decision there is no goal to have come from.
      this.previousGoal = this.plan || this.previousGoal !== null ? this.goal : null;
      this.changedAt = sim.time;
    }
    this.plan = next;
  }

  destination(): Vec3 | null {
    return this.steering.destination();
  }

  /** A teammate pointed at an item. */
  pointedAt(sim: Sim, item: number): void {
    this.stash.tell(sim, item);
  }

  path(): Vec3[] {
    return this.steering.path();
  }

  /** Hearing and pain, from the previous step's events. */
  listen(sim: Sim, me: Actor): void {
    for (const e of sim.events) {
      if ((e.t === 'hit' || e.t === 'guardHit') && e.victim === me.id) {
        if (e.attacker !== null) this.senses.hurt(sim, me, e.attacker);
      } else if (e.t === 'shieldBreak' && e.attacker === me.id) this.senses.cracked(sim, e.victim);
      else this.senses.hear(sim, me, e);
    }
  }

  tick(sim: Sim, me: Actor, squad: Squad, crowd: (allies: readonly Actor[]) => Vec3[], spend: () => boolean): Command {
    const { cmd, allies } = this;
    cmd.moveX = cmd.moveY = cmd.dYaw = cmd.dPitch = 0;
    cmd.held = cmd.pressed = cmd.released = 0;
    cmd.actions.length = 0;
    if (me.life === 'out' || me.dive) {
      this.cast = null;
      this.adopt(sim, null);
      this.engaged = -1;
      // The leader of a squad without a player picks the landing; the dive itself needs no input.
      this.drops.ride(sim, me, allies, cmd, this.rng);
      this.held = 0;
      return cmd;
    }

    const senses = this.senses;
    if ((sim.tick + me.id * 3) % 4 === 0) {
      senses.look(sim, me);
      this.notice(sim, me, squad, cmd);
    }
    if ((sim.tick + me.id) % 30 === 0) senses.forget(sim);
    if ((sim.tick + me.id * 7) % 30 === 0 && (sim.items.length || sim.crates.length)) this.stash.scan(sim, me);

    const hurtNow = senses.hurtAt > this.sawHurtAt + 1;
    if (hurtNow) this.sawHurtAt = senses.hurtAt;
    const stateChanged = (me.life === 'downed') !== (this.plan?.goal === 'downed');
    if (!this.plan || sim.time >= this.nextThink || stateChanged || (hurtNow && sim.time - this.decidedAt > 0.1)) {
      this.decide(sim, me, squad, allies, crowd, spend);
    }

    this.act(sim, me, squad, allies, cmd);
    this.talk(sim, me, squad, allies, cmd);
    if ((sim.tick + me.id * 5) % 20 === 0) this.share(sim, me, allies, cmd);

    cmd.pressed |= cmd.held & ~this.held;
    cmd.released |= this.held & ~cmd.held;
    this.held = cmd.held;
    return cmd;
  }

  /** Share new sightings with the squad and call them out. */
  private notice(sim: Sim, me: Actor, squad: Squad, cmd: Command): void {
    let first: Contact | null = null;
    for (const c of this.senses.contacts.values()) {
      if (!c.visible || sim.time < c.readyAt) continue;
      if (sim.time - this.visibleAt > 8) first = c;
      squad.share(sim, me.id, c, this.rng.range(this.profile.comms[0], this.profile.comms[1]));
    }
    for (const c of this.senses.contacts.values()) if (c.visible && sim.time >= c.readyAt) this.visibleAt = sim.time;
    if (first && me.life === 'alive') squad.callout(sim, cmd, `Contact, ${place(sim, first.pos)}`);
  }

  private decide(
    sim: Sim, me: Actor, squad: Squad, allies: Actor[], crowd: (allies: readonly Actor[]) => Vec3[], spend: () => boolean,
  ): void {
    this.decidedAt = sim.time;
    this.nextThink = sim.time + this.profile.think * this.rng.range(0.85, 1.15);

    const rank = (c: Contact): number =>
      (c.visible ? 100 : 0) - (sim.time - c.updatedAt) * 4 - hdistance(me.pos, c.pos) * 0.3 + (sim.time - c.firedAt < 2 ? 8 : 0);
    const threats: Contact[] = [];
    // A brand-new face only counts once it has registered; someone already tracked stays in mind.
    for (const c of this.senses.contacts.values()) if (!c.downed && (!c.visible || c.known || sim.time >= c.readyAt)) threats.push(c);
    threats.sort((a, b) => rank(b) - rank(a) || a.id - b.id);
    squad.signAt = Math.max(squad.signAt, this.senses.noiseAt, ...threats.map((c) => c.updatedAt));
    if (sim.rules.mirrored && squad.hasHuman) {
      let first = me;
      for (const a of allies) if (a.life === 'alive' && !a.human && a.id < first.id) first = a;
      squad.followOrLead(sim, allies.find((a) => a.human && a.life === 'alive') ?? null, first);
    }
    const eyes: Vec3[] = [];
    for (let i = 0; i < threats.length && eyes.length < 3; i++) {
      const c = threats[i]!;
      if (sim.time - c.updatedAt < 8) eyes.push(T.up(c.pos, T.STAND_EYE));
    }
    // Our own hands took it: no need to look to know it is gone.
    if (this.usedOn >= 0 && !sim.items.some((g) => g.id === this.usedOn)) {
      this.stash.items.delete(this.usedOn);
      this.usedOn = -1;
    }
    let crowded: Vec3[] | null = null;
    const ctx: Ctx = {
      sim, me, profile: this.profile, rng: this.rng, senses: this.senses, squad, memory: this.memory, allies,
      get crowd(): Vec3[] {
        return (crowded ??= crowd(allies));
      },
      threats, eyes, zone: T.safeCircle(sim, 6), spend,
      stash: this.stash, stalled: this.steering.stalled, reachable: (p) => this.nav.reachable(me.pos, p),
      chasing: this.plan?.chase ?? null,
      goal: this.plan?.goal ?? null,
      walk: (p) => {
        const path = this.nav.findPath(me.pos, p);
        return path ? pathLength(me.pos, path) : Infinity;
      },
    };

    let best = ALL_BEHAVIORS[ALL_BEHAVIORS.length - 1]!;
    let bestScore = 0;
    for (const b of ALL_BEHAVIORS) {
      let s = b.score(ctx);
      if (s <= 0) continue;
      if (b.goal === this.plan?.goal) s += 30;
      if (s > bestScore) {
        bestScore = s;
        best = b;
      }
    }
    const next = best.plan(ctx);
    this.adopt(sim, next);
    const passed = this.memory.passed;
    this.why = passed?.at === sim.time ? `${next.why}; ${passed.why}` : next.why;
    this.hot = eyes;
  }

  private act(sim: Sim, me: Actor, squad: Squad, allies: Actor[], cmd: Command): void {
    const plan = this.plan!;
    const channeling = me.interaction !== null;
    const alive = me.life === 'alive';

    let target: Contact | null = null;
    const committed = this.steering.committed(me);
    if (alive && plan.fire && !channeling && !this.cast && !committed) {
      this.dealt.clear();
      for (const d of me.damageLog) if (sim.time - d.time < 4) this.dealt.set(d.from, (this.dealt.get(d.from) ?? 0) + d.amount);
      target = chooseTarget(sim, me, this.senses.contacts, this.aim.target, this.dealt, plan.focus);
      // Confirm it is still in view this very tick: aim never follows anyone through cover.
      if (target && !this.senses.track(sim, me, target)) target = null;
      // Running out of the salt (or away from a frag) beats trading at range. While a wake is
      // carrying us, or while breaking off a lost fight, only someone right on top of us is worth
      // stopping for; running to catch a rival's wake, see atOnceWithin.
      const hurried = (plan.goal === 'follow' && me.move.boost) || plan.goal === 'disengage' ? 8
        : plan.goal === 'pursue' && target ? atOnceWithin(sim, plan.chase, target.id)
        : plan.goal === 'zone' || plan.goal === 'evade' ? 18 : plan.toCover ? 7 : Infinity;
      if (target && plan.sprint && hdistance(me.pos, target.pos) > hurried) target = null;
      // A squadmate is waiting at the end of a follow: the only far-off enemy it stops to shoot is
      // one in the way there.
      if (target && plan.goal === 'follow' && plan.dest && hdistance(me.pos, target.pos) > 8) {
        const way = hdir(me.pos, plan.dest);
        const aside = hdir(me.pos, target.pos);
        if (way.x * aside.x + way.z * aside.z < IN_THE_WAY) target = null;
      }
      // Trios: a long pot shot only starts a fight nobody asked for.
      if (target && sim.rules.id === 'trios' && hdistance(me.pos, target.pos) > 55 && !provoked(sim, me, allies)) target = null;
    }
    this.engaged = target?.id ?? -1;

    // Patching up is seen through unless someone is on top of us or is landing hits.
    const hit = sim.time - this.senses.hurtAt;
    const rushed = !!target && (hdistance(me.pos, target.pos) < 9 || hit < (me.heal ? 0.3 : 1));
    // A wake is gone in seconds: whatever was being patched up waits.
    this.patching = alive && !rushed && plan.chase === null && (me.heal ? true : plan.heal && !me.reload && bestConsumable(me) !== null);

    // Within reach of an errand (and nobody close in the sights): stand still and see to it.
    const use = alive && !this.cast && !committed ? plan.use : null;
    const working = use !== null && (channeling || ((!target || hdistance(me.pos, target.pos) > 20) && useReach(sim, me, use)));
    if (!working) this.reachedAt = -1;
    else if (this.reachedAt < 0) this.reachedAt = sim.time;
    const facing = working && use.kind !== 'item';
    if (facing) target = null;

    // Gadgets.
    if (this.cast) {
      if (!runCast(sim, me, this.cast, cmd, this.profile, (bits) => (cmd.held |= bits))) {
        // A cloud that never left the hand should not be counted on for long.
        if (this.cast.kind === 'cloud') this.memory.screenedAt = this.cast.stage === 'release' ? sim.time : sim.time - 6;
        this.cast = null;
        this.lastCastAt = sim.time;
      }
    } else if (plan.cast && !channeling && sim.time - this.lastCastAt > 1.5 && ready(sim, me, plan.cast.kind)) {
      this.cast = newCast(plan.cast.kind, plan.cast.points, sim.time, plan.cast.reason);
      if (plan.cast.kind === 'cloud') this.memory.screenedAt = sim.time;
      this.why = plan.cast.reason;
      plan.cast = null;
    }

    // Eyes.
    if (facing) {
      const goal = lookAngles(me, useLook(use));
      turnToward(me, goal.yaw, goal.pitch, this.profile, 1, cmd);
    } else if (!this.cast) {
      if (target) this.shoot(sim, me, target, cmd);
      else this.lookAround(sim, me, plan, cmd);
    }
    if (working) this.work(sim, me, use, cmd);

    // Feet.
    const yaw = me.yaw + cmd.dYaw;
    const reviving = plan.revive !== null && alive;
    if (!channeling && !reviving && !working) {
      this.steering.setDestination(plan.dest, plan.stop);
      const near = !!plan.dest && hdistance(me.pos, plan.dest) < 1.6;
      const sprint = (plan.sprint || committed) && alive && !target && !me.heal && !this.cast;
      const r = this.steering.travel(sim, me, cmd, yaw, sprint, plan.crouch && near);
      this.travelYaw = r.travelYaw;
      this.faceYaw = r.faceYaw;
      // Behind cover to patch up: down on arrival too, or half cover hides nobody.
      if (plan.crouch && (!plan.dest || (plan.toCover && r.arrived))) cmd.held |= Btn.Crouch;
      if (alive) {
        const atSpot = r.arrived || !r.moving;
        const ducked = plan.peek && atSpot && this.peek(sim, me, cmd);
        // Behind half cover the legs stay put: a side step would leave it.
        if (target && plan.strafe && atSpot && !me.heal && !ducked && !(plan.peek && this.halfCover)) {
          this.steering.strafe(sim, me, cmd, yaw, target.pos, this.profile.strafe, plan.dest);
        }
        if (!committed) this.steering.separate(sim, me, cmd, yaw, allies);
        this.steering.counter(me, cmd, yaw, this.senses.devices, !target);
        if (sprint && !committed) {
          const chasing = plan.goal === 'engage' || plan.goal === 'search';
          const lane = this.steering.ride(sim, me, cmd, yaw, this.senses, this.hot, chasing, plan.chase);
          // Look where the lane leads, or the head follows the route while the legs do not and the sprint drops.
          if (lane !== null) this.travelYaw = this.faceYaw = lane;
        }
        // Wakes are the squad's way of moving together, so bots make one whenever someone can use it.
        if (plan.launch && sprint && r.travelYaw !== null && this.rng.chance(0.08) && this.followed(me, allies, r.travelYaw)) {
          this.steering.maybeLaunch(sim, me, r.travelYaw);
        }
        if (target || !sprint) this.steering.cancelLaunch();
        else this.steering.launch(sim, me, cmd, yaw);
      }
    }

    if (reviving && plan.revive !== null) {
      const t = sim.actor(plan.revive);
      if (me.interaction?.kind === 'revive') cmd.held |= Btn.Interact;
      else if (t && t.life === 'downed' && inReviveReach(sim, me, t) && !(this.held & Btn.Interact)) cmd.held |= Btn.Interact;
    }
    if (plan.guard) cmd.held |= Btn.Ads;

    if (alive && !channeling && !reviving && !working && !this.cast && !me.throwState && !me.ability.preview) {
      this.hands(sim, me, target, plan, cmd);
    } else if (me.ability.preview && !this.cast) cmd.actions.push({ type: 'cancel' });
    void squad;
  }

  /**
   * Behind something that hides a crouched body from the nearest known enemy: stand to shoot, duck
   * between bursts, to reload and when hit. Returns true while ducked.
   */
  private peek(sim: Sim, me: Actor, cmd: Command): boolean {
    const now = sim.time;
    if (now - this.checkedCoverAt > 0.4) {
      this.checkedCoverAt = now;
      const eye = this.hot[0];
      this.halfCover = !!eye && !T.canShoot(sim, eye, T.up(me.pos, 0.95)) && !T.canShoot(sim, eye, T.up(me.pos, 0.5))
        && T.canShoot(sim, eye, T.up(me.pos, 1.55));
    }
    if (!this.halfCover) return false;
    if (now >= this.duckUntil && now >= this.upUntil) {
      this.duckUntil = now + this.rng.range(0.6, 1.3);
      this.upUntil = this.duckUntil + this.rng.range(1.1, 2.2);
    } else if (now >= this.duckUntil && (now - this.senses.hurtAt < 0.25 || me.reload)) {
      this.duckUntil = now + this.rng.range(0.7, 1.4);
      this.upUntil = this.duckUntil + this.rng.range(0.8, 1.6);
    }
    if (now >= this.duckUntil) return false;
    cmd.held |= Btn.Crouch;
    return true;
  }

  /** Take, open or call, a beat after arriving (the sim decides whether it works). */
  private work(sim: Sim, me: Actor, use: Use, cmd: Command): void {
    if (use.kind === 'station' && me.interaction?.kind === 'station') return useHands(sim, me, use, cmd);
    if (me.heal || me.interaction || sim.time - this.reachedAt < 0.2 || sim.time - this.usedAt < 0.5) return;
    if (use.kind !== 'item') {
      const goal = lookAngles(me, useLook(use));
      if (aimOff(me, cmd, goal.yaw, goal.pitch) > 0.3) return;
    }
    // Tried just before and it is still there: something is wrong with it.
    if (use.kind === 'item' && this.usedOn === use.id && sim.time - this.usedAt < 1.5) return this.stash.avoid(`i${use.id}`, sim.time + 20);
    this.usedAt = sim.time;
    this.usedOn = use.kind === 'item' ? use.id : -1;
    // Look again as soon as it has happened.
    this.nextThink = Math.min(this.nextThink, sim.time + 0.05);
    useHands(sim, me, use, cmd);
  }

  /** Hand a squadmate standing by something they are short of. */
  private share(sim: Sim, me: Actor, allies: readonly Actor[], cmd: Command): void {
    if (me.life !== 'alive' || me.interaction || sim.time - this.lastGiftAt < 4 || (!sim.items.length && !sim.crates.length)) return;
    if (this.visibleAt > sim.time - 4) return;
    for (const a of allies) {
      if (a.life !== 'alive' || a.dive || hdistance(me.pos, a.pos) > 2.8) continue;
      const gun = spareGun(me, a);
      const slot = gun === null ? gift(me, a) : null;
      if (gun === null && slot === null) continue;
      this.lastGiftAt = sim.time;
      cmd.actions.push(gun !== null
        ? { type: 'inventory', inv: { op: 'dropWeapon', slot: gun } }
        : { type: 'inventory', inv: { op: 'transfer', slot: slot!, to: a.id } });
      return;
    }
  }

  /** A squadmate behind us who could use a wake. */
  private followed(me: Actor, allies: Actor[], travelYaw: number): boolean {
    return allies.some((a) => {
      if (a.life !== 'alive' || hdistance(a.pos, me.pos) > 18) return false;
      return Math.cos(yawFromDir(hdir(a.pos, me.pos)) - travelYaw) > 0.6;
    });
  }

  private shoot(sim: Sim, me: Actor, c: Contact, cmd: Command): void {
    const o = sim.actor(c.id)!;
    const { aim, profile, rng } = this;
    if (aim.target !== c.id || sim.time - this.lastAimAt > 1.5) {
      aim.target = c.id;
      aim.since = sim.time;
      aim.head = rng.chance(profile.headshots);
      aim.nextAt = 0;
    }
    this.lastAimAt = sim.time;
    const point = aimPoint(me, o, c, aim.head, profile.lead);
    const goal = lookAngles(me, point);
    wander(aim, profile, rng, sim.time, me, c, sim.time - this.senses.hurtAt < 0.6);
    const yaw = goal.yaw + aim.errYaw;
    const pitch = goal.pitch + aim.errPitch;
    turnToward(me, yaw, pitch, profile, profile.recoilControl, cmd);
    this.fire(sim, me, point, yaw, pitch, cmd, hdistance(me.pos, c.pos));
    const d = distance(eyePos(me), point);
    const w = me.weapons[me.active];
    if (w && !me.holstered && d > 9 && WEAPONS[w.id].pellets === 1 && w.ammo > 0 && !me.reload) cmd.held |= Btn.Ads;
    if (d < 2.2 && sim.time >= me.meleeReadyAt && !me.melee) cmd.held |= Btn.Melee;
  }

  private fire(sim: Sim, me: Actor, point: Vec3, yaw: number, pitch: number, cmd: Command, flat: number): void {
    const w = me.weapons[me.active];
    if (!w || me.holstered) return;
    const def = WEAPONS[w.id];
    const d = distance(eyePos(me), point);
    const tolerance = def.pellets > 1 ? 0.05 + 0.3 / Math.max(1, d) : Math.max(0.014, 0.4 / Math.max(1, d));
    // A shot would throw the consumable away, so hold fire until it is in.
    const want = !this.patching && d < EFFECTIVE_RANGE[w.id] && flat < EFFECTIVE_RANGE[w.id] && aimOff(me, cmd, yaw, pitch) < tolerance
      && T.canShoot(sim, eyePos(me), point) && muzzleClear(sim, me, point);
    if (pullTrigger(sim, me, this.trigger, this.profile, this.rng, d, want, (this.held & Btn.Fire) !== 0)) cmd.held |= Btn.Fire;
  }

  /** Nothing to shoot: watch where trouble or travel is, and clear enemy devices. */
  private lookAround(sim: Sim, me: Actor, plan: Plan, cmd: Command): void {
    const senses = this.senses;
    const hurt = sim.time - senses.hurtAt < 1.5 ? senses.hurtFrom : null;
    const device = plan.fire && me.life === 'alive' && !hurt && sim.time - this.visibleAt > 1.5 ? this.deviceTarget(sim, me) : null;
    if (device && this.faceYaw === null) {
      const point = T.up(device.pos, device.kind === 'spindle' ? 0.2 : 0.05);
      const goal = lookAngles(me, point);
      turnToward(me, goal.yaw, goal.pitch, this.profile, this.profile.recoilControl, cmd);
      this.fire(sim, me, point, goal.yaw, goal.pitch, cmd, hdistance(me.pos, device.pos));
      return;
    }
    let yaw: number | null = null;
    let pitch = 0;
    let at: Vec3 | null = null;
    // Downed: keep the guard toward the threat and crawl whichever way the legs go.
    if (me.life === 'downed' && plan.look) at = plan.look;
    else if (this.faceYaw !== null) yaw = this.faceYaw;
    // Running to catch a wake or out of a lost fight, keep facing the way the legs go or the sprint
    // (and the ride) drops.
    else if (plan.sprint && this.travelYaw !== null && (!hurt || plan.chase !== null || plan.goal === 'disengage' || plan.toCover)) yaw = this.travelYaw;
    else if (hurt) at = T.up(hurt, 1.2);
    else if (plan.look) at = plan.look;
    else if (this.travelYaw !== null) yaw = this.travelYaw + Math.sin(sim.time * 1.7 + me.id) * 0.25;
    else if (senses.noise && sim.time - senses.noiseAt < 4) at = T.up(senses.noise, 1.3);
    if (at) ({ yaw, pitch } = lookAngles(me, at));
    // With nothing else to go on, sweep the surroundings.
    yaw ??= me.yaw + Math.sin(sim.time * 0.8 + me.id * 2) * 1.6 * DT;
    turnToward(me, yaw, pitch, this.profile, 1, cmd);
  }

  private deviceTarget(sim: Sim, me: Actor): Device | null {
    if (!this.senses.devices.size) return null;
    const eye = eyePos(me);
    for (const d of sim.devices) {
      if ((d.kind !== 'spindle' && d.kind !== 'sensor') || !this.senses.devices.has(d.id)) continue;
      if (distance(eye, d.pos) < 35 && T.canShoot(sim, eye, T.up(d.pos, d.kind === 'spindle' ? 0.2 : 0.05))) return d;
    }
    return null;
  }

  /** Weapon choice, reloading, holstering and healing. */
  private hands(sim: Sim, me: Actor, target: Contact | null, plan: Plan, cmd: Command): void {
    const d = target ? hdistance(me.pos, target.pos) : Infinity;
    if (me.heal) {
      if (!this.patching) cmd.actions.push({ type: 'cancel' });
      return;
    }
    if (this.patching) {
      const kind = bestConsumable(me);
      if (kind) cmd.actions.push({ type: 'heal', kind });
      return;
    }
    const swapAllowed = sim.time - this.lastSwapAt > 1.2;
    const select = (slot: number): void => {
      cmd.held |= slot === 0 ? Btn.Slot1 : Btn.Slot2;
      this.lastSwapAt = sim.time;
    };
    const primary = primarySlot(me);
    if (target) {
      const slot = bestSlot(me, d);
      // Drawing is never held back; trading one drawn gun for the other is.
      if (me.holstered || (slot !== me.active && swapAllowed)) select(slot);
    } else if (me.holstered) {
      if (!plan.holster && swapAllowed) select(primary);
    } else if (plan.holster && sim.time - this.visibleAt > 10) {
      if (swapAllowed) {
        cmd.held |= Btn.Holster;
        this.lastSwapAt = sim.time;
      }
    } else if (me.active !== primary && me.weapons[primary] && sim.time - this.visibleAt > 3 && sim.time - this.lastSwapAt > 3) select(primary);

    const w = me.weapons[me.active];
    if (w && !me.holstered && !me.reload && me.ammo[WEAPONS[w.id].ammo] > 0) {
      const low = !target && w.ammo < magazineSize(w) * 0.5 && sim.time - this.visibleAt > 1.5;
      if (w.ammo === 0 || low) cmd.held |= Btn.Reload;
    }
  }

  /** Pings and short lines: help requests, answers to the player's calls, warnings. */
  private talk(sim: Sim, me: Actor, squad: Squad, allies: Actor[], cmd: Command): void {
    const now = sim.time;
    if (me.life === 'downed' && me.revivedBy === null && now - this.lastPingAt > 7 && allies.some((a) => a.life === 'alive')) {
      this.lastPingAt = now;
      cmd.actions.push({ type: 'ping', kind: 'revive' });
    }
    for (let i = squad.acks.length - 1; i >= 0; i--) {
      const ack = squad.acks[i]!;
      if (ack.bot !== me.id || now < ack.at) continue;
      squad.acks.splice(i, 1);
      const answer = this.answer(sim, me, squad, ack.order);
      if (!answer.accept) ack.order.rejected.add(me.id);
      cmd.actions.push({ type: 'say', ping: ack.order.ping, text: answer.text });
    }
    if (!squad.hasHuman || me.life !== 'alive') return;
    if (squad.reclaimed !== null && squad.rescue?.rescuer === me.id && squad.rescue.target === squad.reclaimed) {
      // The call was to cover: say so when that changes.
      cmd.actions.push({ type: 'say', ping: null, text: `I'll get ${sim.actor(squad.reclaimed)!.name}` });
      squad.reclaimed = null;
    }
    this.reportRescue(sim, me, squad, cmd);
    // Mark what is under the crosshair so the player sees the contact too.
    const o = this.engaged >= 0 ? sim.actor(this.engaged) : undefined;
    if (o && now - squad.lastPingAt > 7 && !sim.pings.some((p) => p.squad === me.squad && p.target === o.id)) {
      // The contextual ping marks what is within a few degrees of the view: only press when it will.
      const view = forwardFromAngles(me.yaw + me.recoilYaw, me.pitch + me.recoilPitch);
      if (dot(view, normalize(sub(chestPos(o), eyePos(me)))) > 0.998) {
        squad.lastPingAt = now;
        cmd.actions.push({ type: 'ping', kind: 'auto' });
      }
    }
    this.warnOfSalt(sim, me, squad, allies, cmd);
    if (squad.ahead && squad.movingUp && now - squad.lastCalloutAt >= 3.5) {
      squad.movingUp = false;
      squad.callout(sim, cmd, 'Moving up');
    }
    if (me.shield === 0 && me.items.cell + me.items.pack === 0 && now - this.lastShieldCallAt > 25) {
      this.lastShieldCallAt = now;
      squad.callout(sim, cmd, 'Need shields');
    }
    this.reportReturn(sim, me, squad, cmd);
  }

  /** Trios: tell a player still outside the coming circle that the squad can wait for them no longer. */
  private warnOfSalt(sim: Sim, me: Actor, squad: Squad, allies: Actor[], cmd: Command): void {
    const z = sim.zone;
    if (sim.rules.id !== 'trios' || !z || this.plan?.goal !== 'zone' || this.memory.urgent !== z.phase || squad.saltWarned === z.phase) return;
    if (sim.time - squad.lastCalloutAt < 3.5) return;
    if (!allies.some((a) => a.human && a.life === 'alive' && outOfTime({ sim, memory: this.memory }, a.pos))) return;
    squad.saltWarned = z.phase;
    squad.callout(sim, cmd, "Salt's coming, we have to move");
  }

  /** Tell a downed player who is coming for them and who is watching over it. */
  private reportRescue(sim: Sim, me: Actor, squad: Squad, cmd: Command): void {
    const r = squad.rescue;
    const t = r ? sim.actor(r.target) : undefined;
    if (!r || !t?.human || t.life !== 'downed' || !t.down) return;
    const job = r.rescuer === me.id ? 'rescuer' : r.cover === me.id ? 'cover' : null;
    // A beat to take it in, and the one coming speaks first. A revive under way needs no promise.
    if (!job || sim.time - t.down.downedAt < (job === 'rescuer' ? 0.5 : 1.3) || (job === 'rescuer' && t.revivedBy !== null)) return;
    const key = `${t.id}:${t.down.downedAt}:${job}`;
    if (this.promised.has(key)) return;
    this.promised.add(key);
    cmd.actions.push({ type: 'say', ping: null, text: job === 'rescuer' ? 'Coming to you' : 'Covering the pickup' });
  }

  /** Trios: tell the player when their flight log, or a squadmate's, is safe or being called in. */
  private reportReturn(sim: Sim, me: Actor, squad: Squad, cmd: Command): void {
    const channeling = me.interaction?.kind === 'station';
    const log = sim.logs.find((l) => l.holder === me.id);
    if (!log) return;
    const who = sim.actor(log.actor);
    const whose = who?.human ? 'your' : `${who?.name}'s`;
    // Each is said once; the squad's rate limit holds a second one back until there is room.
    const line = channeling ? `Calling ${who?.human ? 'you' : who?.name} back, cover me` : `Got ${whose} flight log`;
    if (line === this.reported || sim.time - squad.lastCalloutAt < 3.5) return;
    this.reported = line;
    squad.callout(sim, cmd, line);
  }

  private answer(sim: Sim, me: Actor, squad: Squad, o: Order): { text: string; accept: boolean } {
    const yes = (text: string) => ({ text, accept: true });
    const no = (text: string) => ({ text, accept: false });
    const rescue = squad.rescue;
    if (me.life === 'downed') return no('I am down');
    const busy = rescue?.rescuer === me.id;
    // Called away from a casualty the caller will now pick up: say who gets whom.
    const theirs = squad.handOff?.ping === o.ping && rescue?.cover === me.id ? sim.actor(squad.handOff.target)?.name : undefined;
    const where = place(sim, o.pos);
    const salt = T.outside(T.safeCircle(sim, 5), o.pos, 0);
    let close = 0;
    for (const c of this.senses.contacts.values()) if (!c.downed && sim.time - c.updatedAt < 5 && hdistance(c.pos, o.pos) < 14) close++;
    // A call is carried out once patched up, and a bot that has to do that first says so.
    const first = hurtFirst(sim, me);
    const after = (text: string): string => (first ? `Patching up, then ${text[0]!.toLowerCase()}${text.slice(1)}` : text);
    switch (o.kind) {
      case 'push':
        if (salt) return no(`Salt's over ${where}`);
        if (busy) return no('Reviving first');
        if (me.health + me.shield < 70 || first) return no('Hurt, need a second');
        if (close >= 2) return no('Too exposed, two on it');
        return yes('Pushing up');
      case 'hold':
      case 'defend':
        if (salt) return no(`Salt's taking ${where}`);
        if (busy) return no('Reviving first');
        return yes(after(`${o.kind === 'hold' ? 'Holding' : 'Covering'} ${where}${theirs ? `, you get ${theirs}` : ''}`));
      case 'route':
      case 'door':
        if (salt) return no(`Salt's over ${where}`);
        if (busy) return no('Reviving first');
        if (theirs) return yes(after(`Covering ${where}, you get ${theirs}`));
        return yes(after(o.kind === 'door' ? 'On the door' : `Moving to ${where}`));
      case 'regroup': {
        if (busy) return no('Reviving first');
        // Trios: going back would strand us. Breakwater: they stand where the salt is, or soon will be.
        const cutOff = outOfTime({ sim, memory: this.memory }, o.pos) || (sim.rules.id !== 'trios' && salt);
        return cutOff ? no("Can't, salt's coming") : yes(after('On my way'));
      }
      case 'danger':
        return yes(`Watching ${where}`);
      case 'enemy': {
        const seen = o.target !== null && this.senses.contacts.get(o.target)?.visible;
        return yes(seen ? 'Got eyes on' : `Copy, ${where}`);
      }
      case 'revive':
        if (busy) return yes('Reviving, hang on');
        if (rescue?.cover === me.id) return yes(`Covering ${where}`);
        return yes(hdistance(me.pos, o.pos) > 40 ? 'Too far, hold out' : 'Coming');
      case 'ammo': {
        const asker = sim.actor(o.author);
        if (asker && (sim.items.length || sim.crates.length) && gift(me, asker) !== null) return yes('On my way');
        return yes(me.ammo.light + me.ammo.heavy + me.ammo.shells < 40 ? 'Low myself' : me.shield < 25 ? 'Need shields' : 'Stay close');
      }
      default:
        return yes('Copy');
    }
  }

  /** Fill in what the developer overlay shows about this bot. */
  describe(sim: Sim, squad: Squad | undefined): { role: string; target: Vec3 | null; sees: number[] } {
    const sees: number[] = [];
    for (const c of this.senses.contacts.values()) if (c.visible) sees.push(c.id);
    const aimed = this.senses.contacts.get(this.aim.target);
    const look = aimed && sim.time - this.lastAimAt < 0.5 ? aimed.pos : this.plan?.look ?? null;
    const me = sim.actor(this.id);
    let role: string = squad?.roles.get(this.id) ?? 'mover';
    if (squad?.rescue?.rescuer === this.id) role = 'rescuer';
    else if (squad?.rescue?.cover === this.id) role = 'rescue cover';
    else if (me?.life === 'downed') role = 'downed';
    return { role, target: look ? clone(look) : null, sees };
  }
}
