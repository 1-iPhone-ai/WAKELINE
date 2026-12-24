/** Authoritative match state. Presentation reads it; only the simulation writes it. */
import type { Vec3 } from '../core/math';
import type { SpecialistId } from '../config/specialists';
import type { AmmoType, WeaponId } from '../config/weapons';
import type { ConsumableKind } from '../config/tuning';

export type LifeState = 'alive' | 'downed' | 'out';

export interface MantleState {
  kind: 'mantle' | 'vault';
  from: Vec3;
  mid: Vec3;
  to: Vec3;
  t: number;
  duration: number;
  exitVel: Vec3;
  /** Finishes crouched when there is no room to stand. */
  endCrouched: boolean;
}

export interface CableState {
  cableId: number;
  /** Parameter along the cable 0..1. */
  t: number;
  dir: 1 | -1;
  speed: number;
}

/** Scripted motion such as being towed. */
export interface ForcedMove {
  from: Vec3;
  to: Vec3;
  t: number;
  duration: number;
  source: number;
}

export interface BoostState {
  source: 'wake' | 'gust';
  sourceId: number;
  dir: Vec3;
  until: number;
  jumpUsed: boolean;
}

export interface MoveState {
  grounded: boolean;
  groundNormal: Vec3;
  crouched: boolean;
  sliding: boolean;
  slideTime: number;
  /** Continuous grounded sliding distance at wake speed. */
  slideDist: number;
  /** A slide impulse is available (regained by sprinting again). */
  slideReady: boolean;
  regainTime: number;
  /** Recent slide positions, used as the start of a wake. */
  trail: Vec3[];
  sprinting: boolean;
  sprintBlockedUntil: number;
  airTime: number;
  coyote: number;
  jumpBuffer: number;
  /** Feet height where the current airborne sequence began. */
  launchY: number;
  reboundUsed: boolean;
  climbUsed: boolean;
  climbTime: number;
  mantle: MantleState | null;
  mantleBlockedUntil: number;
  cable: CableState | null;
  cableBlockedUntil: number;
  forced: ForcedMove | null;
  recoverUntil: number;
  boost: BoostState | null;
  regroundTimer: number;
  needsReground: boolean;
  /** Set after a wake jump impulse; cleared on landing. */
  boostJumpFrom: Vec3 | null;
  lastSafePos: Vec3;
  safeTimer: number;
  strideDist: number;
  eyeHeight: number;
}

export interface Attachments {
  sight?: 'reflex' | 'scope';
  mag?: 'extended';
  handling?: 'grip';
}

export interface WeaponState {
  id: WeaponId;
  ammo: number;
  /** Earliest time the next shot may fire (fractional accumulation). */
  nextShotAt: number;
  bloom: number;
  att: Attachments;
}

export interface ReloadState {
  slot: number;
  start: number;
  end: number;
  empty: boolean;
}

export interface Stats {
  damage: number;
  damageTaken: number;
  downs: number;
  elims: number;
  assists: number;
  revives: number;
  returns: number;
  shots: number;
  hits: number;
  headshots: number;
  wakeFollows: number;
}

export interface DownState {
  bleed: number;
  guard: number;
  health: number;
  guardUp: boolean;
  downedBy: number | null;
  downedAt: number;
}

export type InteractKind = 'revive' | 'loot' | 'door' | 'cable' | 'log' | 'station' | 'crate';

export interface InteractCandidate {
  kind: InteractKind;
  targetId: number;
  /** Higher wins; revive always wins when valid. */
  priority: number;
  /** 0 means instant. */
  duration: number;
  label: string;
}

export interface Interaction extends InteractCandidate {
  progress: number;
  /** Buttons that keep the channel alive. */
  button: number;
}

export interface AbilityState {
  tacticalReadyAt: number;
  ultimateReadyAt: number;
  /** Aimed ability or throwable waiting for a fresh fire press. */
  preview: 'tactical' | 'ultimate' | 'throwable' | null;
  /** Gauge's thread: first anchor already placed. */
  anchor: Vec3 | null;
}

export interface DiveState {
  /** 'rail' while riding the launch rail, 'fall' while diving. */
  phase: 'rail' | 'fall';
  /** Follow the squad leader. */
  follow: boolean;
  target: Vec3 | null;
}

export interface Actor {
  id: number;
  squad: number;
  name: string;
  human: boolean;
  specialist: SpecialistId;
  life: LifeState;
  /** Feet position. */
  pos: Vec3;
  prevPos: Vec3;
  vel: Vec3;
  yaw: number;
  pitch: number;
  prevYaw: number;
  prevPitch: number;
  recoilYaw: number;
  recoilPitch: number;
  recoilHold: number;
  health: number;
  shield: number;
  maxShield: number;
  move: MoveState;
  weapons: (WeaponState | null)[];
  active: number;
  holstered: boolean;
  /** Draw/sprint-to-fire gate. */
  readyAt: number;
  ads: number;
  /** ADS must be released before it engages again (after cancelling a gadget). */
  adsLatch: boolean;
  /** Fire must be released before firing (after menus, respawns, gadget commits). */
  fireLatch: boolean;
  /** Buffered semi-auto press expiry time. */
  triggerBuffer: number;
  reload: ReloadState | null;
  melee: { startedAt: number; done: boolean } | null;
  meleeReadyAt: number;
  heal: { kind: ConsumableKind; start: number; end: number } | null;
  items: Record<ConsumableKind, number>;
  ammo: Record<AmmoType, number>;
  frags: number;
  clouds: number;
  throwable: 'frag' | 'cloud';
  throwState: { kind: 'frag' | 'cloud'; start: number } | null;
  ability: AbilityState;
  down: DownState | null;
  interaction: Interaction | null;
  /** Buttons to release before a new interaction can start. */
  interactLatch: number;
  /** Buttons held on the previous tick (guard raising, latches). */
  heldButtons: number;
  /** Times of recent pings, for rate limiting. */
  pingTimes: number[];
  /** Index into the current candidate list (ping wheel cycling). */
  interactCycle: number;
  revivedBy: number | null;
  damageLog: { from: number; time: number; amount: number }[];
  lastHurtAt: number;
  lastHurtFrom: Vec3 | null;
  lastShotAt: number;
  wakeReadyAt: number;
  outAt: number | null;
  /** Already brought back once this match. */
  returned: boolean;
  dive: DiveState | null;
  /** Trios backpack capacity (stack slots). */
  backpack: number;
  stats: Stats;
  /** Practice dummies are drawn differently but use the same hit volumes. */
  appearance?: 'target';
}

export interface Projectile {
  id: number;
  owner: number;
  squad: number;
  weapon: WeaponId;
  pos: Vec3;
  prev: Vec3;
  vel: Vec3;
  travelled: number;
  age: number;
  /** Groups pellets of one trigger pull. */
  shotId: number;
}

export interface Throwable {
  id: number;
  kind: 'frag' | 'cloud';
  owner: number;
  squad: number;
  pos: Vec3;
  vel: Vec3;
  fuseAt: number;
  resting: boolean;
}

export interface Cloud {
  id: number;
  pos: Vec3;
  radius: number;
  born: number;
  until: number;
}

export interface Wake {
  id: number;
  creator: number;
  squad: number;
  points: Vec3[];
  born: number;
  until: number;
  growing: boolean;
  /** Distance traced after launch. */
  length: number;
  riders: number[];
}

export type DeviceKind = 'spindle' | 'sensor' | 'thread' | 'gust';

export interface Footprint {
  pos: Vec3;
  at: number;
}

export interface Device {
  id: number;
  kind: DeviceKind;
  owner: number;
  squad: number;
  pos: Vec3;
  /** Thread second anchor. */
  end: Vec3 | null;
  /** Gust direction. */
  dir: Vec3 | null;
  hp: number;
  born: number;
  until: number;
  footprints: Footprint[];
}

export type PingMarkKind =
  | 'route' | 'item' | 'door' | 'enemy' | 'ally' | 'danger' | 'regroup' | 'hold' | 'push' | 'ammo' | 'defend' | 'revive';

export interface PingMark {
  id: number;
  squad: number;
  author: number;
  kind: PingMarkKind;
  pos: Vec3;
  /** Actor, item or door id depending on kind. */
  target: number | null;
  born: number;
  until: number;
  /** Contact marks turn into a last-known location once sight breaks. */
  lastKnown: boolean;
  acks: { actor: number; text: string; at: number }[];
}

export interface Circle {
  x: number;
  z: number;
  r: number;
}

export interface Zone {
  active: boolean;
  /** 0-based index of the current phase. */
  phase: number;
  current: Circle;
  from: Circle;
  next: Circle;
  shrinkStart: number;
  shrinkEnd: number;
  dps: number;
  final: boolean;
}

export type ShieldItem = { type: 'shield'; max: number; charge: number };

export type Item =
  | { type: 'weapon'; weapon: WeaponState }
  | { type: 'ammo'; ammo: AmmoType; count: number }
  | { type: 'consumable'; kind: ConsumableKind; count: number }
  | { type: 'throwable'; kind: 'frag' | 'cloud'; count: number }
  | ShieldItem
  | { type: 'attachment'; slot: keyof Attachments; value: NonNullable<Attachments[keyof Attachments]> }
  | { type: 'backpack'; size: number };

export interface GroundItem {
  id: number;
  pos: Vec3;
  item: Item;
}

export interface Crate {
  id: number;
  pos: Vec3;
  opened: boolean;
  contents: Item[];
}

/** The moving line Trios squads drop from. */
export interface LaunchRail {
  a: Vec3;
  b: Vec3;
  /** Metres per second along the line. */
  speed: number;
  startTime: number;
}

export interface FlightLog {
  id: number;
  actor: number;
  squad: number;
  pos: Vec3;
  expiresAt: number;
  /** Actor carrying it, once retrieved. */
  holder: number | null;
}

export interface DoorState {
  id: number;
  open: boolean;
  broken: boolean;
  hp: number;
}

export type DamageSource = WeaponId | 'melee' | 'frag' | 'zone' | 'bleed' | 'bounds';

export interface DamageRequest {
  victim: number;
  attacker: number | null;
  amount: number;
  source: DamageSource;
  part: 'head' | 'body';
  pos: Vec3;
  /** Where the damage came from (for the directional guard and indicators). */
  from: Vec3 | null;
}
