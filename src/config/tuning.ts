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
  /** A hair over the tallest stair riser (0.3 m, plus the collision skin): walking down stays grounded. */
  groundSnap: 0.32,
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
  /**
   * A new slide impulse is earned by sprinting on the ground for slideRegainTime at sprint speed:
   * at least this fraction of the current sprint speed (weapon or holstered), and no more than
   * slideRegainSlack over it, so speed left over from the last slide does not count.
   */
  slideRegainFraction: 0.95,
  slideRegainSlack: 0.25,
  slideRegainTime: 0.8,
  /** Touching down after this long in the air costs up to landingScrub m/s of speed over a sprint. */
  landingScrubAirTime: 0.2,
  landingScrub: 1.2,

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
  /** Boarding this close to an end of a cable always rides toward the other end. */
  cableEndZone: 1.5,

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
  /** The ribbon heading is its direction over its first few metres: the slide it left from. */
  headingSpan: 2.0,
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

/** Trios: squads of three, the launch rail drop, the closing salt front, flight logs and returns. */
export const TRIOS = {
  squads: 6,
  /** Match start and return kit: a Dart with a full magazine, this much reserve, and a shield. */
  kit: { reserve: 28, shield: 50 },
  rail: {
    /** Height of the rail, and the least clearance it keeps over the tallest geometry. */
    height: 120,
    clearance: 25,
    speed: 28,
    /** The rail stays this fraction of the map inside each edge. */
    margin: 0.07,
    /** Riders hang in single file, this far apart. */
    spacing: 1.2,
  },
  dive: {
    /**
     * Horizontal and falling speed when gliding level, and when diving steeply (looking down).
     * A level glide from the rail carries about 250 m.
     */
    speed: 26,
    diveSpeed: 15,
    fall: 12,
    diveFall: 30,
    accel: 26,
    brake: 30,
    /** Height above the ground where the fall starts to slow, and the touch-down speed. */
    flareHeight: 20,
    flareFall: 9,
    /** Side spacing of followers around their leader. */
    followSpacing: 3.5,
    /** How far to the side a split squad heads. */
    splitSpread: 32,
  },
  /** Seconds a flight log lasts on the ground after its carrier is eliminated. */
  droppedLogTime: 30,
  station: {
    reach: 2.4,
    /** A returned player drops in from this high above the station. */
    launchHeight: 20,
    /** A station in use is signalled to other squads this close. */
    signalRange: 150,
  },
  /**
   * The salt front. `radius` is a fraction of the map's half-width, `dps` applies outside the line
   * from the moment that circle starts closing. Four announced phases, then the final squeeze.
   */
  zone: {
    phases: [
      { announce: 60, start: 140, end: 205, radius: 0.9, dps: 1.5 },
      { announce: 240, start: 290, end: 360, radius: 0.73, dps: 3 },
      { announce: 390, start: 440, end: 510, radius: 0.54, dps: 6 },
      { announce: 520, start: 560, end: 610, radius: 0.32, dps: 12 },
      { announce: 630, start: 660, end: 710, radius: 0, dps: 26 },
    ],
    /** Extra damage per second for every second the final squeeze has been closing. */
    escalation: 0.2,
  },
  /** Nothing runs longer: the match is a draw. */
  hardCap: 720,
  /** Interaction priorities (revive is about 100, a door 40, a cable 30). */
  priority: { station: 80, log: 70, loot: 50, near: 24, away: 18 },
};
