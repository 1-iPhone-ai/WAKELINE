/**
 * The authoritative simulation. It has no renderer, DOM or wall-clock dependencies, so the
 * same code runs in the game, in tests and in headless seeded matches.
 */
import { DT } from '../config/game';
import { wrapAngle, clamp, copy } from '../core/math';
import { Rng } from '../core/rng';
import { CollisionWorld } from '../world/collision';
import type { MapDef } from '../world/map';
import { updateAbilities, updateDevices } from './abilities';
import { updateCombat, handleCombatAction } from './combat/weapons';
import { updateProjectiles } from './combat/projectiles';
import { updateThrowables } from './combat/throwables';
import type { Command } from './commands';
import { emptyCommand } from './commands';
import type { GameEvent } from './events';
import type { ModeRules } from './mode';
import { separateActors, updateMovement } from './movement';
import { updateDowned } from './squad/downed';
import { cycleTarget, updateInteraction } from './squad/interact';
import { handlePing, handleSay, updatePings } from './squad/ping';
import { resolveTick } from './squad/resolve';
import type { Actor, Cloud, Crate, DamageRequest, Device, DoorState, FlightLog, GroundItem, LaunchRail, PingMark, Projectile, Throwable, Wake, Zone } from './types';
import { updateWakes } from './wake';
import { updateZone } from './zone';

export interface SimOptions {
  /** Developer toggle: play the same seed without wakes. */
  wakes: boolean;
  /** Friendly fire is off; own explosives still hurt the thrower. */
  friendlyFire: boolean;
}

export interface SimMetrics {
  wakeCreated: number;
  wakeAlliedFollows: number;
  wakeEnemyFollows: number;
  wakeMissedJumps: number;
  revives: number;
  returns: number;
  zoneDeaths: number;
  firstPickupAt: number | null;
  firstFightAt: number | null;
  longestLull: number;
  lastContactAt: number;
  thirdParty: number;
  illegalReturns: number;
  /** Trios: squads still in when each salt-front phase was announced. */
  squadsByPhase: number[];
  /** Trios: squads that dropped into a district another squad had already chosen. */
  contestedDrops: number;
  /** Trios: seconds until the match was decided (keeps counting until then). */
  duration: number;
}

export class Sim {
  readonly map: MapDef;
  readonly world: CollisionWorld;
  readonly rules: ModeRules;
  readonly seed: number;
  readonly options: SimOptions;
  readonly rng: { combat: Rng; world: Rng; loot: Rng };

  tick = 0;
  time = 0;
  actors: Actor[] = [];
  projectiles: Projectile[] = [];
  throwables: Throwable[] = [];
  clouds: Cloud[] = [];
  wakes: Wake[] = [];
  devices: Device[] = [];
  pings: PingMark[] = [];
  items: GroundItem[] = [];
  crates: Crate[] = [];
  logs: FlightLog[] = [];
  doors: DoorState[] = [];
  zone: Zone | null = null;
  rail: LaunchRail | null = null;
  damageQueue: DamageRequest[] = [];
  /** Events of the last step. */
  events: GameEvent[] = [];
  /** Squads that have been eliminated, in the order they fell, and the tick each fell on. */
  outSquads = new Set<number>();
  squadOutAt = new Map<number, number>();
  metrics: SimMetrics = {
    wakeCreated: 0, wakeAlliedFollows: 0, wakeEnemyFollows: 0, wakeMissedJumps: 0, revives: 0, returns: 0,
    zoneDeaths: 0, firstPickupAt: null, firstFightAt: null, longestLull: 0, lastContactAt: 0, thirdParty: 0,
    illegalReturns: 0, squadsByPhase: [], contestedDrops: 0, duration: 0,
  };
  private nextId = 1;

  constructor(map: MapDef, rules: ModeRules, seed: number, options: Partial<SimOptions> = {}) {
    this.map = map;
    this.rules = rules;
    this.seed = seed >>> 0;
    this.options = { wakes: true, friendlyFire: false, ...options };
    this.rng = { combat: new Rng(this.seed ^ 0x1111), world: new Rng(this.seed ^ 0x2222), loot: new Rng(this.seed ^ 0x3333) };
    this.world = new CollisionWorld(map.brushes);
    this.doors = map.doors.map((d) => ({ id: d.id, open: false, broken: false, hp: 90 }));
    rules.init(this);
  }

  /** Unique ids for projectiles, devices, items... */
  id(): number {
    return this.nextId++;
  }

  emit(e: GameEvent): void {
    this.events.push(e);
  }

  actor(id: number): Actor | undefined {
    const a = this.actors[id];
    return a && a.id === id ? a : this.actors.find((x) => x.id === id);
  }

  squadMembers(squad: number): Actor[] {
    return this.actors.filter((a) => a.squad === squad);
  }

  damage(req: DamageRequest): void {
    this.damageQueue.push(req);
  }

  setDoor(id: number, open: boolean, broken = false): void {
    const d = this.doors[id];
    const def = this.map.doors[id];
    if (!d || !def || d.broken) return;
    d.open = open || broken;
    d.broken = broken;
    this.world.setEnabled(def.brush, !d.open);
    this.emit({ t: 'door', id, open: d.open, broken, pos: def.center });
  }

  step(cmds: ReadonlyMap<number, Command>): void {
    this.events = [];
    this.tick++;
    this.time = this.tick * DT;
    for (const a of this.actors) {
      copy(a.prevPos, a.pos);
      a.prevYaw = a.yaw;
      a.prevPitch = a.pitch;
    }
    this.rules.preStep?.(this, cmds);
    const list: [Actor, Command][] = this.actors.map((a) => [a, this.rules.scriptedCommand?.(this, a) ?? cmds.get(a.id) ?? emptyCommand()]);
    for (const [a, c] of list) {
      if (a.life === 'out') continue;
      applyLook(a, c);
      a.heldButtons = c.held;
      for (const action of c.actions) {
        if (this.rules.handleAction?.(this, a, action)) continue;
        if (action.type === 'ping') handlePing(this, a, action.kind);
        else if (action.type === 'say') handleSay(this, a, action.text, action.ping);
        else if (action.type === 'cycleTarget') cycleTarget(this, a);
        else handleCombatAction(this, a, action);
      }
    }
    for (const [a, c] of list) updateMovement(this, a, c);
    separateActors(this);
    updateWakes(this);
    for (const [a, c] of list) updateInteraction(this, a, c);
    for (const [a, c] of list) updateCombat(this, a, c);
    for (const [a, c] of list) updateAbilities(this, a, c);
    updateDowned(this, list);
    updateProjectiles(this);
    updateThrowables(this);
    updateDevices(this);
    updateZone(this);
    updatePings(this);
    resolveTick(this);
    this.rules.postStep?.(this);
  }
}

/** Apply look deltas, letting downward input absorb accumulated recoil first. */
function applyLook(a: Actor, c: Command): void {
  if (c.dPitch < 0 && a.recoilPitch > 0) {
    const used = Math.min(-c.dPitch, a.recoilPitch);
    a.recoilPitch -= used;
    a.pitch += used;
  }
  a.yaw = wrapAngle(a.yaw + c.dYaw);
  a.pitch = clamp(a.pitch + c.dPitch, -1.52, 1.52);
}
