/**
 * Directional feedback around the reticle: where damage came from, and (when enabled) arcs toward
 * the enemy sounds you cannot see: footsteps, gunfire, revives, gadgets, blasts, clouds and breaking
 * shields. It stands in for the audio while no sound files are supplied. Also the hurt tints.
 */
import { MOVE } from '../../config/tuning';
import type { Vec3 } from '../../core/math';
import { clone, distance, hdistance, vec } from '../../core/math';
import { bodyHeight, eyePos } from '../../sim/actor';
import { sightClear } from '../../sim/combat/vision';
import type { GameEvent } from '../../sim/events';
import type { Sim } from '../../sim/sim';
import type { Actor } from '../../sim/types';
import { Flag } from '../../world/brush';
import { clamp01, h, pulse, setClass, setShown, setStyle, svg } from '../dom';
import { screenBearing } from './types';
import type { HudFrame } from './types';

const GUNFIRE_RANGE = 70;
const LOUD_SOUNDS = new Set(['jump', 'land', 'slide', 'mantle', 'vault', 'rebound']);
/** Quieter than this (crouch walking is 4 m) never draws an arc. */
const LOUD = 12;

const DAMAGE_ARC = '<path class="a-fill" d="M8 34Q60 2 112 34L104 40Q60 18 16 40z"/>';
const STEP_ARC = '<path d="M14 24Q40 8 66 24" /><circle cx="33" cy="25" r="3"/><circle cx="48" cy="22" r="3"/>';
const SHOT_ARC = '<path d="M10 25l10-9 4 6 9-10 4 8 6-10 5 9 8-8 4 7 10 7"/>';

export type NoiseKind = 'revive' | 'gadget' | 'blast' | 'cloud' | 'break';
type ArcKind = 'step' | 'shot' | NoiseKind;

const ART: Record<ArcKind, string> = {
  step: STEP_ARC,
  shot: SHOT_ARC,
  revive: '<path d="M14 27Q40 13 66 27"/><path d="M40 3v14M33 10h14" stroke-width="5"/>',
  gadget: '<path d="M14 27Q40 14 66 27"/><path d="M40 2l9 9-9 9-9-9z"/><circle cx="40" cy="11" r="2.5"/>',
  blast: '<path d="M14 28Q40 16 66 28"/><path d="M40 1l3 7 8-4-3 8 8 3-8 3 2 7-7-4-3 6-3-6-7 4 2-7-8-3 8-3-3-8 8 4z"/>',
  cloud: '<path d="M14 28Q40 18 66 28"/><path d="M31 18a6 6 0 012-12 9 9 0 0116-1 6.5 6.5 0 012 13z"/>',
  break: '<path d="M14 28Q40 18 66 28"/><path d="M37 2l-10 4v7c0 5 5 8 10 10l-3-7 5-5-5-4zM43 2l10 4v7c0 5-5 8-10 10l2-8-5-3 4-5z"/>',
};

/**
 * What each noise carries, matching what bots hear (ai/perception.ts); bots have no ear for shields
 * or devices, which carry like any gadget.
 */
export const HEARD = { reviveStart: 14, revived: 18, ability: 30, device: 30, explosion: 90, cloud: 35, shieldBreak: 30 } as const;

/** A noise worth an arc: what it is, where, how far it carries and whose it is. */
export interface Noise {
  kind: NoiseKind;
  pos: Vec3;
  range: number;
  squad: number;
}

/** The noises in an event that a player should be shown (when they cannot see the source). */
export function noiseOf(sim: Sim, e: GameEvent): Noise | null {
  const squadOf = (id: number): number => sim.actor(id)?.squad ?? -1;
  switch (e.t) {
    case 'reviveStart':
      return { kind: 'revive', pos: e.pos, range: HEARD.reviveStart, squad: squadOf(e.actor) };
    case 'revived':
      return { kind: 'revive', pos: e.pos, range: HEARD.revived, squad: squadOf(e.actor) };
    case 'ability':
      return { kind: 'gadget', pos: e.pos, range: HEARD.ability, squad: squadOf(e.actor) };
    case 'device':
      return e.phase === 'deploy' || e.phase === 'destroyed' ? { kind: 'gadget', pos: e.pos, range: HEARD.device, squad: e.squad } : null;
    case 'explosion':
      return { kind: 'blast', pos: e.pos, range: HEARD.explosion, squad: squadOf(e.owner) };
    case 'cloud':
      return { kind: 'cloud', pos: e.pos, range: HEARD.cloud, squad: squadOf(e.owner) };
    case 'shieldBreak':
      return { kind: 'break', pos: e.pos, range: HEARD.shieldBreak, squad: squadOf(e.victim) };
    default:
      return null;
  }
}

interface Arc {
  el: HTMLElement;
  art: SVGSVGElement;
  key: number;
  kind: string;
  src: Vec3;
  born: number;
  duration: number;
  strength: number;
}

function makeArc(cls: string, markup: string, viewBox: string): Arc {
  const art = svg(markup, viewBox, 'wl-arc-art');
  const el = h('div', `${cls} wl-off`, art);
  return { el, art, key: -1, kind: '', src: vec(), born: -100, duration: 1, strength: 1 };
}

export class Indicators {
  /** Center-anchored layer. */
  readonly el: HTMLElement;
  /** Full-screen tints, placed under the HUD. */
  readonly vignette: HTMLElement;
  private readonly hurtTint = h('div', 'wl-tint wl-tint-hurt');
  private readonly lowTint = h('div', 'wl-tint wl-tint-low');
  private readonly damage: Arc[] = Array.from({ length: 6 }, () => makeArc('wl-dmg', DAMAGE_ARC, '0 0 120 44'));
  private readonly sounds: Arc[] = Array.from({ length: 6 }, () => makeArc('wl-snd', STEP_ARC, '0 0 80 34'));

  constructor() {
    this.el = h('div', 'wl-center wl-indicators', ...this.sounds.map((a) => a.el), ...this.damage.map((a) => a.el));
    this.vignette = h('div', 'wl-tints', this.lowTint, this.hurtTint);
  }

  /** The arc born longest ago: the one to give up for something new. */
  private oldest(pool: Arc[]): Arc {
    return pool.reduce((o, a) => (a.born < o.born ? a : o));
  }

  private claim(pool: Arc[], key: number, now: number): Arc {
    return pool.find((a) => a.key === key && now - a.born < a.duration) ?? this.oldest(pool);
  }

  private hurt(f: HudFrame, key: number, from: Vec3, amount: number, kind: string): void {
    const arc = this.claim(this.damage, key, f.time);
    const fresh = arc.key !== key || f.time - arc.born >= arc.duration;
    arc.key = key;
    arc.kind = kind;
    arc.src = from;
    arc.born = f.time;
    arc.duration = kind === 'trip' ? 1.8 : 1.3;
    arc.strength = fresh ? amount : Math.max(arc.strength, amount);
    arc.el.dataset.kind = kind;
    setClass(arc.el, 'wl-heavy', arc.strength >= 25);
    if (!f.settings.access.reducedMotion) {
      pulse(arc.art, [{ transform: 'scale(1.18)' }, { transform: 'scale(1)' }], 140);
    }
  }

  private flashTint(f: HudFrame, kind: 'shield' | 'health', amount: number): void {
    const a = f.settings.access;
    if (!a.extraEffects || a.reducedFlash) return;
    this.hurtTint.dataset.kind = kind;
    const peak = Math.min(0.55, 0.2 + amount / 100);
    pulse(this.hurtTint, [{ opacity: peak }, { opacity: 0 }], 420);
  }

  /** Not in view, or behind cover (or, unless a cloud is what made the noise, behind a cloud). */
  private unseen(f: HudFrame, at: Vec3, throughCloud = false): boolean {
    if (Math.abs(screenBearing(f, at.x, at.z)) >= 50) return true;
    const eye = eyePos(f.me);
    return throughCloud ? !f.sim.world.lineClear(eye, at, Flag.Sight) : !sightClear(f.sim, eye, at);
  }

  private audible(f: HudFrame, source: Actor, pos: Vec3, range: number): boolean {
    if (source.squad === f.me.squad || source.appearance === 'target' || source.life === 'out') return false;
    if (distance(f.me.pos, pos) > range) return false;
    return this.unseen(f, vec(source.pos.x, source.pos.y + bodyHeight(source) * 0.65, source.pos.z));
  }

  private dress(f: HudFrame, arc: Arc, kind: ArcKind, pos: Vec3, range: number): void {
    if (arc.kind !== kind) {
      arc.kind = kind;
      arc.art.innerHTML = ART[kind];
      arc.el.dataset.kind = kind;
    }
    arc.src = clone(pos);
    arc.born = f.time;
    arc.duration = kind === 'step' ? 0.8 : kind === 'shot' || kind === 'break' ? 1 : 1.3;
    arc.strength = 1 - 0.6 * clamp01(distance(f.me.pos, pos) / range);
  }

  private sound(f: HudFrame, id: number, pos: Vec3, range: number, kind: 'step' | 'shot'): void {
    const source = f.sim.actor(id);
    if (!source || !this.audible(f, source, pos, range)) return;
    const arc = this.claim(this.sounds, id, f.time);
    const same = arc.key === id && f.time - arc.born < arc.duration;
    // Gunfire outranks the footsteps of the same player.
    if (same && arc.kind === 'shot' && kind === 'step' && f.time - arc.born < 0.4) return;
    arc.key = id;
    this.dress(f, arc, kind, pos, range);
  }

  /** Revives, gadgets, blasts, clouds and shields of other squads, heard but not seen. */
  private noise(f: HudFrame, n: Noise): void {
    if (n.squad === f.me.squad || distance(f.me.pos, n.pos) > n.range) return;
    if (!this.unseen(f, vec(n.pos.x, n.pos.y + 0.6, n.pos.z), n.kind === 'cloud')) return;
    // The same thing from the same spot (a cast and its device, a revive's start and end) keeps one
    // arc; anything else gets its own, so a blast cannot wipe out the arc for a revive.
    const arc = this.sounds.find((a) => a.kind === n.kind && f.time - a.born < a.duration && distance(a.src, n.pos) < 2.5) ?? this.oldest(this.sounds);
    arc.key = -2; // no actor's: footsteps and gunfire never take it over
    this.dress(f, arc, n.kind, n.pos, n.range);
  }

  private events(f: HudFrame): void {
    const me = f.me.id;
    const cues = f.settings.access.soundIndicators;
    for (const e of f.events) {
      if (e.t === 'hit' && e.victim === me) {
        this.flashTint(f, e.health > 0 ? 'health' : 'shield', e.amount);
        let from: Vec3 | null = null;
        const attacker = e.attacker >= 0 ? f.sim.actor(e.attacker) : undefined;
        if (e.source === 'frag') from = f.me.lastHurtFrom;
        else if (attacker && attacker.id !== me) from = attacker.pos;
        if (from && hdistance(from, f.me.pos) > MOVE.radius) {
          this.hurt(f, e.source === 'frag' ? -3 : e.attacker, clone(from), e.amount, e.health > 0 ? 'health' : 'shield');
        }
      } else if (e.t === 'guardHit' && e.victim === me && e.attacker !== null) {
        const attacker = f.sim.actor(e.attacker);
        if (attacker) this.hurt(f, attacker.id, clone(attacker.pos), e.amount, 'guard');
      } else if (e.t === 'trip' && e.squad === f.me.squad) {
        this.hurt(f, -10 - e.device, clone(e.pos), 30, 'trip');
      } else if (cues && e.t === 'footstep') {
        if (e.loud >= LOUD) this.sound(f, e.actor, e.pos, e.loud, 'step');
      } else if (cues && e.t === 'sound') {
        if (e.loud >= LOUD && LOUD_SOUNDS.has(e.kind)) this.sound(f, e.actor, e.pos, e.loud, 'step');
      } else if (cues && e.t === 'shot') {
        this.sound(f, e.actor, e.pos, GUNFIRE_RANGE, 'shot');
      } else if (cues) {
        const n = noiseOf(f.sim, e);
        if (n) this.noise(f, n);
      }
    }
  }

  private draw(f: HudFrame, arc: Arc, peak: number): void {
    const age = f.time - arc.born;
    const live = age >= 0 && age < arc.duration;
    setShown(arc.el, live);
    if (!live) return;
    const deg = Math.round(screenBearing(f, arc.src.x, arc.src.z));
    setStyle(arc.el, 'transform', `rotate(${deg}deg)`);
    const fade = 1 - clamp01((age / arc.duration - 0.45) / 0.55);
    setStyle(arc.el, 'opacity', (Math.round(fade * peak * 25) / 25).toString());
  }

  update(f: HudFrame): void {
    this.events(f);
    const soft = f.settings.access.reducedFlash ? 0.75 : 1;
    for (const a of this.damage) this.draw(f, a, soft);
    for (const a of this.sounds) this.draw(f, a, f.settings.access.soundIndicators ? 0.35 + 0.65 * a.strength : 0);
    const me = f.me;
    const low = me.life === 'alive' && f.settings.access.extraEffects ? clamp01((40 - me.health) / 35) : 0;
    setStyle(this.lowTint, 'opacity', (Math.round(low * 20) / 20).toString());
  }

  reset(): void {
    for (const a of [...this.damage, ...this.sounds]) {
      a.born = -100;
      a.key = -1;
      setShown(a.el, false);
    }
    for (const a of this.hurtTint.getAnimations()) a.cancel();
  }
}
