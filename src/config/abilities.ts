/** Specialist ability tuning. Cooldowns and names live in specialists.ts. */
export const ABILITY = {
  /** Bank Turn (Skiff). */
  bankMaxAngle: (65 * Math.PI) / 180,
  bankMinSpeed: 3,
  /** Tow (Spool). */
  towRange: 18,
  towPull: 7,
  towTime: 1,
  towCone: (20 * Math.PI) / 180,
  /** Crosswind (Skiff). Lane length is GUST_LENGTH in sim/wake.ts. */
  gustMinLength: 8,
  /** Dry Dock (Spool). */
  spindlePlace: 6,
  spindleRadius: 6,
  spindleRate: 8,
  spindleDelay: 2,
  spindleHp: 110,
  /** Trip Thread (Gauge). */
  threadReach: 8,
  threadMin: 1,
  threadMax: 7,
  threadHeight: 0.5,
  threadHp: 20,
  /** Echo Yard (Gauge). */
  yardPlace: 14,
  yardSpread: 5,
  /** Least distance between two sensors when the usual triangle does not fit. */
  yardMinGap: 2,
  sensorHp: 40,
  sensorRadius: 10,
  footprintLife: 1.5,
  /** Footsteps at least this loud leave prints (crouch walking is quieter). */
  loudStep: 12,
  /** Passive readings. */
  readingRange: 30,
} as const;
