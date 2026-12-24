/** Tagged game events emitted by the simulation each tick (effects, audio, UI, bot hearing). */
import type { Vec3 } from '../core/math';
import type { WeaponId } from '../config/weapons';
import type { ConsumableKind } from '../config/tuning';
import type { Material } from '../world/brush';
import type { DamageSource, DeviceKind, Item } from './types';

export type SoundKind =
  | 'jump' | 'land' | 'slide' | 'mantle' | 'vault' | 'rebound' | 'cableOn' | 'cableOff'
  | 'draw' | 'holster' | 'melee' | 'throw' | 'climb';

export type GameEvent =
  | { t: 'shot'; actor: number; weapon: WeaponId; pos: Vec3; dir: Vec3 }
  | { t: 'impact'; pos: Vec3; normal: Vec3; mat: Material | 'body' | 'guard' | 'device' }
  | { t: 'hit'; attacker: number; victim: number; amount: number; part: 'head' | 'body'; shield: number; health: number; pos: Vec3; source: DamageSource }
  | { t: 'guardHit'; attacker: number | null; victim: number; amount: number; pos: Vec3 }
  | { t: 'shieldBreak'; attacker: number | null; victim: number; pos: Vec3 }
  | { t: 'down'; victim: number; attacker: number | null; source: DamageSource; pos: Vec3 }
  | { t: 'assist'; actor: number; victim: number }
  | { t: 'elim'; victim: number; attacker: number | null; source: DamageSource; pos: Vec3 }
  | { t: 'squadOut'; squad: number }
  | { t: 'reviveStart'; actor: number; target: number; pos: Vec3 }
  | { t: 'reviveCancel'; actor: number; target: number }
  | { t: 'revived'; actor: number; by: number; pos: Vec3 }
  | { t: 'footstep'; actor: number; pos: Vec3; loud: number }
  | { t: 'sound'; actor: number; kind: SoundKind; pos: Vec3; loud: number }
  | { t: 'wakeStart'; wake: number; creator: number; pos: Vec3 }
  | { t: 'wakeRide'; wake: number; rider: number; allied: boolean }
  | { t: 'wakeJump'; wake: number; rider: number }
  | { t: 'wakeMiss'; actor: number }
  | { t: 'reload'; actor: number; phase: 'start' | 'done' | 'cancel' }
  | { t: 'dryFire'; actor: number }
  | { t: 'swap'; actor: number; slot: number }
  | { t: 'heal'; actor: number; kind: ConsumableKind; phase: 'start' | 'done' | 'cancel'; pos: Vec3 }
  | { t: 'throw'; actor: number; kind: 'frag' | 'cloud' }
  | { t: 'explosion'; pos: Vec3; owner: number }
  | { t: 'cloud'; pos: Vec3; owner: number }
  | { t: 'ability'; actor: number; name: string; pos: Vec3 }
  | { t: 'abilityFail'; actor: number; reason: string }
  | { t: 'device'; device: number; kind: DeviceKind; phase: 'deploy' | 'hit' | 'destroyed' | 'expired'; pos: Vec3; squad: number }
  | { t: 'trip'; device: number; pos: Vec3; dir: Vec3; squad: number }
  | { t: 'sensor'; device: number; pos: Vec3; squad: number }
  | { t: 'ping'; ping: number; squad: number; author: number }
  | { t: 'ack'; actor: number; squad: number; text: string }
  | { t: 'door'; id: number; open: boolean; broken: boolean; pos: Vec3 }
  | { t: 'pickup'; actor: number; item: Item; pos: Vec3 }
  | { t: 'crate'; id: number; pos: Vec3 }
  | { t: 'logTaken'; actor: number; target: number }
  | { t: 'station'; actor: number; station: number; phase: 'start' | 'cancel' | 'done'; pos: Vec3 }
  | { t: 'returned'; actor: number; by: number; pos: Vec3 }
  | { t: 'zone'; phase: number }
  | { t: 'recovered'; actor: number; pos: Vec3 }
  | { t: 'round'; phase: 'start' | 'end'; round: number; winner: number | null }
  | { t: 'matchEnd'; winner: number | null };

export type EventType = GameEvent['t'];
