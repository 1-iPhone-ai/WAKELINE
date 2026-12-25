/** Short, readable squad news: marks, callouts, downs, returns and pickups. */
import { CONSUMABLES } from '../../config/tuning';
import { WEAPONS } from '../../config/weapons';
import { hdistance } from '../../core/math';
import type { GameEvent } from '../../sim/events';
import type { Item, PingMarkKind } from '../../sim/types';
import { h, pulse, setClass, svg } from '../dom';
import { crossIcon, logIcon, pingIcon, stationIcon } from '../icons';
import { panelSquad, SIGNAL_RANGE } from '../match-info';
import { whoName } from './types';
import type { HudFrame } from './types';

const PING_TEXT: Record<PingMarkKind, string> = {
  enemy: 'marked an enemy', danger: 'warns of danger', route: 'marked a route', item: 'marked supplies', door: 'marked a door',
  ally: 'marked a squadmate', regroup: 'calls a regroup', hold: 'says hold here', push: 'says push', ammo: 'needs ammo',
  defend: 'says defend this', revive: 'calls for a revive',
};

const AMMO_NAMES = { light: 'light', heavy: 'heavy', shells: 'shell' } as const;

export function itemName(item: Item): string {
  switch (item.type) {
    case 'weapon': return WEAPONS[item.weapon.id].name;
    case 'ammo': return `${item.count} ${AMMO_NAMES[item.ammo]} rounds`;
    case 'consumable': return `${CONSUMABLES[item.kind].label}${item.count > 1 ? ` ×${item.count}` : ''}`;
    case 'throwable': return item.kind === 'frag' ? 'Frag charge' : 'Sight cloud';
    case 'shield': return `Level ${Math.max(1, Math.round((item.max - 50) / 25) + 1)} shield`;
    case 'attachment': return 'Weapon attachment';
    case 'backpack': return 'Backpack';
  }
}

interface Entry {
  el: HTMLElement;
  until: number;
}

interface Line {
  text: string;
  icon?: Node;
  color?: string;
  tone?: 'bad' | 'good' | 'plain';
}

export class Feed {
  readonly el = h('ol', 'wl-feed');
  private entries: Entry[] = [];

  private push(f: HudFrame, line: Line): void {
    const icon = h('span', 'wl-feed-icon', line.icon ?? svg('<circle cx="8" cy="8" r="3" fill="currentColor"/>', '0 0 16 16'));
    const el = h('li', `wl-feed-line wl-tone-${line.tone ?? 'plain'}`, icon, h('span', '', line.text));
    if (line.color) el.style.setProperty('--squad', line.color);
    this.el.append(el);
    this.entries.push({ el, until: f.time + 5 });
    while (this.entries.length > 5) this.entries.shift()!.el.remove();
    if (!f.settings.access.reducedMotion) {
      pulse(el, [{ opacity: 0, transform: 'translateX(-1em)' }, { opacity: 1, transform: 'none' }], 160);
    }
  }

  private line(f: HudFrame, e: GameEvent): Line | null {
    const me = f.me;
    const mine = (id: number | null) => id !== null && f.sim.actor(id)?.squad === me.squad;
    /** The local player, even while the camera follows somebody else. */
    const local = (id: number) => !!f.sim.actor(id)?.human;
    const color = panelSquad(f.sim, me).style.color;
    switch (e.t) {
      case 'ping': {
        if (e.squad !== me.squad || e.author === me.id) return null;
        const mark = f.sim.pings.find((p) => p.id === e.ping);
        if (!mark) return null;
        return { text: `${whoName(f, e.author)} ${PING_TEXT[mark.kind]}`, icon: pingIcon(mark.kind), color };
      }
      case 'ack':
        if (e.squad !== me.squad || e.actor === me.id) return null;
        return { text: `${whoName(f, e.actor)}: ${e.text}`, color };
      case 'down': {
        if (local(e.victim)) return { text: e.attacker === null ? 'You went down' : `${whoName(f, e.attacker)} downed you`, icon: crossIcon(), tone: 'bad' };
        if (mine(e.victim)) return { text: `${whoName(f, e.victim)} is down`, icon: crossIcon(), tone: 'bad' };
        if (e.attacker !== me.id && mine(e.attacker)) return { text: `${whoName(f, e.attacker!)} downed ${whoName(f, e.victim)}`, tone: 'good', color };
        return null;
      }
      case 'elim': {
        if (local(e.victim)) return { text: 'You were eliminated', icon: crossIcon(), tone: 'bad' };
        if (mine(e.victim)) {
          const log = f.sim.logs.some((l) => l.actor === e.victim);
          return { text: `${whoName(f, e.victim)} was eliminated${log ? ' · recover their flight log' : ''}`, icon: log ? logIcon() : crossIcon(), tone: 'bad' };
        }
        if (e.attacker !== me.id && mine(e.attacker)) return { text: `${whoName(f, e.attacker!)} eliminated ${whoName(f, e.victim)}`, tone: 'good', color };
        // Breakwater: a loss to the salt or a third squad is news as well; the bots act on it.
        if (e.attacker !== me.id && f.sim.rules.id === 'skirmish') return { text: `${whoName(f, e.victim)} was eliminated` };
        return null;
      }
      case 'revived':
        if (!mine(e.actor)) return null;
        return { text: `${whoName(f, e.by)} revived ${local(e.actor) ? 'you' : whoName(f, e.actor)}`, tone: 'good', color };
      case 'returned':
        if (!mine(e.actor)) return null;
        return { text: local(e.actor) ? 'You are back in the fight' : `${whoName(f, e.actor)} returned to the fight`, tone: 'good', color };
      case 'logTaken':
        if (!mine(e.actor)) return null;
        return { text: `${whoName(f, e.actor)} recovered ${whoName(f, e.target)}'s flight log`, icon: logIcon(), tone: 'good', color };
      case 'station': {
        if (e.phase === 'done') return null;
        if (!mine(e.actor)) {
          const near = e.phase === 'start' && hdistance(me.pos, e.pos) <= SIGNAL_RANGE;
          return near ? { text: 'A launch station nearby is calling someone back', icon: stationIcon(), tone: 'bad' } : null;
        }
        if (e.phase === 'cancel') return { text: 'Call-back interrupted', icon: stationIcon(), tone: 'bad' };
        const log = f.sim.logs.find((l) => l.holder === e.actor);
        const target = log ? (local(log.actor) ? 'you' : whoName(f, log.actor)) : 'a squadmate';
        return { text: `${whoName(f, e.actor)} ${e.actor === me.id && f.self ? 'are' : 'is'} calling ${target} back`, icon: stationIcon(), tone: 'good', color };
      }
      case 'wakeRide': {
        if (!e.allied || e.rider === me.id) return null;
        const wake = f.sim.wakes.find((w) => w.id === e.wake);
        if (!wake || wake.creator !== me.id) return null;
        return { text: `${whoName(f, e.rider)} rode your wake`, tone: 'good', color };
      }
      case 'trip':
        return e.squad === me.squad ? { text: 'A tripline was sprung', tone: 'bad' } : null;
      case 'squadOut':
        return e.squad === me.squad ? null : { text: 'A squad is out', tone: 'plain' };
      case 'pickup':
        return e.actor === me.id && f.self ? { text: `Picked up ${itemName(e.item)}`, tone: 'plain' } : null;
      case 'zone':
        return { text: e.phase === 0 ? 'The salt front is closing in' : 'New safe circle marked', tone: 'bad' };
      case 'recovered':
        return e.actor === me.id && f.self ? { text: 'Pulled back from the drop', tone: 'bad' } : null;
      default:
        return null;
    }
  }

  update(f: HudFrame): void {
    for (const e of f.events) {
      const line = this.line(f, e);
      if (line) this.push(f, line);
    }
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const entry = this.entries[i]!;
      setClass(entry.el, 'wl-fading', entry.until - f.time < 0.5);
      if (f.time >= entry.until) {
        entry.el.remove();
        this.entries.splice(i, 1);
      }
    }
  }

  reset(): void {
    for (const e of this.entries) e.el.remove();
    this.entries = [];
  }
}
