/**
 * Weapon table. Damage, rate and magazine values are the starting test inputs from the design.
 * Spread and recoil are in degrees; times in seconds; speeds in m/s.
 */
export type WeaponId = 'latch' | 'bristle' | 'bellows' | 'sounder' | 'kiln' | 'dart';
export type AmmoType = 'light' | 'heavy' | 'shells';

export interface WeaponDef {
  id: WeaponId;
  name: string;
  role: string;
  damage: number;
  pellets: number;
  rpm: number;
  magazine: number;
  auto: boolean;
  headMultiplier: number;
  falloffStart: number;
  falloffEnd: number;
  /** Damage multiplier at and beyond falloffEnd. */
  falloffMin: number;
  speed: number;
  gravity: number;
  range: number;
  hipSpread: number;
  adsSpread: number;
  moveSpread: number;
  airSpread: number;
  crouchSpreadMult: number;
  pelletSpread: number;
  bloomPerShot: number;
  bloomMax: number;
  bloomDecay: number;
  recoilPitch: number;
  recoilYaw: number;
  recoilYawBias: number;
  recoilRecover: number;
  recoilDelay: number;
  adsTime: number;
  /** Vertical field of view multiplier when aiming down sights. */
  adsZoom: number;
  drawTime: number;
  reload: number;
  reloadEmpty: number;
  sprintToFire: number;
  moveMult: number;
  ammo: AmmoType;
  /** Spare ammunition given by fixed loadouts. */
  reserve: number;
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  latch: {
    id: 'latch', name: 'Latch', role: 'Steady carbine', damage: 15, pellets: 1, rpm: 660, magazine: 24, auto: true,
    headMultiplier: 1.5, falloffStart: 30, falloffEnd: 65, falloffMin: 0.75, speed: 420, gravity: 0, range: 220,
    hipSpread: 1.5, adsSpread: 0.18, moveSpread: 0.9, airSpread: 1.6, crouchSpreadMult: 0.75, pelletSpread: 0,
    bloomPerShot: 0.12, bloomMax: 1.3, bloomDecay: 5,
    recoilPitch: 0.42, recoilYaw: 0.16, recoilYawBias: 0.04, recoilRecover: 9, recoilDelay: 0.11,
    adsTime: 0.2, adsZoom: 0.72, drawTime: 0.42, reload: 1.9, reloadEmpty: 2.4, sprintToFire: 0.16, moveMult: 1,
    ammo: 'light', reserve: 120,
  },
  bristle: {
    id: 'bristle', name: 'Bristle', role: 'Close-range automatic', damage: 11, pellets: 1, rpm: 960, magazine: 27, auto: true,
    headMultiplier: 1.4, falloffStart: 10, falloffEnd: 28, falloffMin: 0.6, speed: 320, gravity: 0, range: 130,
    hipSpread: 2.1, adsSpread: 0.9, moveSpread: 0.5, airSpread: 0.9, crouchSpreadMult: 0.85, pelletSpread: 0,
    bloomPerShot: 0.08, bloomMax: 1.4, bloomDecay: 6,
    recoilPitch: 0.3, recoilYaw: 0.28, recoilYawBias: -0.03, recoilRecover: 11, recoilDelay: 0.08,
    adsTime: 0.16, adsZoom: 0.82, drawTime: 0.34, reload: 1.6, reloadEmpty: 2.05, sprintToFire: 0.12, moveMult: 1.02,
    ammo: 'light', reserve: 135,
  },
  bellows: {
    id: 'bellows', name: 'Bellows', role: 'Pump scattergun', damage: 9, pellets: 8, rpm: 100, magazine: 5, auto: false,
    headMultiplier: 1.25, falloffStart: 7, falloffEnd: 18, falloffMin: 0.35, speed: 260, gravity: 0, range: 60,
    hipSpread: 0.4, adsSpread: 0.2, moveSpread: 0.6, airSpread: 0.8, crouchSpreadMult: 0.9, pelletSpread: 3.0,
    bloomPerShot: 0, bloomMax: 0, bloomDecay: 5,
    recoilPitch: 3.2, recoilYaw: 0.5, recoilYawBias: 0.1, recoilRecover: 14, recoilDelay: 0.14,
    adsTime: 0.2, adsZoom: 0.82, drawTime: 0.45, reload: 2.3, reloadEmpty: 2.75, sprintToFire: 0.18, moveMult: 0.98,
    ammo: 'shells', reserve: 25,
  },
  sounder: {
    id: 'sounder', name: 'Sounder', role: 'Semi-auto marksman', damage: 39, pellets: 1, rpm: 240, magazine: 12, auto: false,
    headMultiplier: 1.7, falloffStart: 70, falloffEnd: 140, falloffMin: 0.8, speed: 560, gravity: 0.35, range: 400,
    hipSpread: 2.0, adsSpread: 0.03, moveSpread: 1.3, airSpread: 2.2, crouchSpreadMult: 0.6, pelletSpread: 0,
    bloomPerShot: 0.35, bloomMax: 1.0, bloomDecay: 3,
    recoilPitch: 1.5, recoilYaw: 0.25, recoilYawBias: 0.05, recoilRecover: 8, recoilDelay: 0.12,
    adsTime: 0.3, adsZoom: 0.42, drawTime: 0.52, reload: 2.2, reloadEmpty: 2.7, sprintToFire: 0.22, moveMult: 0.96,
    ammo: 'heavy', reserve: 48,
  },
  kiln: {
    id: 'kiln', name: 'Kiln', role: 'Sustained support', damage: 18, pellets: 1, rpm: 540, magazine: 42, auto: true,
    headMultiplier: 1.4, falloffStart: 35, falloffEnd: 80, falloffMin: 0.7, speed: 400, gravity: 0.1, range: 250,
    hipSpread: 2.6, adsSpread: 0.45, moveSpread: 1.6, airSpread: 2.4, crouchSpreadMult: 0.6, pelletSpread: 0,
    bloomPerShot: 0.1, bloomMax: 1.2, bloomDecay: 4,
    recoilPitch: 0.45, recoilYaw: 0.3, recoilYawBias: -0.06, recoilRecover: 7, recoilDelay: 0.14,
    adsTime: 0.34, adsZoom: 0.66, drawTime: 0.68, reload: 3.0, reloadEmpty: 3.6, sprintToFire: 0.26, moveMult: 0.92,
    ammo: 'heavy', reserve: 126,
  },
  dart: {
    id: 'dart', name: 'Dart', role: 'Backup pistol', damage: 23, pellets: 1, rpm: 420, magazine: 14, auto: false,
    headMultiplier: 1.5, falloffStart: 18, falloffEnd: 40, falloffMin: 0.65, speed: 340, gravity: 0, range: 130,
    hipSpread: 1.0, adsSpread: 0.3, moveSpread: 0.5, airSpread: 1.0, crouchSpreadMult: 0.8, pelletSpread: 0,
    bloomPerShot: 0.3, bloomMax: 1.4, bloomDecay: 5,
    recoilPitch: 0.9, recoilYaw: 0.35, recoilYawBias: 0, recoilRecover: 12, recoilDelay: 0.08,
    adsTime: 0.14, adsZoom: 0.85, drawTime: 0.24, reload: 1.35, reloadEmpty: 1.65, sprintToFire: 0.1, moveMult: 1.05,
    ammo: 'light', reserve: 56,
  },
};

export const WEAPON_IDS: WeaponId[] = ['latch', 'bristle', 'bellows', 'sounder', 'kiln', 'dart'];

export const shotInterval = (w: WeaponDef): number => 60 / w.rpm;
/** Damage of one trigger pull with every pellet hitting at base damage. */
export const blastDamage = (w: WeaponDef): number => w.damage * w.pellets;
