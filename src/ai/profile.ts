/**
 * Difficulty changes how well a bot uses what it knows: reaction, tracking, burst discipline,
 * judgement and coordination. Health, damage, ammunition, cooldowns, sight and hearing are identical.
 */
export type Difficulty = 'easy' | 'normal' | 'hard';

export interface Profile {
  /** Seconds from first sighting until the bot can act on it. */
  reaction: [number, number];
  /** Aim error (radians, one sigma) on first acquiring a target. */
  errorStart: number;
  /** Aim error after tracking the same target for a while. */
  errorFloor: number;
  /** Time constant of the error decay, seconds. */
  settle: number;
  /** Maximum turn speed, rad/s, and proportional gain, 1/s. */
  turnRate: number;
  turnGain: number;
  /** 0 ignores recoil, 1 cancels it completely. */
  recoilControl: number;
  /** 0 aims where the target is, 1 leads and compensates drop fully. */
  lead: number;
  /** Chance of going for the head during an engagement. */
  headshots: number;
  /** Multiplier on rounds per burst (long wild bursts are a mistake). */
  burstScale: number;
  /** Seconds between bursts. */
  pause: [number, number];
  /** Extra delay between semi-automatic shots. */
  semiDelay: number;
  /** Seconds between strafe direction changes. */
  strafe: [number, number];
  /** Delay before a squad callout reaches teammates. */
  comms: [number, number];
  /** 0..1 eagerness to spend abilities and throwables well. */
  gadgets: number;
  /**
   * Trios, bot squads: under fire with less than this fraction of full health and shield left, the
   * bot breaks the fight off. A better player gets out sooner.
   */
  caution: number;
  /**
   * Breakwater: with no edge over the other squad, the distance in metres the bot closes to and
   * then trades from. A better player gives less away and keeps further out.
   */
  tradeRange: number;
  /** Seconds between high-level decisions. */
  think: number;
}

export const PROFILES: Record<Difficulty, Profile> = {
  easy: {
    reaction: [0.6, 0.85], errorStart: 0.12, errorFloor: 0.038, settle: 1.4, turnRate: 3.6, turnGain: 8,
    recoilControl: 0.35, lead: 0.3, headshots: 0.05, burstScale: 1.35, pause: [0.4, 0.7], semiDelay: 0.22,
    strafe: [0.8, 1.7], comms: [0.9, 1.4], gadgets: 0.35, caution: 0.8, tradeRange: 26, think: 0.3,
  },
  normal: {
    reaction: [0.36, 0.52], errorStart: 0.07, errorFloor: 0.019, settle: 0.9, turnRate: 5.5, turnGain: 11,
    recoilControl: 0.65, lead: 0.7, headshots: 0.15, burstScale: 1, pause: [0.22, 0.42], semiDelay: 0.1,
    strafe: [0.55, 1.2], comms: [0.6, 1.0], gadgets: 0.65, caution: 0.8, tradeRange: 36, think: 0.22,
  },
  hard: {
    reaction: [0.2, 0.3], errorStart: 0.04, errorFloor: 0.008, settle: 0.5, turnRate: 9, turnGain: 15,
    recoilControl: 0.92, lead: 1, headshots: 0.35, burstScale: 1, pause: [0.12, 0.26], semiDelay: 0.02,
    strafe: [0.35, 0.8], comms: [0.35, 0.6], gadgets: 0.95, caution: 0.9, tradeRange: 52, think: 0.18,
  },
};
