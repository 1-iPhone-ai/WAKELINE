/**
 * Player settings, bindings and persistence. Storage may be unavailable (private windows,
 * blocked cookies); everything then works for the session and reports `persisted: false`.
 */
import { STORAGE_PREFIX } from './game';
import type { SpecialistId } from './specialists';

export type ActionId =
  | 'forward' | 'back' | 'left' | 'right'
  | 'sprint' | 'jump' | 'crouch' | 'fire' | 'ads' | 'interact' | 'reload'
  | 'swap' | 'slot1' | 'slot2' | 'holster' | 'melee' | 'tactical' | 'ultimate'
  | 'ping' | 'heal' | 'throw' | 'map' | 'inventory' | 'pause' | 'inspect';

export const ACTION_LABELS: Record<ActionId, string> = {
  forward: 'Move forward', back: 'Move back', left: 'Strafe left', right: 'Strafe right', sprint: 'Sprint',
  jump: 'Jump, vault, mantle, detach', crouch: 'Crouch or slide', fire: 'Fire', ads: 'Aim down sights',
  interact: 'Interact, revive (pad: also reload)', reload: 'Reload only', swap: 'Swap weapon', slot1: 'Weapon 1',
  slot2: 'Weapon 2', holster: 'Holster (hold)', melee: 'Melee', tactical: 'Tactical', ultimate: 'Ultimate',
  ping: 'Ping (tap, double tap, hold)', heal: 'Heal (tap, hold for wheel)', throw: 'Throwable (tap, hold to choose)',
  map: 'Map', inventory: 'Inventory', pause: 'Pause', inspect: 'Inspect weapon',
};

/** Keyboard codes are KeyboardEvent.code, mouse is Mouse0..4 / WheelUp / WheelDown, pads are B0..B17. */
export type Bindings = Partial<Record<ActionId, string[]>>;

export type DeviceKind = 'kbm' | 'xbox' | 'dualsense' | 'generic';

export const DEFAULT_KBM: Bindings = {
  forward: ['KeyW'], back: ['KeyS'], left: ['KeyA'], right: ['KeyD'], sprint: ['ShiftLeft'], jump: ['Space'],
  crouch: ['KeyC'], fire: ['Mouse0'], ads: ['Mouse2'], interact: ['KeyE'], reload: ['KeyR'],
  slot1: ['Digit1'], slot2: ['Digit2'], swap: ['WheelUp', 'WheelDown'], holster: ['KeyH'], melee: ['KeyV'],
  tactical: ['KeyQ'], ultimate: ['KeyZ'], ping: ['Mouse1', 'KeyF'], heal: ['Digit4'], throw: ['KeyG'],
  map: ['KeyM'], inventory: ['Tab'], pause: ['Escape', 'KeyP'], inspect: ['KeyI'],
};

/** Standard gamepad mapping: 0 A/Cross, 1 B/Circle, 2 X/Square, 3 Y/Triangle, 4/5 bumpers, 6/7 triggers... */
export const DEFAULT_PAD: Bindings = {
  jump: ['B0'], crouch: ['B1'], interact: ['B2'], swap: ['B3'], holster: ['B3'], tactical: ['B4'], ping: ['B5'],
  ads: ['B6'], fire: ['B7'], inventory: ['B17', 'B8'], pause: ['B9'], sprint: ['B10'], melee: ['B11'],
  heal: ['B12'], map: ['B13'], ultimate: ['B14'], throw: ['B15'],
};

/** Jump and slide on the bumpers so the right thumb never leaves the aim stick. */
export const BUMPER_PAD: Bindings = {
  ...DEFAULT_PAD, jump: ['B4'], crouch: ['B5'], tactical: ['B0'], ping: ['B1'],
};

export interface VideoSettings {
  quality: 'low' | 'medium' | 'high';
  /** Render resolution multiplier, capped at 1. */
  resolutionScale: number;
  /** 0 = follow the display. */
  fpsCap: 0 | 30 | 60 | 120;
  /** Horizontal field of view at 16:9, degrees. */
  fov: number;
  showStats: boolean;
}

export interface ControlSettings {
  mouseSensitivity: number;
  mouseInvertY: boolean;
  /** Multiplier while aiming down sights (and per zoom: scoped weapons use scopeSensitivity). */
  adsSensitivity: number;
  scopeSensitivity: number;
  padYawSpeed: number;
  padPitchSpeed: number;
  padInvertY: boolean;
  /** Extra turn speed multiplier reached after holding the stick at full deflection. */
  padAccel: number;
  padAccelTime: number;
  lookInnerDeadzone: number;
  lookOuterDeadzone: number;
  moveInnerDeadzone: number;
  moveOuterDeadzone: number;
  responseExponent: number;
  sprintMode: 'hold' | 'toggle';
  /** Sprint mode while a controller is in use (holding L3 is tiring). */
  padSprintMode: 'hold' | 'toggle';
  crouchMode: 'hold' | 'toggle';
  autoSprint: boolean;
  /** 0 disables controller aim slowdown. */
  aimSlow: number;
  triggerPress: number;
  triggerRelease: number;
}

export interface AccessibilitySettings {
  reducedMotion: boolean;
  reducedFlash: boolean;
  highContrast: boolean;
  uiScale: number;
  damageNumbers: boolean;
  extraEffects: boolean;
  abilityDetails: boolean;
  soundIndicators: boolean;
}

export interface GameplaySettings {
  specialist: SpecialistId;
  difficulty: 'easy' | 'normal' | 'hard';
  wakes: boolean;
  thirdParty: boolean;
  /** Fixed seed for repeatable matches; 0 picks one per match. */
  seed: number;
  devOverlay: boolean;
  lastMode: 'range' | 'skirmish' | 'drill' | 'trios';
  squads: number;
}

export interface Settings {
  video: VideoSettings;
  controls: ControlSettings;
  access: AccessibilitySettings;
  game: GameplaySettings;
  bindings: Record<DeviceKind, Bindings>;
}

export function defaultSettings(): Settings {
  return {
    video: { quality: 'medium', resolutionScale: 1, fpsCap: 0, fov: 100, showStats: false },
    controls: {
      mouseSensitivity: 1, mouseInvertY: false, adsSensitivity: 0.85, scopeSensitivity: 0.6, padYawSpeed: 3.6,
      padPitchSpeed: 2.4, padInvertY: false, padAccel: 1.35, padAccelTime: 0.35, lookInnerDeadzone: 0.09,
      lookOuterDeadzone: 0.96, moveInnerDeadzone: 0.14, moveOuterDeadzone: 0.92, responseExponent: 1.8,
      sprintMode: 'hold', padSprintMode: 'toggle', crouchMode: 'hold', autoSprint: false, aimSlow: 0.45, triggerPress: 0.5,
      triggerRelease: 0.3,
    },
    access: {
      reducedMotion: false, reducedFlash: false, highContrast: false, uiScale: 1, damageNumbers: true,
      extraEffects: true, abilityDetails: false, soundIndicators: true,
    },
    game: {
      specialist: 'skiff', difficulty: 'normal', wakes: true, thirdParty: false, seed: 0, devOverlay: false,
      lastMode: 'range', squads: 6,
    },
    bindings: {
      kbm: structuredClone(DEFAULT_KBM), xbox: structuredClone(DEFAULT_PAD), dualsense: structuredClone(DEFAULT_PAD),
      generic: structuredClone(DEFAULT_PAD),
    },
  };
}

const KEY = `${STORAGE_PREFIX}settings:v1`;

function merge<T>(base: T, saved: unknown): T {
  if (saved === null || typeof saved !== 'object' || Array.isArray(base) || typeof base !== 'object') {
    return (typeof saved === typeof base ? (saved as T) : base);
  }
  const out = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(saved as Record<string, unknown>)) {
    if (!(k in out)) continue;
    const b = out[k];
    if (Array.isArray(b)) out[k] = Array.isArray(v) ? v : b;
    else if (b !== null && typeof b === 'object') out[k] = merge(b, v);
    else if (typeof v === typeof b) out[k] = v;
  }
  return out as T;
}

export interface SettingsStore {
  settings: Settings;
  persisted: boolean;
  save(): void;
  reset(): void;
}

export function createSettingsStore(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null): SettingsStore {
  let backing = storage;
  if (backing === undefined) {
    try {
      backing = typeof localStorage !== 'undefined' ? localStorage : null;
    } catch {
      backing = null;
    }
  }
  let persisted = !!backing;
  let settings = defaultSettings();
  try {
    const raw = backing?.getItem(KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<Settings>;
      settings = merge(settings, saved);
      // Bindings are whole maps per device; keep the saved ones verbatim.
      for (const d of ['kbm', 'xbox', 'dualsense', 'generic'] as const) {
        const b = saved.bindings?.[d];
        if (b && typeof b === 'object') settings.bindings[d] = b;
      }
    }
  } catch {
    persisted = false;
  }
  const store: SettingsStore = {
    settings,
    persisted,
    save() {
      try {
        backing?.setItem(KEY, JSON.stringify(store.settings));
        store.persisted = !!backing;
      } catch {
        store.persisted = false;
      }
    },
    reset() {
      store.settings = defaultSettings();
      try {
        backing?.removeItem(KEY);
      } catch {
        store.persisted = false;
      }
    },
  };
  return store;
}
