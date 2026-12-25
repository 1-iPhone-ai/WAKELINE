/** Downed card, selection wheel, spectator and pointer hints, stats and the developer overlay. */
import type { BotDebug, GameRenderer, InputSystem, RadialState } from '../../app/contracts';
import { squadStyle } from '../../config/teams';
import { SQUAD } from '../../config/tuning';
import type { ConsumableKind } from '../../config/tuning';
import type { PingMarkKind } from '../../sim/types';
import { clamp01, h, setClass, setShown, setStyle, setText, svg } from '../dom';
import { codeLabel, keycap, RichText } from '../glyphs';
import { itemIcon, pingIcon } from '../icons';
import { namedSquad } from '../match-info';
import { actorName } from './types';
import type { HudFrame } from './types';

export class DownedOverlay {
  readonly el: HTMLElement;
  private readonly bleed = h('b', 'wl-down-seconds');
  private readonly bleedFill = h('i');
  private readonly guardFill = h('i');
  private readonly guardNum = h('span', 'wl-num');
  private readonly guardHint = new RichText(h('p', 'wl-down-hint'));
  private readonly callHint = new RichText(h('p', 'wl-down-hint'));
  private readonly revive = h('div', 'wl-down-revive');
  private readonly reviveText = h('span');
  private readonly reviveFill = h('i');
  private readonly guardRow: HTMLElement;

  constructor() {
    this.revive.append(this.reviveText, h('div', 'wl-down-bar wl-good', this.reviveFill));
    this.guardRow = h('div', 'wl-down-guard', h('span', 'wl-down-label', 'Guard'), h('div', 'wl-down-bar wl-guard', this.guardFill), this.guardNum);
    const card = h(
      'div',
      'wl-down-card',
      h('h2', '', 'You are down'),
      h('p', 'wl-down-time', this.bleed, ' s before you bleed out'),
      h('div', 'wl-down-bar wl-bleed', this.bleedFill),
      this.guardRow,
      this.guardHint.el,
      this.callHint.el,
      this.revive,
    );
    this.el = h('div', 'wl-downed-overlay wl-off', h('div', 'wl-down-vignette'), card);
    this.el.setAttribute('role', 'status');
  }

  update(f: HudFrame): void {
    const me = f.me;
    const down = f.self && me.life === 'downed' ? me.down : null;
    setShown(this.el, !!down);
    if (!down) return;
    setText(this.bleed, String(Math.ceil(down.bleed)));
    setStyle(this.bleedFill, 'transform', `scaleX(${clamp01(down.bleed / SQUAD.bleedTime).toFixed(3)})`);
    setClass(this.el, 'wl-urgent', down.bleed < 8);
    setStyle(this.guardFill, 'transform', `scaleX(${clamp01(down.guard / SQUAD.guardPool).toFixed(3)})`);
    setText(this.guardNum, String(Math.ceil(down.guard)));
    setClass(this.guardRow, 'wl-raised', down.guardUp);
    setClass(this.guardRow, 'wl-spent', down.guard <= 0);
    this.guardHint.set(
      down.guard <= 0 ? 'Your guard is broken' : down.guardUp ? 'Guard up: blocks hits from the front' : 'Hold {ads} to raise your guard (front only)',
      f.glyphs,
    );
    this.callHint.set('Tap {ping} to mark for your squad. You can still crawl.', f.glyphs);
    const reviver = me.revivedBy !== null ? f.sim.actor(me.revivedBy) : undefined;
    setShown(this.revive, !!reviver);
    if (reviver) {
      const it = reviver.interaction;
      setText(this.reviveText, `${actorName(f.sim, reviver.id)} is reviving you`);
      setStyle(this.reviveFill, 'transform', `scaleX(${clamp01(it ? it.progress / Math.max(0.01, it.duration) : 0).toFixed(3)})`);
    }
  }
}

const RADIAL_TITLES: Record<RadialState['kind'], string> = { ping: 'Squad calls', heal: 'Recover', throw: 'Throwables' };

function radialIcon(kind: RadialState['kind'], id: string): Node {
  if (kind === 'heal') return itemIcon(id as ConsumableKind);
  if (kind === 'throw') return itemIcon(id as 'frag' | 'cloud');
  if (id === 'cycle') return svg('<path d="M4 8a8 8 0 0113-3l3 3M20 3v5h-5M20 16a8 8 0 01-13 3l-3-3M4 21v-5h5" fill="none" stroke="currentColor" stroke-width="2.2"/>', '0 0 24 24');
  return pingIcon(id as PingMarkKind);
}

export class Wheel {
  readonly el: HTMLElement;
  private readonly ring = h('div', 'wl-radial-ring');
  private readonly title = h('span', 'wl-radial-title');
  private readonly pick = h('strong', 'wl-radial-pick');
  private items: { el: HTMLElement; count: HTMLElement }[] = [];
  private shown = '';

  constructor() {
    this.el = h('div', 'wl-radial wl-off', this.ring, h('div', 'wl-radial-core', this.title, this.pick));
  }

  update(f: HudFrame, state: RadialState | null): void {
    setShown(this.el, !!state);
    if (!state) {
      this.shown = '';
      return;
    }
    const key = `${state.kind}:${state.items.map((i) => i.id).join()}`;
    if (key !== this.shown) {
      this.shown = key;
      this.ring.textContent = '';
      const n = state.items.length;
      this.items = state.items.map((item, i) => {
        const count = h('span', 'wl-radial-count');
        const el = h('div', 'wl-radial-item', h('span', 'wl-radial-icon', radialIcon(state.kind, item.id)), h('span', 'wl-radial-label', item.label), count);
        const a = (i / n) * Math.PI * 2;
        el.style.left = `${(50 + Math.sin(a) * 38).toFixed(2)}%`;
        el.style.top = `${(50 - Math.cos(a) * 38).toFixed(2)}%`;
        this.ring.append(el);
        return { el, count };
      });
      setText(this.title, RADIAL_TITLES[state.kind]);
    }
    state.items.forEach((item, i) => {
      const view = this.items[i];
      if (!view) return;
      setClass(view.el, 'wl-disabled', !item.enabled);
      setClass(view.el, 'wl-selected', state.selected === i);
      let count = '';
      if (state.kind === 'heal') count = `×${f.me.items[item.id as ConsumableKind] ?? 0}`;
      else if (state.kind === 'throw') count = `×${item.id === 'frag' ? f.me.frags : f.me.clouds}`;
      setText(view.count, count);
    });
    const selected = state.items[state.selected];
    setText(this.pick, selected ? (selected.enabled ? selected.label : 'None left') : 'Release to cancel');
  }
}

/** "Watching X" while spectating with no menu open, and the click-to-aim prompt. */
export class Hints {
  readonly el: HTMLElement;
  private readonly watching = h('div', 'wl-watching wl-off');
  private readonly aim = h('div', 'wl-click-aim wl-off', 'Click to aim');
  private watchKey = '';

  constructor(private readonly input: InputSystem) {
    this.el = h('div', 'wl-hud-hints', this.watching, this.aim);
  }

  update(f: HudFrame, screenOpen: boolean): void {
    const watching = !f.self && !screenOpen;
    setShown(this.watching, watching);
    if (watching) {
      const device = f.glyphs.device;
      const key = `${f.me.id}:${device}`;
      if (key !== this.watchKey) {
        this.watchKey = key;
        const pad = device !== 'kbm';
        const style = squadStyle(f.me.squad, f.sim.actors.find((a) => a.human)?.squad ?? 0);
        this.watching.textContent = '';
        const name = h('strong', '', f.me.name);
        name.style.color = style.color;
        this.watching.append(
          h('span', '', 'Watching '),
          name,
          h('span', 'wl-watching-keys', keycap(pad ? codeLabel('B5', device) : 'LMB', device), 'next', keycap(pad ? codeLabel('B4', device) : 'RMB', device), 'previous', keycap(pad ? codeLabel('B9', device) : 'Esc', device), 'menu'),
        );
      }
    } else this.watchKey = '';
    setShown(this.aim, !screenOpen && f.glyphs.device === 'kbm' && !this.input.pointerLocked());
  }
}

/** The developer panel's text: squad, role, goal, what it replaced and when, and what the bot sees. */
export function botReport(sim: HudFrame['sim'], debug: BotDebug, device: HudFrame['glyphs']['device']): string {
  const home = sim.actors.find((a) => a.human)?.squad ?? 0;
  const bot = sim.actors.find((a) => !a.human && a.name === debug.name);
  const sees = debug.sees.map((id) => actorName(sim, id)).join(', ') || 'nobody';
  const ago = `${Math.max(0, sim.time - debug.changedAt).toFixed(1)} s ago`;
  const was = debug.previousGoal === null ? `no earlier goal, began ${ago}` : `was: ${debug.previousGoal}, switched ${ago}`;
  const target = debug.target ? `${debug.target.x.toFixed(1)}, ${debug.target.z.toFixed(1)}` : 'none';
  const keys = device === 'kbm'
    ? `${codeLabel('BracketLeft', device)} ${codeLabel('BracketRight', device)} look through another bot`
    : `Pause, Watch bots, then ${codeLabel('B4', device)} ${codeLabel('B5', device)}`;
  return [
    `${debug.name}${bot ? ` · ${namedSquad(bot.squad, home).name}` : ''} [${debug.role}]`,
    `goal: ${debug.goal}`,
    was,
    `why: ${debug.reason}`,
    `target: ${target}`,
    `sees: ${sees}`,
    `path: ${debug.path.length} points`,
    keys,
  ].join('\n');
}

/** fps / draw-call line, and the bot debug panel with its path drawn in the world. */
export class Diagnostics {
  readonly el: HTMLElement;
  private readonly stats = h('div', 'wl-stats-line wl-off');
  private readonly panel = h('div', 'wl-debug wl-off');
  private readonly path = svg('<path fill="none"/>', '0 0 10 10', 'wl-debug-path wl-off');
  private statsAt = -1;
  private panelAt = -1;
  private panelName = '';

  constructor() {
    this.path.removeAttribute('viewBox');
    this.el = h('div', 'wl-diagnostics', this.path as unknown as Node, this.stats, this.panel);
  }

  update(f: HudFrame, renderer: GameRenderer, fps: number, debug: BotDebug | null): void {
    const showStats = f.settings.video.showStats;
    setShown(this.stats, showStats);
    const now = performance.now();
    if (showStats && now - this.statsAt > 250) {
      this.statsAt = now;
      const s = renderer.stats();
      setText(this.stats, `${Math.round(fps)} fps · ${s.drawCalls} draws · ${Math.round(s.triangles / 1000)}k tris`);
    }
    const dev = f.settings.game.devOverlay && !!debug;
    setShown(this.panel, dev);
    setShown(this.path as unknown as HTMLElement, dev);
    if (!dev || !debug) return;
    // At once for a newly watched bot, otherwise a few times a second.
    if (debug.name !== this.panelName || now - this.panelAt > 200) {
      this.panelAt = now;
      this.panelName = debug.name;
      setText(this.panel, botReport(f.sim, debug, f.glyphs.device));
    }
    // Broken wherever a point is behind the camera, so no segment streaks across the screen.
    let d = '';
    let pen = 'M';
    for (const p of debug.path) {
      const s = renderer.project(p.x, p.y + 0.1, p.z);
      if (s.behind) {
        pen = 'M';
        continue;
      }
      d += `${pen}${Math.round(s.x)} ${Math.round(s.y)} `;
      pen = 'L';
    }
    this.path.firstElementChild!.setAttribute('d', d);
  }
}
