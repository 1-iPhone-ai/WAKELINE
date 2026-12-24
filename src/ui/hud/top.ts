/** Compass with squad marks, the mode's headline and banner, the salt front and squads left. */
import { hdistance } from '../../core/math';
import { outsideZone } from '../../sim/zone';
import type { PingMark } from '../../sim/types';
import { clock, h, pulse, setClass, setShown, setStyle, setText, svg } from '../dom';
import { RichText } from '../glyphs';
import { arrowIcon, crossIcon, landingIcon, logIcon, pingIcon, stationIcon } from '../icons';
import { panelSquad, zoneStatus } from '../match-info';
import type { Objective } from '../match-info';
import { screenBearing } from './types';
import type { HudFrame } from './types';

/** Compass width and scale in ems: 150 degrees across. */
const WIDTH = 36;
const EM_PER_DEG = WIDTH / 150;
const DIRECTIONS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const OBJECTIVE_ICONS: Record<Objective['kind'], () => SVGSVGElement> = { log: logIcon, station: stationIcon, signal: stationIcon, landing: landingIcon };

interface Mark {
  el: HTMLElement;
  seen: boolean;
}

export class Compass {
  readonly el: HTMLElement;
  private readonly strip = h('div', 'wl-compass-strip');
  private readonly marks = h('div', 'wl-compass-marks');
  private readonly heading = h('span', 'wl-compass-heading');
  private readonly pool = new Map<string, Mark>();
  private lastHeading = -1;

  constructor() {
    for (let deg = -90; deg <= 450; deg += 15) {
      const norm = ((deg % 360) + 360) % 360;
      const cardinal = norm % 45 === 0;
      const tick = h('span', cardinal ? 'wl-tick wl-major' : 'wl-tick', cardinal ? DIRECTIONS[norm / 45]! : '');
      if (norm % 90 === 0) tick.classList.add('wl-cardinal');
      tick.style.left = `${((deg + 90) * EM_PER_DEG).toFixed(3)}em`;
      this.strip.append(tick);
    }
    this.el = h('div', 'wl-compass', h('div', 'wl-compass-window', this.strip, this.marks), h('span', 'wl-compass-notch'), this.heading);
  }

  private mark(key: string, make: () => Node, cls: string): Mark {
    let m = this.pool.get(key);
    if (!m) {
      m = { el: h('span', `wl-cmark ${cls}`, make()), seen: true };
      this.pool.set(key, m);
      this.marks.append(m.el);
    }
    m.seen = true;
    return m;
  }

  private place(f: HudFrame, m: Mark, x: number, z: number): void {
    const delta = screenBearing(f, x, z);
    const limit = 74;
    const clamped = Math.max(-limit, Math.min(limit, delta));
    setStyle(m.el, 'left', `${(WIDTH / 2 + Math.round(clamped * 2) / 2 * EM_PER_DEG).toFixed(2)}em`);
    setClass(m.el, 'wl-edge', clamped !== delta);
  }

  update(f: HudFrame): void {
    const heading = ((((-f.view.yaw * 180) / Math.PI) % 360) + 360) % 360;
    const q = Math.round(heading * 4) / 4;
    if (q !== this.lastHeading) {
      this.lastHeading = q;
      setStyle(this.strip, 'transform', `translateX(${(WIDTH / 2 - (q + 90) * EM_PER_DEG).toFixed(3)}em)`);
      setText(this.heading, String(Math.round(q) % 360));
    }
    for (const m of this.pool.values()) m.seen = false;
    for (const p of f.sim.pings) {
      if (p.squad !== f.me.squad) continue;
      this.place(f, this.pingMark(p), p.pos.x, p.pos.z);
    }
    const { color } = panelSquad(f.sim, f.me).style;
    for (const a of f.sim.actors) {
      if (a.squad !== f.me.squad || a.id === f.me.id || a.life === 'out') continue;
      const downed = a.life === 'downed';
      const m = this.mark(`a${a.id}:${downed ? 'd' : 'a'}`, () => (downed ? crossIcon() : h('i')), downed ? 'wl-cmark-down' : 'wl-cmark-ally');
      setStyle(m.el, '--squad', color);
      this.place(f, m, a.pos.x, a.pos.z);
    }
    for (const o of f.objectives) {
      const m = this.mark(o.key, () => OBJECTIVE_ICONS[o.kind](), `wl-cmark-obj wl-obj-${o.kind}`);
      this.place(f, m, o.pos.x, o.pos.z);
    }
    for (const [key, m] of this.pool) {
      if (!m.seen) {
        m.el.remove();
        this.pool.delete(key);
      }
    }
  }

  private pingMark(p: PingMark): Mark {
    return this.mark(`p${p.id}`, () => pingIcon(p.kind), `wl-cmark-ping wl-kind-${p.kind}`);
  }

  reset(): void {
    for (const m of this.pool.values()) m.el.remove();
    this.pool.clear();
    this.lastHeading = -1;
  }
}

/** Mode headline, timer, objective, side lines and the big banner. */
export class ModeText {
  readonly el: HTMLElement;
  readonly banner: HTMLElement;
  readonly lines: HTMLElement;
  private readonly headline = new RichText(h('span', 'wl-headline'));
  private readonly timer = h('span', 'wl-timer');
  private readonly objective = new RichText(h('div', 'wl-objective'));
  private readonly bannerText = new RichText(h('div', 'wl-banner-text'));
  private readonly zone = h('div', 'wl-zone');
  private readonly zoneLabel = h('span');
  private readonly zoneTime = h('span', 'wl-zone-time');
  private lineItems: RichText[] = [];
  private shownBanner = '';

  constructor() {
    this.zone.append(svg('<circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-dasharray="5 3"/>', '0 0 20 20', 'wl-zone-icon'), this.zoneLabel, this.zoneTime);
    this.el = h('div', 'wl-mode-text', h('div', 'wl-headline-row', this.headline.el, this.timer), this.zone, this.objective.el);
    this.banner = h('div', 'wl-banner wl-off', this.bannerText.el);
    this.banner.setAttribute('role', 'status');
    this.lines = h('ul', 'wl-lines');
  }

  private updateZone(f: HudFrame, countdown: number | undefined): void {
    const z = zoneStatus(f.sim.zone, f.sim.time);
    // Before the first circle is marked there is still a time to plan around.
    const label = z?.label ?? (countdown !== undefined ? 'Salt front closes in' : '');
    const seconds = z?.seconds ?? countdown;
    setShown(this.zone, !!label);
    setText(this.zoneLabel, label);
    setText(this.zoneTime, seconds !== undefined ? clock(seconds) : '');
    setClass(this.zone, 'wl-closing', !!z?.closing);
  }

  update(f: HudFrame): void {
    const hud = f.hud;
    const headline = hud?.headline ?? '';
    this.headline.set(headline, f.glyphs);
    // In Trios the mode's timer is the salt front's own countdown: shown once, on the front's line.
    const front = f.sim.rules.id === 'trios';
    const timer = front ? undefined : hud?.timer;
    setText(this.timer, timer === undefined ? '' : clock(timer));
    setShown(this.timer, timer !== undefined);
    setClass(this.timer, 'wl-urgent', timer !== undefined && timer <= 10);
    this.objective.set(hud?.objective ?? '', f.glyphs);
    setShown(this.objective.el, !!hud?.objective);
    this.updateZone(f, front ? hud?.timer : undefined);

    const banner = hud?.banner ?? '';
    setShown(this.banner, !!banner);
    if (banner !== this.shownBanner) {
      this.shownBanner = banner;
      if (banner) {
        this.bannerText.set(banner, f.glyphs);
        if (!f.settings.access.reducedMotion) {
          pulse(this.bannerText.el, [{ opacity: 0, transform: 'scale(1.12)', letterSpacing: '0.3em' }, { opacity: 1, transform: 'none' }], 260);
        }
      }
    } else if (banner) this.bannerText.set(banner, f.glyphs);

    // While dropping, the drop panel carries these prompts.
    const lines = f.self && f.me.dive ? [] : hud?.lines ?? [];
    while (this.lineItems.length < lines.length) {
      const item = new RichText(h('li'));
      this.lineItems.push(item);
      this.lines.append(item.el);
    }
    this.lineItems.forEach((item, i) => {
      setShown(item.el, i < lines.length);
      if (i < lines.length) item.set(lines[i]!, f.glyphs);
    });
    setShown(this.lines, lines.length > 0);
  }

  reset(): void {
    this.shownBanner = '';
  }
}

export class SquadsLeft {
  readonly el: HTMLElement;
  private readonly count = h('b');
  private readonly label = h('span', '', 'squads left');

  constructor() {
    this.el = h('div', 'wl-squads-left', this.count, this.label);
  }

  update(f: HudFrame): void {
    const range = f.sim.rules.id === 'range';
    let n = f.hud?.squadsLeft;
    if (n === undefined) {
      const seen = new Set<number>();
      let total = 0;
      for (const a of f.sim.actors) {
        total = Math.max(total, a.squad + 1);
        if (a.life !== 'out') seen.add(a.squad);
      }
      n = total > 1 ? seen.size : undefined;
    }
    setShown(this.el, !range && n !== undefined);
    if (n !== undefined) {
      setText(this.count, String(n));
      setText(this.label, n === 1 ? 'squad left' : 'squads left');
    }
  }
}

/** Warning shown when you are outside the safe circle, pointing back inside. */
export class OutsideWarning {
  readonly el: HTMLElement;
  readonly tint = h('div', 'wl-tint wl-tint-salt wl-off');
  private readonly arrow = h('span', 'wl-outside-arrow', arrowIcon());
  private readonly dist = h('span', 'wl-outside-dist');

  constructor() {
    this.el = h('div', 'wl-outside wl-off', this.arrow, h('span', 'wl-outside-label', 'Outside the salt front'), this.dist);
    this.el.setAttribute('role', 'alert');
  }

  update(f: HudFrame): void {
    const z = f.sim.zone;
    const active = !!z?.active && f.me.life !== 'out' && (z.dps > 0 || f.sim.time >= z.shrinkStart);
    const out = active ? outsideZone(z!, f.me.pos.x, f.me.pos.z) : 0;
    const show = out > 0;
    setShown(this.el, show);
    setShown(this.tint, show);
    if (!show) return;
    const center = { x: z!.current.x, y: f.me.pos.y, z: z!.current.z };
    setText(this.dist, `${Math.max(1, Math.round(Math.min(out, hdistance(f.me.pos, center))))} m to safety`);
    setStyle(this.arrow, 'transform', `rotate(${Math.round(screenBearing(f, center.x, center.z))}deg)`);
    setClass(this.el, 'wl-pulse', !f.settings.access.reducedFlash && !f.settings.access.reducedMotion);
  }
}
