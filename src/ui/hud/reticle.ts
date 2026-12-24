/**
 * Everything around the crosshair: weapon-shaped reticle sized by the real spread, hit and
 * confirmation markers, the wake-ready chevron, the interaction prompt and channel progress.
 */
import { SPECIALISTS } from '../../config/specialists';
import { CONSUMABLES } from '../../config/tuning';
import { WEAPONS } from '../../config/weapons';
import type { WeaponId } from '../../config/weapons';
import { DEG, clamp } from '../../core/math';
import { abilityPreview } from '../../sim/abilities/preview';
import { activeWeapon, currentSpread } from '../../sim/combat/weapons';
import { zoomFor } from '../../sim/items/inventory';
import { currentTarget } from '../../sim/squad/interact';
import { wakeReady } from '../../sim/wake';
import type { InteractCandidate } from '../../sim/types';
import { compareItem } from '../compare';
import { clamp01, h, pulse, setAttr, setClass, setShown, setStyle, setText, svg } from '../dom';
import { fillKeycap, RichText } from '../glyphs';
import { chevronUp } from '../icons';
import { callBacks } from '../match-info';
import { actorName } from './types';
import type { HudFrame } from './types';

const STYLE_OF: Record<WeaponId, string> = {
  latch: 'rifle', bristle: 'smg', bellows: 'shotgun', sounder: 'marksman', kiln: 'lmg', dart: 'pistol',
};

export type HitKind = 'guard' | 'shield' | 'flesh' | 'head' | 'break' | 'assist' | 'down' | 'elim';

const HIT_PRIORITY: Record<HitKind, number> = { guard: 0, shield: 1, flesh: 2, head: 3, break: 4, assist: 4.5, down: 5, elim: 6 };
const HIT_MS: Record<HitKind, number> = { guard: 200, shield: 190, flesh: 190, head: 260, break: 420, assist: 650, down: 620, elim: 800 };

const HIT_MARKUP =
  '<g class="m-ticks"><path d="M-12-12l6 6M12-12l-6 6M-12 12l6-6M12 12l-6-6"/></g>' +
  '<g class="m-big"><path d="M-15-15l8 8M15-15l-8 8M-15 15l8-8M15 15l-8-8"/></g>' +
  '<path class="m-head" d="M0-22l4 4-4 4-4-4z"/>' +
  '<path class="m-break" d="M0-19l16.5 9.5v19L0 19l-16.5-9.5v-19z"/>' +
  '<path class="m-down" d="M-8 13l8 7 8-7"/>' +
  '<path class="m-elim" d="M0-21L21 0 0 21-21 0z"/>' +
  '<path class="m-guard" d="M0-12l10 4v7c0 6-5 10-10 12-5-2-10-6-10-12v-7z"/>' +
  '<path class="m-assist" d="M13 6v10M8 11h10"/>';

export class HitMarker {
  readonly el = svg(HIT_MARKUP, '-24 -24 48 48', 'wl-hit');
  private priority = -1;
  private until = 0;

  show(kind: HitKind, f: HudFrame): void {
    const p = HIT_PRIORITY[kind];
    if (f.time < this.until && p < this.priority) return;
    this.priority = p;
    this.until = f.time + Math.min(0.14, HIT_MS[kind] / 1000);
    this.el.setAttribute('data-kind', kind);
    const { reducedMotion, reducedFlash } = f.settings.access;
    const top = reducedFlash ? 0.75 : 1;
    const big = kind === 'break' || kind === 'down' || kind === 'elim';
    const from = reducedMotion ? 1 : big ? 1.75 : kind === 'head' ? 1.5 : 1.32;
    const at = (s: number) => `translate(-50%, -50%) scale(${s})`;
    pulse(
      this.el,
      [
        { opacity: top, transform: at(from) },
        { opacity: top, transform: at(1), offset: 0.28 },
        { opacity: top, transform: at(1), offset: 0.66 },
        { opacity: 0, transform: at(reducedMotion ? 1 : 0.94) },
      ],
      HIT_MS[kind],
    );
  }

  reset(): void {
    this.priority = -1;
    this.until = 0;
    for (const a of this.el.getAnimations()) a.cancel();
  }
}

interface ConfirmLine {
  el: HTMLElement;
  until: number;
}

export class Reticle {
  readonly el: HTMLElement;
  private readonly xh: HTMLElement;
  private readonly hit = new HitMarker();
  private readonly chevron: HTMLElement;
  private readonly boost: HTMLElement;
  private readonly prompt: HTMLElement;
  private readonly promptKey = h('kbd', 'wl-key');
  private readonly promptHold = h('span', 'wl-prompt-hold', 'Hold');
  private readonly promptLabel = h('span', 'wl-prompt-label');
  /** Second line: what taking the thing would change. */
  private readonly promptDetail = h('span', 'wl-prompt-detail wl-off');
  private readonly progress: HTMLElement;
  private readonly progressLabel = h('span', 'wl-progress-label');
  private readonly progressTime = h('span', 'wl-progress-time');
  private readonly progressFill = h('i');
  private readonly progressHint: RichText;
  private readonly hint: RichText;
  private readonly fail = h('div', 'wl-fail');
  private readonly confirm = h('div', 'wl-confirm');
  private lines: ConfirmLine[] = [];
  private failUntil = 0;
  private target: InteractCandidate | null = null;
  private targetAt = -1;
  private previewAt = -1;
  private previewText = '';
  private previewBad = false;

  constructor() {
    this.xh = h('div', 'wl-xh', h('i', 't'), h('i', 'b'), h('i', 'l'), h('i', 'r'), h('i', 'dot'), h('i', 'ring'));
    this.chevron = h('div', 'wl-wake-ready wl-off', chevronUp(), h('span', '', 'wake'));
    this.boost = h('div', 'wl-riding wl-off', chevronUp(), chevronUp());
    this.prompt = h('div', 'wl-prompt wl-off', this.promptKey, this.promptHold, h('span', 'wl-prompt-text', this.promptLabel, this.promptDetail));
    this.progressHint = new RichText(h('span', 'wl-progress-hint'));
    this.progress = h(
      'div',
      'wl-progress wl-off',
      h('div', 'wl-progress-head', this.progressLabel, this.progressTime),
      h('div', 'wl-progress-bar', this.progressFill),
      this.progressHint.el,
    );
    this.hint = new RichText(h('div', 'wl-preview-hint wl-off'));
    this.fail.classList.add('wl-off');
    this.el = h('div', 'wl-center', this.xh, this.hit.el, this.chevron, this.boost, this.prompt, this.progress, this.hint.el, this.fail, this.confirm);
  }

  private say(text: string, cls: string, f: HudFrame): void {
    const line = h('div', `wl-confirm-line ${cls}`, text);
    this.confirm.prepend(line);
    this.lines.unshift({ el: line, until: f.time + 1.9 });
    while (this.lines.length > 3) this.lines.pop()!.el.remove();
    if (!f.settings.access.reducedMotion) {
      pulse(line, [{ opacity: 0, transform: 'translateY(-4px) scale(1.08)' }, { opacity: 1, transform: 'none' }], 130);
    }
  }

  private events(f: HudFrame): void {
    const me = f.me.id;
    for (const e of f.events) {
      switch (e.t) {
        case 'hit':
          if (e.attacker === me && e.victim !== me) this.hit.show(e.part === 'head' ? 'head' : e.health > 0 ? 'flesh' : 'shield', f);
          break;
        case 'guardHit':
          if (e.attacker === me) this.hit.show('guard', f);
          break;
        case 'shieldBreak':
          if (e.attacker === me && e.victim !== me) {
            this.hit.show('break', f);
            this.say('Shield broken', 'wl-c-shield', f);
          }
          break;
        case 'down':
          if (e.attacker === me && e.victim !== me) {
            this.hit.show('down', f);
            this.say(`Downed ${actorName(f.sim, e.victim)}`, 'wl-c-down', f);
          }
          break;
        case 'elim':
          if (e.attacker === me && e.victim !== me) {
            this.hit.show('elim', f);
            this.say(`Eliminated ${actorName(f.sim, e.victim)}`, 'wl-c-elim', f);
          }
          break;
        case 'assist':
          if (e.actor === me) {
            this.hit.show('assist', f);
            this.say(`Assist · ${actorName(f.sim, e.victim)}`, 'wl-c-assist', f);
          }
          break;
        case 'abilityFail':
          if (e.actor === me) {
            setText(this.fail, e.reason);
            this.failUntil = f.time + 1.8;
          }
          break;
        default:
          break;
      }
    }
  }

  private crosshair(f: HudFrame): void {
    const me = f.me;
    const w = activeWeapon(me);
    const usable = f.self && me.life === 'alive' && !me.move.mantle && !me.dive && me.ability.preview === null;
    let opacity = usable ? 1 - clamp01((me.ads - 0.12) / 0.4) : 0;
    let style = w ? STYLE_OF[w.id] : 'none';
    if (usable && (me.holstered || !w)) style = 'holstered';
    if (me.interaction || me.heal || me.throwState || me.melee) opacity *= 0.35;
    setStyle(this.xh, 'opacity', (Math.round(opacity * 20) / 20).toString());
    setClass(this.xh, 'wl-off', opacity <= 0.01);
    if (opacity <= 0.01) return;
    if (this.xh.dataset.style !== style) this.xh.dataset.style = style;
    let gap = 0;
    if (w && !me.holstered) {
      const def = WEAPONS[w.id];
      let spread = currentSpread(me, def, w);
      if (def.pellets > 1) spread += def.pelletSpread * (me.ads > 0.5 ? 0.8 : 1);
      // The camera's vertical field of view follows the 16:9 horizontal setting and sight zoom.
      const vHalf = Math.atan(Math.tan((f.settings.video.fov * DEG) / 2) * (9 / 16)) * (1 + (zoomFor(w) - 1) * me.ads);
      gap = (Math.tan(spread * DEG) / Math.tan(vHalf)) * (f.height / 2);
    }
    setStyle(this.xh, '--gap', `${Math.round(clamp(gap, 3, 220) * 2) / 2}px`);
  }

  private interaction(f: HudFrame): void {
    const me = f.me;
    const it = me.interaction;
    const heal = me.heal;
    const reload = me.reload;
    const active = f.self && me.life === 'alive';
    let label = '';
    let fraction = 0;
    let remaining = 0;
    let hint = '';
    let kind = '';
    if (active && it) {
      kind = it.kind;
      const calling = it.kind === 'station' ? callBacks(f.sim).find((c) => c.by.id === me.id) : undefined;
      label = it.kind === 'revive' ? `Reviving ${actorName(f.sim, it.targetId)}` : calling ? `Calling back ${calling.target.name}` : it.label;
      fraction = it.progress / Math.max(0.01, it.duration);
      remaining = it.duration - it.progress;
      hint = 'Release {interact} to cancel';
    } else if (active && heal) {
      kind = 'heal';
      label = heal.kind === 'dressing' ? 'Applying dressing' : `Charging ${CONSUMABLES[heal.kind].label.toLowerCase()}`;
      fraction = (f.sim.time - heal.start) / Math.max(0.01, heal.end - heal.start);
      remaining = heal.end - f.sim.time;
      hint = 'Fire or sprint to cancel';
    } else if (active && reload) {
      kind = 'reload';
      label = 'Reloading';
      fraction = (f.sim.time - reload.start) / Math.max(0.01, reload.end - reload.start);
      remaining = reload.end - f.sim.time;
    }
    setShown(this.progress, kind !== '');
    if (kind) {
      if (this.progress.dataset.kind !== kind) this.progress.dataset.kind = kind;
      setText(this.progressLabel, label);
      setText(this.progressTime, `${Math.max(0, remaining).toFixed(1)}s`);
      setStyle(this.progressFill, 'transform', `scaleX(${clamp01(fraction).toFixed(3)})`);
      this.progressHint.set(hint, f.glyphs);
    }

    // Prompt for whatever the interact button would act on (refreshed at 20 Hz).
    if (active && !it && !me.ability.preview) {
      if (f.time - this.targetAt >= 0.05 || f.time < this.targetAt) {
        this.targetAt = f.time;
        this.target = currentTarget(f.sim, me);
        if (this.target) this.describe(f, this.target);
      }
    } else {
      this.target = null;
      this.targetAt = -1;
    }
    const t = this.target;
    setShown(this.prompt, !!t);
    if (t) {
      fillKeycap(this.promptKey, f.glyphs.get('interact'), f.glyphs.device);
      setShown(this.promptHold, t.duration > 0);
      setText(this.promptLabel, t.label);
      if (this.prompt.dataset.kind !== t.kind) this.prompt.dataset.kind = t.kind;
    }
  }

  private describe(f: HudFrame, t: InteractCandidate): void {
    let text = '';
    let tone = 'plain';
    if (t.kind === 'loot') {
      const item = f.sim.items.find((g) => g.id === t.targetId)?.item;
      if (item) {
        const c = compareItem(f.me, item);
        text = c.blocked ?? c.detail;
        tone = c.blocked ? 'blocked' : c.tone;
      }
    } else if (t.kind === 'log') {
      text = 'Carry it to a launch station to bring your squadmate back';
    } else if (t.kind === 'station') {
      text = `Stay at the station for ${t.duration} s. The signal shows nearby.`;
    }
    setText(this.promptDetail, text);
    setShown(this.promptDetail, text !== '');
    setAttr(this.promptDetail, 'data-tone', tone);
  }

  private previews(f: HudFrame): void {
    const me = f.me;
    const p = f.self && me.life === 'alive' ? me.ability.preview : null;
    if (!p) {
      setShown(this.hint.el, false);
      this.previewText = '';
      this.previewAt = -1;
      return;
    }
    if (p === 'throwable') {
      this.previewText = `{fire} Throw ${me.throwable === 'frag' ? 'frag' : 'cloud'}   {ads} Cancel`;
      this.previewBad = false;
    } else if (f.time - this.previewAt >= 0.066 || f.time < this.previewAt) {
      this.previewAt = f.time;
      const preview = abilityPreview(f.sim, me);
      const name = SPECIALISTS[me.specialist][p].name;
      if (!preview) {
        this.previewText = `{ads} Cancel ${name}`;
        this.previewBad = false;
      } else if (!preview.valid) {
        this.previewText = `${preview.reason}   {ads} Cancel`;
        this.previewBad = true;
      } else {
        const what = preview.kind === 'thread' ? (me.ability.anchor ? 'Set second anchor' : 'Set first anchor') : `Deploy ${name}`;
        this.previewText = `{fire} ${what}   {ads} Cancel`;
        this.previewBad = false;
      }
    }
    setShown(this.hint.el, true);
    setClass(this.hint.el, 'wl-bad', this.previewBad);
    this.hint.set(this.previewText, f.glyphs);
  }

  update(f: HudFrame): void {
    if (f.self) this.events(f);
    this.crosshair(f);
    const ready = f.self && wakeReady(f.sim, f.me);
    setShown(this.chevron, ready);
    const boost = f.me.move.boost;
    setShown(this.boost, f.self && !!boost && boost.until >= f.sim.time && f.me.life === 'alive');
    this.interaction(f);
    this.previews(f);
    setShown(this.fail, f.self && f.time < this.failUntil);
    for (let i = this.lines.length - 1; i >= 0; i--) {
      const line = this.lines[i]!;
      setClass(line.el, 'wl-fading', line.until - f.time < 0.35);
      if (f.time >= line.until) {
        line.el.remove();
        this.lines.splice(i, 1);
      }
    }
    setShown(this.confirm, f.self);
    setShown(this.hit.el as unknown as HTMLElement, f.self);
  }

  reset(): void {
    this.hit.reset();
    for (const l of this.lines) l.el.remove();
    this.lines = [];
    this.failUntil = 0;
    this.target = null;
    this.targetAt = -1;
    this.previewAt = -1;
    this.previewText = '';
  }
}
