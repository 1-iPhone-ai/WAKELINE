/** Interface between navigation and bot decisions. */
import type { Vec3 } from '../../core/math';
import type { Command } from '../../sim/commands';
import type { Sim } from '../../sim/sim';
import type { Actor } from '../../sim/types';

/** How to travel from the previous waypoint to this one. */
export type NavAction = 'walk' | 'slide' | 'jump' | 'mantle' | 'drop' | 'cable' | 'door';

export interface Waypoint {
  pos: Vec3;
  action: NavAction;
  /** Cable or door id for those actions. */
  ref?: number;
  /** Cable: let go when the ride reaches this parameter (0 or 1 means ride to the end). */
  exit?: number;
  /** Jump: distance from the previous waypoint to the takeoff edge. */
  takeoff?: number;
  /** Mantle or vault: yaw to face when pressing jump. */
  yaw?: number;
  /** Drop: there is something overhead on the way out, so crouch. */
  crouch?: boolean;
}

export interface PathOptions {
  /** Only walking, crouching and open doorways (downed actors). */
  walkOnly?: boolean;
  /** Give up after expanding this many nodes. */
  maxNodes?: number;
}

export interface NavGraph {
  /**
   * Waypoints from `from` to `to`, or null when there is no route. `avoid(p)` is the extra
   * cost per meter walked near p (0 = safe, 1 doubles the cost, Infinity blocks). The point
   * passed to it is reused between calls: copy it if you keep it.
   */
  findPath(from: Vec3, to: Vec3, avoid?: (p: Vec3) => number, opts?: PathOptions): Waypoint[] | null;
  /** The closest walkable point, or null. */
  nearest(p: Vec3): Vec3 | null;
  /** Whether a route exists at all (no search, cheap). */
  reachable(from: Vec3, to: Vec3): boolean;
}

export interface FollowOptions {
  /** Yaw the body will face this tick (movement is expressed relative to it). */
  viewYaw: number;
  sprint: boolean;
  crouch: boolean;
  /** Danger cost used when (re)planning, as in NavGraph.findPath. */
  avoid?: (p: Vec3) => number;
}

export interface FollowResult {
  moving: boolean;
  arrived: boolean;
  /** Yaw the body must face for the current action (sprint, jump, mantle...), or null. */
  faceYaw: number | null;
  /** Direction of travel as a yaw, or null when standing. */
  travelYaw: number | null;
  /** No progress for a while: the follower has already replanned or given up. */
  stalled: boolean;
}

export interface PathFollower {
  setDestination(p: Vec3 | null, stopDistance?: number): void;
  destination(): Vec3 | null;
  path(): Waypoint[];
  /** Write movement and movement buttons for this tick into `cmd` (never look). */
  step(sim: Sim, actor: Actor, cmd: Command, opts: FollowOptions): FollowResult;
}

export interface NavStats {
  stalls: number;
  /** Replans forced by trouble (stall, failed action, fall), not by a new destination. */
  replans: number;
  unexpectedFalls: number;
}
