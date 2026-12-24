/**
 * Directional feedback around the reticle: where damage came from, and (when enabled) arcs
 * toward loud footsteps and gunfire you cannot see. Also the hurt and low-health tints.
 */
import { MOVE } from '../../config/tuning';
import type { Vec3 } from '../../core/math';
import { clone, distance, hdistance, vec } from '../../core/math';
import { bodyHeight, eyePos } from '../../sim/actor';
import { sightClear } from '../../sim/combat/vision';
import type { Actor } from '../../sim/types';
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
  private readonly sounds: Arc[] = Array.from({ length: 5 }, () => makeArc('wl-snd', STEP_ARC, '0 0 80 34'));

  constructor() {
    this.el = h('div', 'wl-center wl-indicators', ...this.sounds.map((a) => a.el), ...this.damage.map((a) => a.el));
    this.vignette = h('div', 'wl-tints', this.lowTint, this.hurtTint);
  }

  private claim(pool: Arc[], key: number, now: number): Arc {
    let oldest = pool[0]!;
    for (const a of pool) {
      if (a.key === key && now - a.born < a.duration) return a;
      if (a.born < oldest.born) oldest = a;
    }
    return oldest;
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

  private audible(f: HudFrame, source: Actor, pos: Vec3, range: number): boolean {
    if (source.squad === f.me.squad || source.appearance === 'target' || source.life === 'out') return false;
    if (distance(f.me.pos, pos) > range) return false;
    // "Unseen": not in view, or behind cover or cloud.
    const chest = vec(source.pos.x, source.pos.y + bodyHeight(source) * 0.65, source.pos.z);
    const eye = eyePos(f.me);
    const ahead = Math.abs(screenBearing(f, chest.x, chest.z)) < 50;
    return !ahead || !sightClear(f.sim, eye, chest);
  }

  private sound(f: HudFrame, id: number, pos: Vec3, range: number, kind: 'step' | 'shot'): void {
    const source = f.sim.actor(id);
    if (!source || !this.audible(f, source, pos, range)) return;
    const arc = this.claim(this.sounds, id, f.time);
    const same = arc.key === id && f.time - arc.born < arc.duration;
    // Gunfire outranks the footsteps of the same player.
    if (same && arc.kind === 'shot' && kind === 'step' && f.time - arc.born < 0.4) return;
    arc.key = id;
    if (arc.kind !== kind) {
      arc.kind = kind;
      arc.art.innerHTML = kind === 'shot' ? SHOT_ARC : STEP_ARC;
      arc.el.dataset.kind = kind;
    }
    arc.src = clone(pos);
    arc.born = f.time;
    arc.duration = kind === 'shot' ? 1.0 : 0.8;
    arc.strength = 1 - 0.6 * clamp01(distance(f.me.pos, pos) / range);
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
