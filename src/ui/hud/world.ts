/**
 * Things pinned to the world: your squad's marks, squadmate tags and damage numbers. Marks and
 * squadmates show through cover (your squad knows them); enemies are never outlined, and damage
 * numbers stay where the hit landed rather than following anyone.
 */
import type { GameRenderer } from '../../app/contracts';
import { SQUAD } from '../../config/tuning';
import type { Vec3 } from '../../core/math';
import { clone, distance } from '../../core/math';
import { wakeReadings } from '../../sim/abilities';
import type { WakeReading } from '../../sim/abilities';
import { bodyHeight } from '../../sim/actor';
import type { Actor, PingMark, PingMarkKind } from '../../sim/types';
import { clamp01, h, pulse, setClass, setShown, setStyle, setText } from '../dom';
import { crossIcon, landingIcon, logIcon, pingIcon, stationIcon } from '../icons';
import { panelSquad } from '../match-info';
import type { Objective } from '../match-info';
import { actorName, screenBearing } from './types';
import type { HudFrame } from './types';

const HEIGHT: Record<PingMarkKind, number> = {
  enemy: 2.15, danger: 2.15, ally: 2.2, revive: 1.2, regroup: 2.2, hold: 1.6, push: 1.6, ammo: 2.2, defend: 1.6,
  route: 0.35, item: 0.7, door: 0.6,
};

/** Pixel position for a world point, pinned to a ring near the screen edge when out of view. */
function place(f: HudFrame, renderer: GameRenderer, x: number, y: number, z: number, out: { x: number; y: number; off: boolean }): void {
  const p = renderer.project(x, y, z);
  const mx = f.width * 0.05;
  const my = f.height * 0.09;
  if (!p.behind && p.x >= mx && p.x <= f.width - mx && p.y >= my && p.y <= f.height - my) {
    out.x = p.x;
    out.y = p.y;
    out.off = false;
    return;
  }
  const bearing = (screenBearing(f, x, z) * Math.PI) / 180;
  let dx = Math.sin(bearing);
  let dy = -Math.cos(bearing);
  // Points straight ahead but above or below the view go to the top or bottom.
  if (!p.behind && Math.abs(dx) < 0.5 && dy < 0) dy = p.y > f.height / 2 ? 1 : -1;
  const len = Math.hypot(dx, dy) || 1;
  dx /= len;
  dy /= len;
  out.x = f.width / 2 + dx * f.width * 0.4;
  out.y = f.height / 2 + dy * f.height * 0.29;
  out.off = true;
}

interface Mark {
  el: HTMLElement;
  dist: HTMLElement;
  note: HTMLElement;
  seen: boolean;
  x: number;
  y: number;
}

const OBJECTIVE_ICONS: Record<Objective['kind'], () => SVGSVGElement> = { log: logIcon, station: stationIcon, signal: stationIcon, landing: landingIcon };
/** Marker height above the thing itself. */
const OBJECTIVE_HEIGHT: Record<Objective['kind'], number> = { log: 0.9, station: 2.8, signal: 2.8, landing: 1.5 };

const spot = { x: 0, y: 0, off: false };

function move(el: HTMLElement, x: number, y: number): void {
  setStyle(el, 'transform', `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`);
}

export class WorldMarks {
  readonly el = h('div', 'wl-world');
  private readonly pings = new Map<number, Mark>();
  private readonly mates = new Map<string, Mark>();
  private readonly goals = new Map<string, Mark>();
  private readonly wakeTags: Mark[] = [];
  private readings: WakeReading[] = [];
  private readingsAt = -1;

  private make(cls: string, icon: Node): Mark {
    const dist = h('span', 'wl-mk-dist');
    const note = h('span', 'wl-mk-note');
    const body = h('div', 'wl-mk-body', h('span', 'wl-mk-icon', icon), dist, note);
    const el = h('div', `wl-mk ${cls}`, body);
    this.el.append(el);
    return { el, dist, note, seen: true, x: 0, y: 0 };
  }

  private noteFor(f: HudFrame, p: PingMark): string {
    let latest = f.sim.time - 4;
    let text = '';
    for (const k of p.acks) {
      if (k.at >= latest) {
        latest = k.at;
        text = `${actorName(f.sim, k.actor)}: ${k.text}`;
      }
    }
    if (text) return text;
    if (p.lastKnown) return 'last seen';
    // Who placed it is useful for the first moments only.
    return p.author !== f.me.id && f.sim.time - p.born < 2.5 ? actorName(f.sim, p.author) : '';
  }

  private updatePings(f: HudFrame, renderer: GameRenderer): void {
    for (const m of this.pings.values()) m.seen = false;
    for (const p of f.sim.pings) {
      if (p.squad !== f.me.squad) continue;
      // A downed squadmate already has a tag of their own.
      if (p.kind === 'revive' && p.target !== null && p.target !== f.me.id && f.sim.actor(p.target)?.life === 'downed') continue;
      let m = this.pings.get(p.id);
      if (!m) {
        m = this.make(`wl-ping wl-kind-${p.kind}`, pingIcon(p.kind));
        this.pings.set(p.id, m);
        if (!f.settings.access.reducedMotion) {
          pulse(m.el.firstElementChild as HTMLElement, [{ transform: 'translate(-50%, -100%) scale(1.8)', opacity: 0 }, { transform: 'translate(-50%, -100%) scale(1)', opacity: 1 }], 180);
        }
      }
      m.seen = true;
      place(f, renderer, p.pos.x, p.pos.y + HEIGHT[p.kind], p.pos.z, spot);
      move(m.el, spot.x, spot.y);
      setClass(m.el, 'wl-offscreen', spot.off);
      setClass(m.el, 'wl-lastknown', p.lastKnown);
      setClass(m.el, 'wl-fading', p.until - f.sim.time < 1.5);
      setText(m.dist, `${Math.round(distance(f.me.pos, p.pos))}m`);
      setText(m.note, this.noteFor(f, p));
    }
    for (const [id, m] of this.pings) {
      if (!m.seen) {
        m.el.remove();
        this.pings.delete(id);
      }
    }
  }

  private mateMark(a: Actor): Mark {
    const downed = a.life === 'downed';
    const key = `${a.id}:${downed ? 'd' : 'a'}`;
    let m = this.mates.get(key);
    if (!m) {
      m = this.make(downed ? 'wl-mate-down' : 'wl-mate-tag', downed ? h('span', 'wl-ring', crossIcon()) : h('i'));
      this.mates.set(key, m);
    }
    return m;
  }

  private updateMates(f: HudFrame, renderer: GameRenderer): void {
    for (const m of this.mates.values()) m.seen = false;
    const alpha = f.view.alpha;
    const { mine, style } = panelSquad(f.sim, f.me);
    for (const a of f.sim.actors) {
      if (a.squad !== f.me.squad || a.id === f.me.id || a.life === 'out') continue;
      const m = this.mateMark(a);
      m.seen = true;
      setClass(m.el, 'wl-watched', !mine);
      if (!mine) setStyle(m.el, '--squad', style.color);
      const x = a.prevPos.x + (a.pos.x - a.prevPos.x) * alpha;
      const y = a.prevPos.y + (a.pos.y - a.prevPos.y) * alpha;
      const z = a.prevPos.z + (a.pos.z - a.prevPos.z) * alpha;
      const downed = a.life === 'downed';
      // Downed tags sit on the body so they stay put when you look down to help.
      place(f, renderer, x, y + bodyHeight(a) + (downed ? 0.1 : 0.3), z, spot);
      const d = distance(f.me.pos, a.pos);
      // Live squadmates only need a tag when they are in view and not right beside you.
      const show = downed || (!spot.off && d > 4);
      setShown(m.el, show);
      if (!show) continue;
      move(m.el, spot.x, spot.y);
      setClass(m.el, 'wl-offscreen', spot.off);
      if (downed) {
        setText(m.dist, `${Math.round(d)}m`);
        setText(m.note, a.revivedBy !== null ? 'being revived' : a.name);
        setStyle(m.el, '--p', (Math.round(clamp01((a.down?.bleed ?? 0) / SQUAD.bleedTime) * 50) / 50).toString());
      } else {
        setText(m.note, a.name);
        setText(m.dist, d > 25 ? `${Math.round(d)}m` : '');
      }
    }
    for (const [key, m] of this.mates) {
      if (!m.seen) {
        m.el.remove();
        this.mates.delete(key);
      }
    }
  }

  /** Gauge passive: rough age and rider count of the wakes you can see. */
  private updateReadings(f: HudFrame, renderer: GameRenderer): void {
    if (!f.self || f.me.specialist !== 'gauge' || f.me.life !== 'alive') this.readings.length = 0;
    else if (f.time - this.readingsAt >= 0.25) {
      // Line-of-sight checks, so only a few times a second.
      this.readingsAt = f.time;
      this.readings = wakeReadings(f.sim, f.me);
    }
    while (this.wakeTags.length < this.readings.length) this.wakeTags.push(this.make('wl-reading', h('i')));
    for (let i = 0; i < this.wakeTags.length; i++) {
      const m = this.wakeTags[i]!;
      const r = this.readings[i];
      const p = r ? renderer.project(r.pos.x, r.pos.y, r.pos.z) : null;
      const show = !!p && !p.behind && p.x > 0 && p.y > 0 && p.x < f.width && p.y < f.height;
      setShown(m.el, show);
      if (!show) continue;
      move(m.el, p.x, p.y);
      setText(m.dist, `~${r!.age}s`);
      setText(m.note, r!.riders === 1 ? '1 rider' : `${r!.riders} riders`);
    }
  }

  private updateObjectives(f: HudFrame, renderer: GameRenderer): void {
    for (const m of this.goals.values()) m.seen = false;
    for (const o of f.objectives) {
      let m = this.goals.get(o.key);
      if (!m) {
        m = this.make(`wl-obj wl-obj-${o.kind}`, OBJECTIVE_ICONS[o.kind]());
        this.goals.set(o.key, m);
      }
      m.seen = true;
      place(f, renderer, o.pos.x, o.pos.y + OBJECTIVE_HEIGHT[o.kind], o.pos.z, spot);
      move(m.el, spot.x, spot.y);
      setClass(m.el, 'wl-offscreen', spot.off);
      setText(m.dist, `${Math.round(Math.hypot(o.pos.x - f.me.pos.x, o.pos.z - f.me.pos.z))}m`);
      setText(m.note, o.note);
    }
    for (const [key, m] of this.goals) {
      if (!m.seen) {
        m.el.remove();
        this.goals.delete(key);
      }
    }
  }

  update(f: HudFrame, renderer: GameRenderer): void {
    this.updatePings(f, renderer);
    this.updateMates(f, renderer);
    this.updateObjectives(f, renderer);
    this.updateReadings(f, renderer);
  }

  reset(): void {
    this.el.textContent = '';
    this.pings.clear();
    this.mates.clear();
    this.goals.clear();
    this.wakeTags.length = 0;
    this.readings = [];
    this.readingsAt = -1;
  }
}

interface Stack {
  el: HTMLElement;
  value: HTMLElement;
  victim: number;
  pos: Vec3;
  total: number;
  born: number;
  until: number;
}

const HOLD = 1.1;

export class DamageNumbers {
  readonly el = h('div', 'wl-numbers');
  private stacks: Stack[] = [];

  private claim(f: HudFrame, victim: number): Stack {
    let s = this.stacks.find((x) => x.victim === victim && f.time < x.until);
    if (s) return s;
    s = this.stacks.find((x) => f.time >= x.until);
    if (!s && this.stacks.length >= 8) s = this.stacks.reduce((a, b) => (a.until < b.until ? a : b));
    if (!s) {
      const value = h('span', 'wl-dmg-value');
      const el = h('div', 'wl-dmg-num wl-off', value);
      this.el.append(el);
      s = { el, value, victim, pos: { x: 0, y: 0, z: 0 }, total: 0, born: 0, until: 0 };
      this.stacks.push(s);
    }
    s.victim = victim;
    s.total = 0;
    s.born = f.time;
    return s;
  }

  update(f: HudFrame, renderer: GameRenderer): void {
    const on = f.settings.access.damageNumbers && f.self;
    if (on) {
      for (const e of f.events) {
        if (e.t !== 'hit' || e.attacker !== f.me.id || e.victim === f.me.id) continue;
        const s = this.claim(f, e.victim);
        s.total += e.amount;
        s.pos = clone(e.pos);
        s.until = f.time + HOLD;
        s.el.dataset.kind = e.part === 'head' ? 'head' : e.health > 0 ? 'flesh' : 'shield';
        setText(s.value, String(Math.max(1, Math.round(s.total))));
        if (!f.settings.access.reducedMotion) pulse(s.value, [{ transform: 'scale(1.45)' }, { transform: 'scale(1)' }], 110);
      }
    }
    for (const s of this.stacks) {
      const live = on && f.time < s.until;
      if (!live) {
        setShown(s.el, false);
        continue;
      }
      const p = renderer.project(s.pos.x, s.pos.y + 0.3, s.pos.z);
      const show = !p.behind && p.x > 0 && p.y > 0 && p.x < f.width && p.y < f.height;
      setShown(s.el, show);
      if (!show) continue;
      const scale = f.settings.access.uiScale;
      const rise = f.settings.access.reducedMotion ? 0 : Math.min(18, (f.time - s.born) * 14);
      move(s.el, p.x + 26 * scale, p.y - (22 + rise) * scale);
      setStyle(s.el, 'opacity', (Math.round(clamp01((s.until - f.time) / 0.3) * 20) / 20).toString());
    }
  }

  reset(): void {
    for (const s of this.stacks) {
      s.until = 0;
      setShown(s.el, false);
    }
  }
}
