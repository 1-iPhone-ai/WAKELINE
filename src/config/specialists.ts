/** Specialist roster. All share movement, hitbox and weapon access. */
export type SpecialistId = 'skiff' | 'spool' | 'gauge';

export interface AbilityDef {
  name: string;
  short: string;
  /** Seconds to recharge. */
  cooldown: number;
  /** Seconds the effect stays visible (0 for instant). */
  duration: number;
}

export interface SpecialistDef {
  id: SpecialistId;
  name: string;
  title: string;
  blurb: string;
  passive: { name: string; short: string };
  tactical: AbilityDef;
  ultimate: AbilityDef;
  /** Fraction of the ultimate already charged at round start. */
  ultimateStartCharge: number;
  accent: string;
}

export const SPECIALISTS: Record<SpecialistId, SpecialistDef> = {
  skiff: {
    id: 'skiff', name: 'Skiff', title: 'Sail racer', blurb: 'Reads the line. Turns speed into angles.',
    passive: { name: 'Landing Read', short: 'Shows where a fast jump will land.' },
    tactical: { name: 'Bank Turn', short: 'Swing your momentum up to 65°. No extra speed.', cooldown: 14, duration: 0 },
    ultimate: { name: 'Crosswind', short: 'A 20 m gust lane anyone can sprint into (7 s).', cooldown: 55, duration: 7 },
    ultimateStartCharge: 0.55, accent: '#f2a93b',
  },
  spool: {
    id: 'spool', name: 'Spool', title: 'Rescue rigger', blurb: 'Keeps the squad in the fight.',
    passive: { name: 'Line of Life', short: 'Shows bleed time and safe revive spots.' },
    tactical: { name: 'Tow', short: 'Reel a downed ally up to 7 m toward you.', cooldown: 20, duration: 1 },
    ultimate: { name: 'Dry Dock', short: 'Repair spindle restores shields nearby (8 s).', cooldown: 65, duration: 8 },
    ultimateStartCharge: 0.5, accent: '#4fd1a5',
  },
  gauge: {
    id: 'gauge', name: 'Gauge', title: 'Surveyor', blurb: 'Knows who passed, and when.',
    passive: { name: 'Wake Reading', short: 'Shows wake age and rider count.' },
    tactical: { name: 'Trip Thread', short: 'Filament warns once when crossed (12 s).', cooldown: 18, duration: 12 },
    ultimate: { name: 'Echo Yard', short: 'Three sensors show footprints at loud events (10 s).', cooldown: 60, duration: 10 },
    ultimateStartCharge: 0.55, accent: '#7fb2ff',
  },
};

export const SPECIALIST_IDS: SpecialistId[] = ['skiff', 'spool', 'gauge'];
