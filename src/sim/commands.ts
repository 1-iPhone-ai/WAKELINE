/**
 * The single command format. Keyboard, gamepad and bots all produce this; the simulation
 * consumes one command per actor per tick.
 */
import type { ConsumableKind } from '../config/tuning';

export const Btn = {
  Jump: 1 << 0,
  Crouch: 1 << 1,
  Sprint: 1 << 2,
  Fire: 1 << 3,
  Ads: 1 << 4,
  /** Interact only (keyboard E). */
  Interact: 1 << 5,
  /** Gamepad-style: interact when a target exists, otherwise reload. */
  Use: 1 << 6,
  Reload: 1 << 7,
  Melee: 1 << 8,
  Tactical: 1 << 9,
  Ultimate: 1 << 10,
  Holster: 1 << 11,
  /** Cycle to the other weapon. */
  Swap: 1 << 12,
  Slot1: 1 << 13,
  Slot2: 1 << 14,
  /** Quick-use the most helpful consumable. */
  Heal: 1 << 15,
  /** Throw the selected throwable. */
  Throw: 1 << 16,
  Inspect: 1 << 17,
} as const;

export type PingKind = 'auto' | 'danger' | 'regroup' | 'hold' | 'push' | 'ammo' | 'defend' | 'revive';

export type InventoryOp =
  | { op: 'pickup'; itemId: number }
  | { op: 'drop'; slot: number }
  | { op: 'dropWeapon'; slot: number }
  | { op: 'transfer'; slot: number; to: number }
  | { op: 'equip'; index: number };

export type CommandAction =
  | { type: 'ping'; kind: PingKind }
  /** A squad callout, optionally answering a ping ("Covering winch", "Need shields"). */
  | { type: 'say'; text: string; ping: number | null }
  | { type: 'heal'; kind: ConsumableKind }
  | { type: 'throwable'; kind: 'frag' | 'cloud' }
  | { type: 'cancel' }
  | { type: 'cycleTarget' }
  | { type: 'inventory'; inv: InventoryOp }
  /** Leave the launch rail during a Trios drop. */
  | { type: 'jumpOff' }
  /** Stop following (or follow again) during a Trios drop. */
  | { type: 'splitSquad' }
  | { type: 'markLanding'; x: number; z: number };

export interface Command {
  /** Strafe, right positive, -1..1. */
  moveX: number;
  /** Forward positive, -1..1. */
  moveY: number;
  /** View rotation this tick, radians. */
  dYaw: number;
  dPitch: number;
  /** Buttons currently held. */
  held: number;
  /** Buttons that went down since the previous command (never lost between ticks). */
  pressed: number;
  released: number;
  actions: CommandAction[];
}

export const emptyCommand = (): Command => ({
  moveX: 0, moveY: 0, dYaw: 0, dPitch: 0, held: 0, pressed: 0, released: 0, actions: [],
});

export const held = (c: Command, b: number): boolean => (c.held & b) !== 0;
export const pressed = (c: Command, b: number): boolean => (c.pressed & b) !== 0;
