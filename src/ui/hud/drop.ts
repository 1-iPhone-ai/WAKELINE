/** The launch rail and the dive: how high, how far from your mark, and what you can do about it. */
import { clock, h, setClass, setShown, setText } from '../dom';
import { RichText } from '../glyphs';
import { dropStatus } from '../match-info';
import type { HudFrame } from './types';

export class DropPanel {
  readonly el: HTMLElement;
  private readonly title = h('span', 'wl-drop-title');
  private readonly altitude = h('b');
  private readonly mark = h('b');
  private readonly rail = h('b');
  private readonly markItem = h('span', '', 'To mark', this.mark);
  private readonly railItem = h('span', '', 'Rail ends', this.rail);
  private readonly jump = new RichText(h('span'));
  private readonly split = new RichText(h('span'));
  private readonly map = new RichText(h('span'));
  private readonly steer = h('span', '', 'Look down to dive faster');

  constructor() {
    this.el = h(
      'div',
      'wl-drop wl-off',
      this.title,
      h('div', 'wl-drop-readout', h('span', '', 'Altitude', this.altitude), this.markItem, this.railItem),
      h('div', 'wl-drop-keys', this.jump.el, this.split.el, this.map.el, this.steer),
    );
    this.el.setAttribute('role', 'status');
  }

  update(f: HudFrame): void {
    const drop = f.self ? dropStatus(f.sim, f.me) : null;
    setShown(this.el, !!drop);
    if (!drop) return;
    const onRail = drop.phase === 'rail';
    setText(this.title, drop.returning ? 'Called back: dropping in' : onRail ? 'On the launch rail' : drop.follow ? 'Dropping together' : 'Dropping, squad split');
    setText(this.altitude, `${Math.round(drop.altitude)} m`);
    setShown(this.markItem, drop.toMark !== null);
    if (drop.toMark !== null) setText(this.mark, `${Math.round(drop.toMark)} m${drop.outOfReach ? ', out of reach' : ''}`);
    setClass(this.markItem, 'wl-drop-far', drop.outOfReach);
    setShown(this.railItem, drop.railLeft !== null);
    if (drop.railLeft !== null) setText(this.rail, clock(drop.railLeft));
    setShown(this.jump.el, onRail);
    if (onRail) this.jump.set('{jump} Jump off', f.glyphs);
    setShown(this.split.el, !drop.returning);
    if (!drop.returning) this.split.set(drop.follow ? '{interact} Split the squad up' : '{interact} Keep the squad together', f.glyphs);
    this.map.set(drop.toMark === null ? '{map} Mark a landing spot' : '{map} Move your mark', f.glyphs);
    setShown(this.steer, !onRail);
  }
}
