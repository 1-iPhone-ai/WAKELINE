import type { ViewState } from '../../app/contracts';
import type { Settings } from '../../config/settings';
import { squadStyle } from '../../config/teams';
import type { GameEvent } from '../../sim/events';
import type { ModeHud } from '../../sim/mode';
import type { Sim } from '../../sim/sim';
import type { Actor } from '../../sim/types';
import type { Glyphs } from '../glyphs';
import type { Objective } from '../match-info';

/** Everything a HUD component needs for one frame. Reused between frames. */
export interface HudFrame {
  sim: Sim;
  view: ViewState;
  /** The actor whose eyes are on screen. */
  me: Actor;
  /** True when that actor is the local player (not spectating). */
  self: boolean;
  events: readonly GameEvent[];
  dt: number;
  /** HUD clock in seconds; stops while the game is paused. */
  time: number;
  settings: Settings;
  glyphs: Glyphs;
  hud: ModeHud | null;
  /** Trios places worth pointing at (logs, stations, landing mark). */
  objectives: readonly Objective[];
  /** Viewport in CSS pixels. */
  width: number;
  height: number;
}

export const actorName = (sim: Sim, id: number | null | undefined): string =>
  id === null || id === undefined ? 'Someone' : sim.actor(id)?.name ?? 'Someone';

/** "You" for the local player, otherwise the actor's name. */
export const whoName = (f: HudFrame, id: number): string => (id === f.me.id && f.self ? 'You' : actorName(f.sim, id));

export const colorOf = (f: HudFrame, squad: number): string => squadStyle(squad, f.me.squad).color;

/** Yaw that faces from `from` toward (x, z); matches the view convention. */
export const yawTo = (fromX: number, fromZ: number, x: number, z: number): number => Math.atan2(-(x - fromX), -(z - fromZ));

/** Clockwise screen angle in degrees of a world point relative to the view (0 = straight ahead). */
export function screenBearing(f: HudFrame, x: number, z: number): number {
  let a = yawTo(f.me.pos.x, f.me.pos.z, x, z) - f.view.yaw;
  a = Math.atan2(Math.sin(a), Math.cos(a));
  return (-a * 180) / Math.PI;
}
