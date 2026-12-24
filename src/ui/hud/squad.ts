/** Squadmates: vitals, where they are, bleed timer, revive progress and what they said. */
import { SPECIALISTS } from '../../config/specialists';
import type { SquadStyle } from '../../config/teams';
import { SQUAD, VITALS } from '../../config/tuning';
import { hdistance } from '../../core/math';
import type { Actor } from '../../sim/types';
import { clamp01, clock, h, setClass, setShown, setStyle, setText } from '../dom';
import { arrowIcon, patternBadge, specialistIcon } from '../icons';
import { callBacks, panelSquad } from '../match-info';
import { SegBar } from './status';
import { actorName, screenBearing } from './types';
import type { HudFrame } from './types';

interface Row {
  id: number;
  el: HTMLElement;
  name: HTMLElement;
  arrow: HTMLElement;
  dist: HTMLElement;
  where: HTMLElement;
  shield: SegBar;
  health: SegBar;
  status: HTMLElement;
  bleed: HTMLElement;
  bleedFill: HTMLElement;
  revive: HTMLElement;
  reviveFill: HTMLElement;
}

/** Latest acknowledgement this actor gave recently, or ''. */
function recentAck(f: HudFrame, id: number): string {
  let text = '';
  let at = f.sim.time - 5;
  for (const p of f.sim.pings) {
    if (p.squad !== f.me.squad) continue;
    for (const k of p.acks) {
      if (k.actor === id && k.at >= at) {
        at = k.at;
        text = k.text;
      }
    }
  }
  return text;
}

/** Where an eliminated squadmate's hopes of coming back stand. */
function outStatus(f: HudFrame, m: Actor): { status: string; tone: string } {
  const out = { status: 'Out', tone: 'out' };
  const log = f.sim.logs.find((l) => l.actor === m.id);
  if (!log) return out;
  const call = callBacks(f.sim).find((c) => c.target.id === m.id);
  if (call) return { status: `Being called back · ${Math.ceil(call.remaining)}s`, tone: 'revive' };
  if (log.holder === null) return { status: `Out · log on the ground ${clock(log.expiresAt - f.sim.time)}`, tone: 'down' };
  // While spectating, the fallen squadmate on this panel can be the local player.
  const whose = m.human ? 'your' : 'their';
  return { status: log.holder === f.me.id && f.self ? `Out · you have ${whose} log` : `Out · ${actorName(f.sim, log.holder)} has ${whose} log`, tone: 'ack' };
}

export class SquadPanel {
  readonly el = h('div', 'wl-squad');
  private rows: Row[] = [];
  private ids = '';

  private build(mates: Actor[], other: SquadStyle | null): void {
    this.el.textContent = '';
    setClass(this.el, 'wl-watched', !!other);
    if (other) {
      // Another squad: say whose it is, in their colour and pattern, above their names.
      this.el.style.setProperty('--squad', other.color);
      this.el.append(h('div', 'wl-squad-head', patternBadge(other.pattern), h('span', '', `Watching ${other.name}`)));
    }
    this.rows = mates.map((m) => {
      const spec = SPECIALISTS[m.specialist];
      const name = h('span', 'wl-mate-name', m.name);
      const arrow = h('span', 'wl-mate-arrow', arrowIcon());
      const dist = h('span', 'wl-mate-dist');
      const where = h('span', 'wl-mate-where', arrow, dist);
      const shield = new SegBar('wl-shieldbar');
      const health = new SegBar('wl-healthbar');
      const status = h('span', 'wl-mate-status');
      const bleedFill = h('i');
      const bleed = h('div', 'wl-bleedbar', bleedFill);
      const reviveFill = h('i');
      const revive = h('div', 'wl-revivebar', reviveFill);
      const icon = h('span', 'wl-mate-icon', specialistIcon(m.specialist));
      icon.title = `${spec.name} · ${spec.title}`;
      const el = h(
        'div',
        'wl-mate',
        h('div', 'wl-mate-head', icon, name, h('span', 'wl-mate-spec', spec.name), where),
        h('div', 'wl-mate-bars', shield.el, health.el),
        bleed,
        revive,
        status,
      );
      el.style.setProperty('--spec', spec.accent);
      this.el.append(el);
      return { id: m.id, el, name, arrow, dist, where, shield, health, status, bleed, bleedFill, revive, reviveFill };
    });
  }

  update(f: HudFrame): void {
    const { mine, style } = panelSquad(f.sim, f.me);
    let ids = `${f.me.id}:${mine ? '' : style.name}:`;
    const mates: Actor[] = [];
    for (const a of f.sim.actors) {
      if (a.squad === f.me.squad && a.id !== f.me.id) {
        mates.push(a);
        ids += `${a.id},`;
      }
    }
    if (ids !== this.ids) {
      this.ids = ids;
      this.build(mates, mine ? null : style);
    }
    // Spool reads bleed time to the second; everyone else gets the draining bar.
    const exact = f.me.specialist === 'spool';
    for (let i = 0; i < this.rows.length; i++) {
      const row = this.rows[i]!;
      const m = mates[i]!;
      if (row.el.dataset.life !== m.life) row.el.dataset.life = m.life;
      const out = m.life === 'out';
      setShown(row.where, !out);
      if (!out) {
        setText(row.dist, `${Math.round(hdistance(f.me.pos, m.pos))}m`);
        setStyle(row.arrow, 'transform', `rotate(${Math.round(screenBearing(f, m.pos.x, m.pos.z) / 4) * 4}deg)`);
      }
      row.shield.set(m.shield, m.maxShield, f.dt);
      row.health.set(m.health, VITALS.health, f.dt);

      const downed = m.life === 'downed' && !!m.down;
      const reviver = downed && m.revivedBy !== null ? f.sim.actor(m.revivedBy) : undefined;
      const progress = reviver?.interaction ? reviver.interaction.progress / Math.max(0.01, reviver.interaction.duration) : 0;
      setShown(row.bleed, downed);
      setShown(row.revive, !!reviver);
      let status = '';
      let tone = '';
      if (out) {
        ({ status, tone } = outStatus(f, m));
      } else if (m.dive) {
        status = m.dive.phase === 'rail' ? 'On the rail' : 'Dropping';
        tone = 'ack';
      } else if (downed) {
        const left = m.down!.bleed;
        setStyle(row.bleedFill, 'transform', `scaleX(${clamp01(left / SQUAD.bleedTime).toFixed(3)})`);
        setClass(row.el, 'wl-urgent', left < 8);
        if (reviver) {
          setStyle(row.reviveFill, 'transform', `scaleX(${clamp01(progress).toFixed(3)})`);
          status = reviver.id === f.me.id && f.self ? 'You are reviving' : `${actorName(f.sim, reviver.id)} is reviving`;
          tone = 'revive';
        } else {
          status = exact ? `Down · ${Math.ceil(left)}s` : left < 8 ? 'Down · bleeding out' : 'Down';
          tone = 'down';
        }
      } else if (m.interaction?.kind === 'revive') {
        status = `Reviving ${actorName(f.sim, m.interaction.targetId)}`;
        tone = 'revive';
      } else {
        status = recentAck(f, m.id);
        tone = status ? 'ack' : '';
        if (!status && m.heal) {
          status = 'Healing';
          tone = 'ack';
        }
      }
      if (!downed) setClass(row.el, 'wl-urgent', false);
      setText(row.status, status);
      setShown(row.status, !!status);
      if (row.status.dataset.tone !== tone) row.status.dataset.tone = tone;
    }
  }

  reset(): void {
    this.ids = '';
  }
}
