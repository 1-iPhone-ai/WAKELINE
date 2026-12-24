/**
 * Menu focus for keyboard, gamepad and mouse. Controls are grouped into rows (the nearest
 * `data-navrow` ancestor); up/down moves between rows, left/right moves within a row or adjusts
 * the focused value.
 */

export interface Control {
  activate?(): void;
  /** Consume left/right (sliders, choices, toggles). Return true when handled. */
  adjust?(dir: -1 | 1): boolean;
  /** Custom mouse behaviour; the default is activate(). */
  click?(e: MouseEvent): void;
}

export type NavDir = 'up' | 'down' | 'left' | 'right';

export class Nav {
  private readonly controls = new WeakMap<HTMLElement, Control>();
  private focused: HTMLElement | null = null;
  private column = 0;
  private scope: HTMLElement | null = null;

  setScope(scope: HTMLElement | null): void {
    if (this.scope === scope) return;
    this.focus(null);
    this.scope = scope;
    this.column = 0;
  }

  get current(): HTMLElement | null {
    return this.focused;
  }

  private inScope(el: HTMLElement): boolean {
    return !!this.scope && this.scope.contains(el);
  }

  register(el: HTMLElement, control: Control): HTMLElement {
    el.dataset.nav = '';
    if (el.tagName !== 'BUTTON' && el.tagName !== 'INPUT') el.tabIndex = -1;
    this.controls.set(el, control);
    el.addEventListener('pointermove', () => {
      if (this.focused !== el && this.inScope(el)) {
        this.focus(el, false);
        this.rememberColumn(el);
      }
    });
    // Enter and Space reach buttons as native clicks; gamepads go through activate().
    el.addEventListener('click', (e) => {
      if (!this.inScope(el) || el.getAttribute('aria-disabled') === 'true') return;
      this.focus(el, false);
      this.rememberColumn(el);
      // A keyboard click has no pointer position: treat it as plain activation.
      if (control.click && e.detail !== 0) control.click(e);
      else control.activate?.();
    });
    return el;
  }

  rows(): HTMLElement[][] {
    if (!this.scope) return [];
    const rows: HTMLElement[][] = [];
    const byRow = new Map<Element, HTMLElement[]>();
    for (const el of this.scope.querySelectorAll<HTMLElement>('[data-nav]')) {
      if (el.closest('.wl-off') || el.getAttribute('aria-disabled') === 'true') continue;
      const rowEl = el.closest('[data-navrow]') ?? el;
      let row = byRow.get(rowEl);
      if (!row) {
        row = [];
        byRow.set(rowEl, row);
        rows.push(row);
      }
      row.push(el);
    }
    return rows;
  }

  private rememberColumn(el: HTMLElement): void {
    for (const row of this.rows()) {
      const i = row.indexOf(el);
      if (i >= 0) {
        this.column = i;
        return;
      }
    }
  }

  focus(el: HTMLElement | null, scroll = true): void {
    const prev = this.focused;
    if (prev !== el) {
      prev?.classList.remove('wl-focused');
      prev?.closest('.wl-row')?.classList.remove('wl-row-focused');
      this.focused = el;
      if (!el) {
        prev?.blur();
        return;
      }
      el.classList.add('wl-focused');
      el.closest('.wl-row')?.classList.add('wl-row-focused');
    }
    if (!el) return;
    if (document.activeElement !== el) el.focus({ preventScroll: true });
    // The whole row, so a hint under the label is not left half cut off.
    if (scroll) (el.closest('[data-navrow]') ?? el).scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  /** Keep focus valid: move to `preferred` (or the first control) if the focused one is gone. */
  ensure(preferred?: HTMLElement | null): void {
    const rows = this.rows();
    if (this.focused && rows.some((r) => r.includes(this.focused!))) {
      this.focus(this.focused, false);
      return;
    }
    const target = preferred && rows.some((r) => r.includes(preferred)) ? preferred : rows[0]?.[0] ?? null;
    this.focus(target);
    if (target) this.rememberColumn(target);
  }

  move(dir: NavDir): void {
    const rows = this.rows();
    if (!rows.length) return;
    let r = -1;
    let c = 0;
    for (let i = 0; i < rows.length && r < 0; i++) {
      const j = this.focused ? rows[i]!.indexOf(this.focused) : -1;
      if (j >= 0) {
        r = i;
        c = j;
      }
    }
    if (r < 0) {
      this.column = 0;
      this.focus(rows[0]![0]!);
      return;
    }
    if (dir === 'up' || dir === 'down') {
      const next = rows[(r + (dir === 'down' ? 1 : -1) + rows.length) % rows.length]!;
      this.focus(next[Math.min(this.column, next.length - 1)]!);
      return;
    }
    const d = dir === 'left' ? -1 : 1;
    if (this.controls.get(this.focused!)?.adjust?.(d)) return;
    const next = rows[r]![c + d];
    if (!next) return;
    this.column = c + d;
    this.focus(next);
  }

  /** Move to the next (or previous) control in reading order, wrapping. */
  step(d: -1 | 1): void {
    const all = this.rows().flat();
    if (!all.length) return;
    const i = this.focused ? all.indexOf(this.focused) : -1;
    const next = all[i < 0 ? 0 : (i + d + all.length) % all.length]!;
    this.focus(next);
    this.rememberColumn(next);
  }

  activate(): void {
    const el = this.focused;
    if (!el || !this.inScope(el) || el.getAttribute('aria-disabled') === 'true') return;
    this.controls.get(el)?.activate?.();
  }
}
