/** Menu controls that work with mouse, keyboard and gamepad alike. */
import { h, setText, svg } from './dom';
import type { Nav } from './nav';

export interface Widget {
  el: HTMLElement;
  /** Re-read the value (settings may change from elsewhere). */
  refresh(): void;
}

const CHEVRON_LEFT = '<path d="M10 3L5 8l5 5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>';
const CHEVRON_RIGHT = '<path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>';

export function button(nav: Nav, content: string | (Node | string)[], onActivate: () => void, cls = ''): HTMLButtonElement {
  const b = h('button', `wl-btn ${cls}`.trim());
  b.type = 'button';
  if (typeof content === 'string') b.textContent = content;
  else b.append(...content);
  nav.register(b, { activate: onActivate });
  return b;
}

export function toggle(nav: Nav, label: string, get: () => boolean, set: (v: boolean) => void): Widget {
  const b = h('button', 'wl-toggle');
  b.type = 'button';
  b.setAttribute('role', 'switch');
  b.setAttribute('aria-label', label);
  const text = h('span', 'wl-toggle-text');
  b.append(h('span', 'wl-toggle-track', h('span', 'wl-toggle-knob')), text);
  const refresh = () => {
    const on = get();
    b.setAttribute('aria-checked', String(on));
    setText(text, on ? 'On' : 'Off');
  };
  const put = (v: boolean) => {
    if (v !== get()) set(v);
    refresh();
  };
  nav.register(b, {
    activate: () => put(!get()),
    adjust: (d) => {
      put(d > 0);
      return true;
    },
  });
  refresh();
  return { el: b, refresh };
}

export interface Option<T> {
  value: T;
  label: string;
}

/** A ‹ value › selector. `render` can draw something richer than the label. */
export function choice<T>(
  nav: Nav,
  label: string,
  options: () => Option<T>[],
  get: () => T,
  set: (v: T) => void,
  render?: (v: T) => Node[],
): Widget {
  const b = h('button', 'wl-choice');
  b.type = 'button';
  const left = h('span', 'wl-choice-arrow wl-left', svg(CHEVRON_LEFT, '0 0 16 16'));
  const right = h('span', 'wl-choice-arrow wl-right', svg(CHEVRON_RIGHT, '0 0 16 16'));
  const value = h('span', 'wl-choice-value');
  b.append(left, value, right);
  let shown: unknown = Symbol('none');
  const refresh = () => {
    const v = get();
    const opt = options().find((o) => o.value === v);
    const text = opt?.label ?? String(v);
    b.setAttribute('aria-label', `${label}: ${text}`);
    if (render) {
      if (shown !== v) {
        shown = v;
        value.textContent = '';
        value.append(...render(v));
      }
    } else setText(value, text);
  };
  const step = (d: -1 | 1) => {
    const list = options();
    if (!list.length) return;
    const i = list.findIndex((o) => o.value === get());
    const next = list[(Math.max(i, 0) + d + list.length) % list.length]!;
    set(next.value);
    refresh();
  };
  nav.register(b, {
    activate: () => step(1),
    adjust: (d) => {
      step(d);
      return true;
    },
    click: (e) => {
      const target = e.target as Node;
      step(left.contains(target) ? -1 : 1);
    },
  });
  refresh();
  return { el: b, refresh };
}

export interface Range {
  min: number;
  max: number;
  step: number;
}

export const snap = (v: number, r: Range): number => {
  const steps = Math.round((v - r.min) / r.step);
  const snapped = r.min + steps * r.step;
  return Math.min(r.max, Math.max(r.min, Number(snapped.toFixed(6))));
};

/**
 * Slider. `set(value, live)` is called with live=true while a mouse drag is in progress so the
 * caller can throttle expensive work, and once with live=false when it ends.
 */
export function slider(
  nav: Nav,
  label: string,
  range: Range,
  format: (v: number) => string,
  get: () => number,
  set: (v: number, live: boolean) => void,
  fallback?: number,
): Widget {
  const el = h('div', 'wl-slider');
  el.setAttribute('role', 'slider');
  el.setAttribute('aria-label', label);
  el.setAttribute('aria-valuemin', String(range.min));
  el.setAttribute('aria-valuemax', String(range.max));
  const fill = h('span', 'wl-slider-fill');
  const knob = h('span', 'wl-slider-knob');
  const track = h('span', 'wl-slider-track', fill, knob);
  if (fallback !== undefined) {
    const mark = h('span', 'wl-slider-default');
    mark.style.left = `${((fallback - range.min) / (range.max - range.min)) * 100}%`;
    mark.title = `Default ${format(fallback)}`;
    track.prepend(mark);
  }
  const value = h('span', 'wl-slider-value');
  el.append(track, value);
  const refresh = () => {
    const v = get();
    const pct = `${(Math.min(1, Math.max(0, (v - range.min) / (range.max - range.min))) * 100).toFixed(2)}%`;
    fill.style.width = pct;
    knob.style.left = pct;
    const text = format(v);
    setText(value, text);
    el.setAttribute('aria-valuenow', String(v));
    el.setAttribute('aria-valuetext', text);
  };
  nav.register(el, {
    adjust: (d) => {
      const v = snap(get() + d * range.step, range);
      if (v !== get()) set(v, false);
      refresh();
      return true;
    },
    click: () => {},
  });
  let drag = -1;
  const fromEvent = (e: PointerEvent) => {
    const r = track.getBoundingClientRect();
    return snap(range.min + ((e.clientX - r.left) / Math.max(1, r.width)) * (range.max - range.min), range);
  };
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    drag = e.pointerId;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic pointer */
    }
    set(fromEvent(e), true);
    refresh();
  });
  el.addEventListener('pointermove', (e) => {
    if (e.pointerId !== drag) return;
    set(fromEvent(e), true);
    refresh();
  });
  const end = (e: PointerEvent) => {
    if (e.pointerId !== drag) return;
    drag = -1;
    set(get(), false);
    refresh();
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  refresh();
  return { el, refresh };
}
