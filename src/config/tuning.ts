/**
 * All gameplay tuning (except the weapon table, see weapons.ts).
 * Units are meters, seconds and radians. These are starting values meant to be tuned.
 */

export const MOVE = {
  runSpeed: 5.0,
  sprintSpeed: 7.5,
  holsteredSprintSpeed: 8.4,
  backpedalMultiplier: 0.86,
  adsMultiplier: 0.6,
  crouchSpeed: 2.6,
  downedSpeed: 1.1,
  /** Ground speed while using a consumable. */
  consumableMultiplier: 0.45,
  /** Forward stick/key amount required to sprint. */
  sprintForwardThreshold: 0.55,
  /** Sprint stays off this long after firing. */
  sprintAfterFireDelay: 0.3,

  groundAccel: 60,
  groundDecel: 45,
  /** Deceleration while faster than the target speed (keeps landing momentum briefly). */
  overspeedDecel: 9,
  overspeedSteerRate: 4.0,

  airAccel: 9,
  airControlSpeed: 4.5,
  gravity: 17,
  maxFallSpeed: 40,
  jumpSpeed: 5.8,
  coyoteTime: 0.1,
  jumpBufferTime: 0.12,
  stepHeight: 0.42,
  groundSnap: 0.3,
  walkableNormalY: 0.7,

  radius: 0.35,
  standHeight: 1.8,
  crouchHeight: 1.15,
  downedHeight: 0.9,
  eyeStand: 1.62,
  eyeCrouch: 0.98,
  eyeSlide: 0.9,
  eyeDowned: 0.55,
  eyeSmoothing: 14,

  /** Minimum speed for a crouch press to start a slide. */
  slideEntrySpeed: 6.0,
  /** Speed added by a fresh sprint-slide impulse. */
  slideBoost: 2.5,
  slideEntryCap: 11.0,
  slideMaxSpeed: 12.0,
  slideEarlyFriction: 1.8,
  slideEarlyTime: 0.5,
  slideLateFriction: 5.5,
  slideEndSpeed: 4.2,
  slideSteerRate: 0.9,
  slideSlopeScale: 1.0,
  /** A new slide impulse requires sprinting at this speed for slideRegainTime. */
  slideRegainSpeed: 7.0,
  slideRegainTime: 0.2,

  vaultMaxHeight: 1.15,
  vaultMaxDepth: 1.2,
  mantleMinHeight: 0.45,
  mantleMaxHeight: 2.15,
  mantleProbe: 0.55,
  mantleTimeLow: 0.34,
  mantleTimeHigh: 0.62,
  vaultTime: 0.36,
  /** Ledges up to this high above the jump start can be reached by climbing. */
  climbMaxHeight: 3.35,
  climbSpeed: 3.2,
  climbTime: 0.6,
  reboundRange: 0.4,
  reboundPush: 5.2,
  reboundUp: 5.6,

  cableSpeed: 9.0,
  cableAccel: 14,
  /** Feet hang this far below the cable. */
  cableHang: 2.05,
  cableAttachRange: 1.2,
  cableJumpUp: 4.5,

  hardLandingSpeed: 13.5,
  hardLandingRecovery: 0.45,
  hardLandingSpeedMult: 0.55,

  footstepRunStride: 1.9,
  footstepSprintStride: 2.5,

  /** Out-of-bounds recovery: damage applied when returned to the last safe spot. */
  outOfBoundsDamage: 15,
  safePosInterval: 0.5,

  separationRadius: 0.62,
};

export const WAKE = {
  /** Continuous grounded slide distance at speed needed to arm a wake. */
  armSlideDistance: 3.0,
  armSpeed: 8.0,
  /** Horizontal speed at the slide-jump must exceed this. */
  triggerSpeed: 8.0,
  overheadClearance: 1.1,
  pastTrail: 3.0,
  forwardLength: 12.0,
  duration: 4.0,
  cooldown: 8.0,
  pointSpacing: 0.6,
  /** Tracing stops when the creator turns more than this from the ribbon heading. */
  reversalAngle: (100 * Math.PI) / 180,
  /** Tracing stops when the creator slows below this (obstruction). */
  obstructionSpeed: 3.0,
  boostMultiplier: 1.2,
  boostSpeedCap: 10.1,
  jumpImpulse: 1.4,
  jumpImpulseCap: 11.0,
  entryRadius: 1.0,
  entryElevation: 1.1,
  entryFacingDot: 0.7,
  /** Unboosted grounded time a rider needs before creating their own wake. */
  regroundTime: 1.0,
  rippleRadius: 30,
};

export const VITALS = {
  health: 100,
  shield: 75,
};

export type ConsumableKind = 'cell' | 'pack' | 'dressing';

export const CONSUMABLES: Record<ConsumableKind, { time: number; shield: number; health: number; label: string }> = {
  cell: { time: 2.0, shield: 25, health: 0, label: 'Small cell' },
  pack: { time: 5.0, shield: 999, health: 0, label: 'Full pack' },
  dressing: { time: 4.0, shield: 0, health: 40, label: 'Dressing' },
};

export const MELEE = {
  damage: 35,
  range: 2.2,
  arc: (55 * Math.PI) / 180,
  windup: 0.14,
  cooldown: 0.75,
};

export const FRAG = {
  fuse: 2.4,
  speed: 19,
  upBias: 0.12,
  gravity: 15,
  bounce: 0.35,
  friction: 0.7,
  radius: 6.0,
  maxDamage: 95,
  minDamage: 20,
  selfScale: 0.6,
  throwTime: 0.35,
};

export const CLOUD = {
  speed: 17,
  gravity: 15,
  deployDelay: 0.7,
  radius: 4.2,
  duration: 9.0,
  /** A sight line passing through more than this much cloud is blocked. */
  opaqueDepth: 1.2,
  throwTime: 0.35,
};

export const SQUAD = {
  bleedTime: 25,
  /** Damage the downed guard absorbs from the front while raised. */
  guardPool: 60,
  guardArc: (55 * Math.PI) / 180,
  /** Extra damage past the guard needed to finish a downed player. */
  downedHealth: 40,
  reviveTime: 4.0,
  reviveReach: 1.9,
  reviveHealth: 35,
  assistWindow: 8.0,
  flightLogTime: 60,
  stationChannel: 5.0,
  logReach: 1.8,
  returnAmmo: 42,
};

export const PING = {
  minInterval: 0.35,
  burstWindow: 10,
  burstLimit: 8,
  lifetime: 12,
  contactLifetime: 9,
  doubleTapWindow: 0.3,
};

export const SALT_FRONT = {
  /** Skirmish: compression starts at this time and reaches its final size at endTime. */
  startTime: 55,
  endTime: 85,
  finalRadius: 9,
  baseDps: 4,
  /** Extra damage per second added for every second past startTime. */
  escalation: 0.45,
};

export const ACTOR_VISION = {
  /** Maximum distance at which bots can see anything. */
  maxRange: 140,
};
