/**
 * Menus and HUD. `createUI` builds everything under `root`, which sits over the game canvas.
 * Only menu screens take pointer events, so clicks in play reach the page as usual.
 */
import './ui.css';
import type { GameUI, Screen, UiDeps, UiFrame, UiIntent } from '../app/contracts';
import type { Settings } from '../config/settings';
import { h } from './dom';
import { Glyphs } from './glyphs';
import { Hud } from './hud/hud';
import { Nav } from './nav';
import type { NavDir } from './nav';
import { eliminatedScreen } from './screens/eliminated';
import { errorScreen } from './screens/error';
import { inventoryScreen } from './screens/inventory';
import { loadingScreen } from './screens/loading';
import { mapScreen } from './screens/map';
import { pauseScreen } from './screens/pause';
import { resultsScreen } from './screens/results';
import { settingsScreen } from './screens/settings';
import { titleScreen } from './screens/title';
import type { ScreenView, ShowData, UiContext } from './screens/types';

/** A box the player types into, as opposed to a button, switch or slider. */
const textEntry = (target: EventTarget | null): boolean =>
  target instanceof HTMLTextAreaElement ||
  (target instanceof HTMLInputElement && ['text', 'search', 'number', 'email', 'password', 'url', 'tel'].includes(target.type));

const NAV_INTENT: Partial<Record<UiIntent, NavDir>> = { navUp: 'up', navDown: 'down', navLeft: 'left', navRight: 'right' };
const ARROWS: Record<string, NavDir> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
/** Screens drawn over a running match; the pointer is freed for their buttons. */
const OVERLAYS: readonly Screen[] = ['map', 'inventory'];

export function createUI(root: HTMLElement, deps: UiDeps): GameUI {
  const { app, input } = deps;
  root.style.pointerEvents = 'none';
  const layer = h('div', 'wl-root');
  const menu = h('div', 'wl-menu');
  const toasts = h('div', 'wl-toasts');
  toasts.setAttribute('aria-live', 'polite');
  const glyphs = new Glyphs(input);
  const nav = new Nav();
  const hud = new Hud(deps, glyphs);
  layer.append(hud.el, menu, toasts);
  root.append(layer);

  let screen: Screen = 'none';
  let view: ScreenView | null = null;
  /** The menu settings was opened from, kept so Back returns to it as it was. */
  let parked: { screen: Screen; view: ScreenView; focus: HTMLElement | null } | null = null;
  let last: UiFrame | null = null;
  let lastUpdate = 0;
  let guardUntil = 0;

  const context: UiContext = {
    deps,
    nav,
    glyphs,
    show: (s, data) => show(s, data),
    frame: () => last,
    toast,
    closeOverlay: () => {
      show('none');
      input.requestPointerLock();
    },
    back,
    guardInput: (ms) => {
      guardUntil = performance.now() + ms;
    },
  };

  function toast(message: string): void {
    const el = h('div', 'wl-toast', message);
    toasts.append(el);
    while (toasts.childElementCount > 3) toasts.firstElementChild!.remove();
    window.setTimeout(() => el.remove(), 4200);
  }

  function build(s: Screen, data: ShowData | undefined): ScreenView | null {
    switch (s) {
      case 'title': return titleScreen(context);
      case 'loading': return loadingScreen(context, data);
      case 'pause': return pauseScreen(context, data);
      case 'settings': return settingsScreen(context);
      case 'results': return resultsScreen(context, data);
      case 'error': return errorScreen(context, data);
      case 'map': return mapScreen(context);
      case 'inventory': return inventoryScreen(context);
      case 'eliminated': return eliminatedScreen(context);
      case 'none': return null;
    }
  }

  function discard(v: ScreenView): void {
    v.dispose?.();
    v.el.remove();
  }

  function attach(v: ScreenView, focus: HTMLElement | null | undefined): void {
    menu.append(v.el);
    nav.setScope(v.el);
    nav.ensure(focus ?? v.initial?.());
  }

  function show(next: Screen, data?: ShowData): void {
    // Re-showing the same menu keeps its focus and state.
    if (next === screen && !data && next !== 'none') {
      view?.refresh?.();
      return;
    }
    const from = screen;
    screen = next;
    if (next === 'settings' && view && (from === 'title' || from === 'pause')) {
      parked = { screen: from, view, focus: nav.current };
      nav.setScope(null);
      view.el.remove();
    } else {
      nav.setScope(null);
      if (view) discard(view);
      if (parked) {
        discard(parked.view);
        parked = null;
      }
    }
    view = null;
    layer.dataset.screen = next;
    menu.classList.toggle('wl-off', next === 'none');
    if (next === 'none') {
      if (from !== 'none') input.latch();
      return;
    }
    if (OVERLAYS.includes(next)) document.exitPointerLock?.();
    view = build(next, data);
    if (!view) return;
    attach(view, undefined);
    if (next === 'error') watchStalledLoop();
  }

  function back(): void {
    if (screen !== 'settings') return;
    if (!parked) {
      show(last?.sim ? 'pause' : 'title');
      return;
    }
    const p = parked;
    parked = null;
    nav.setScope(null);
    if (view) discard(view);
    screen = p.screen;
    layer.dataset.screen = p.screen;
    view = p.view;
    menu.append(view.el);
    nav.setScope(view.el);
    view.refresh?.();
    nav.ensure(p.focus);
  }

  function handleIntent(intent: UiIntent): void {
    if (performance.now() < guardUntil) return;
    if (screen === 'none') {
      if (intent === 'pause') app.pause();
      return;
    }
    if (view?.intent?.(intent)) return;
    const dir = NAV_INTENT[intent];
    if (dir) nav.move(dir);
    else if (intent === 'confirm') nav.activate();
  }

  const stalled = () => performance.now() - lastUpdate > 500;

  /**
   * After a fatal error the app stops its frame loop, so nothing would poll the gamepad.
   * Watch it here while the error screen is up.
   */
  function watchStalledLoop(): void {
    let held = new Set<number>();
    let primed = false;
    const tick = () => {
      if (screen !== 'error') return;
      requestAnimationFrame(tick);
      if (!stalled()) {
        primed = false;
        return;
      }
      const pads = navigator.getGamepads?.() ?? [];
      const down = new Set<number>();
      for (const pad of pads) pad?.buttons.forEach((b, i) => { if (b.pressed) down.add(i); });
      if (primed) {
        for (const i of down) {
          if (held.has(i)) continue;
          if (i === 0) nav.activate();
          else if (i === 12 || i === 14) nav.step(-1);
          else if (i === 13 || i === 15) nav.step(1);
        }
      }
      held = down;
      primed = true;
    };
    requestAnimationFrame(tick);
  }

  const onKey = (e: KeyboardEvent): void => {
    if (screen === 'none') return;
    const typing = e.target instanceof HTMLInputElement;
    const arrow = ARROWS[e.code];
    if (arrow) {
      if (!typing) e.preventDefault(); // The page must not scroll; the input system moves focus.
      // Only the error screen can be up with the frame loop (and so the input system) stopped.
      // Elsewhere a slow frame must not move focus twice.
      if (screen === 'error' && stalled()) nav.move(arrow);
      return;
    }
    if (e.code === 'Tab') {
      e.preventDefault();
      // On map and inventory Tab is a menu key of its own.
      if (!OVERLAYS.includes(screen)) nav.step(e.shiftKey ? -1 : 1);
      return;
    }
    if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') {
      if (textEntry(e.target)) return;
      // The input system reports these as 'confirm', in order with the arrows. A native click
      // here would jump that queue and could press the button focus had not left yet.
      e.preventDefault();
      if (screen === 'error' && stalled() && !e.repeat) nav.activate();
    }
  };
  const onKeyUp = (e: KeyboardEvent): void => {
    // Some browsers click a button on Space release.
    if (screen !== 'none' && e.code === 'Space' && !textEntry(e.target)) e.preventDefault();
  };

  const onGuardedClick = (e: Event): void => {
    if (performance.now() >= guardUntil) return;
    e.stopPropagation();
    e.preventDefault();
  };
  const onContextMenu = (e: Event): void => {
    if (screen !== 'none') e.preventDefault();
  };
  const onMiddle = (e: MouseEvent): void => {
    if (e.button === 1 && screen !== 'none') e.preventDefault();
  };

  window.addEventListener('keydown', onKey);
  window.addEventListener('keyup', onKeyUp);
  layer.addEventListener('click', onGuardedClick, true);
  layer.addEventListener('contextmenu', onContextMenu);
  layer.addEventListener('mousedown', onMiddle);
  menu.classList.add('wl-off');
  layer.dataset.screen = 'none';

  return {
    show,
    current: () => screen,
    handleIntent,
    update(frame) {
      last = frame;
      lastUpdate = performance.now();
      glyphs.refresh();
      if (view) {
        view.update?.(frame);
        // Contents can be rebuilt under the focus; never leave the menu without one.
        if (!nav.current || !nav.current.isConnected) nav.ensure(view.initial?.());
      }
      hud.update(frame, screen);
    },
    applySettings(settings: Settings) {
      const a = settings.access;
      layer.style.setProperty('--ui', String(a.uiScale));
      layer.classList.toggle('wl-contrast', a.highContrast);
      layer.classList.toggle('wl-still', a.reducedMotion);
      layer.classList.toggle('wl-calm', a.reducedFlash);
      glyphs.invalidate();
      view?.refresh?.();
    },
    reset() {
      hud.reset();
      toasts.textContent = '';
      guardUntil = 0;
    },
    dispose() {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
      nav.setScope(null);
      if (view) discard(view);
      if (parked) discard(parked.view);
      view = null;
      parked = null;
      screen = 'none';
      hud.dispose();
      layer.remove();
      root.style.pointerEvents = '';
    },
  };
}
