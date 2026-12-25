/** Settings: every field of the settings file, plus bindings. */
import { defaultSettings } from '../../config/settings';
import type { ControlSettings, GameplaySettings, VideoSettings } from '../../config/settings';
import { SPECIALIST_IDS, SPECIALISTS } from '../../config/specialists';
import type { SpecialistId } from '../../config/specialists';
import { sizeLabel, WIDE_FROM_SQUADS } from '../../maps/trios-maps';
import type { UiIntent } from '../../app/contracts';
import { h, setText } from '../dom';
import { kitList } from '../kit';
import { button, choice, slider, toggle } from '../widgets';
import type { Range, Widget } from '../widgets';
import { bindingsTab } from './bindings';
import type { BindingsTab } from './bindings';
import { hintBar, openDialog } from './common';
import type { Dialog, DialogAction } from './common';
import { MODE_INFO } from './title';
import type { ScreenView, UiContext } from './types';

export type SettingsTab = 'video' | 'controls' | 'bindings' | 'access' | 'gameplay';

const TABS: [SettingsTab, string][] = [
  ['video', 'Video'], ['controls', 'Controls'], ['bindings', 'Bindings'], ['access', 'Accessibility'], ['gameplay', 'Gameplay'],
];

const pct = (v: number) => `${Math.round(v * 100)}%`;
const times = (v: number) => `${v.toFixed(2)}×`;
const degPerSec = (v: number) => `${Math.round((v * 180) / Math.PI)}°/s`;
const seconds = (v: number) => `${v.toFixed(2)} s`;
const SQUAD_CHOICES = [3, 4, 6, 9, 12, 16, 20];

let lastTab: SettingsTab = 'video';

export function settingsScreen(ctx: UiContext): ScreenView {
  const { app, store } = ctx.deps;
  const defaults = defaultSettings();
  let tab: SettingsTab = lastTab;
  let widgets: Widget[] = [];
  let bindings: BindingsTab | null = null;
  let dialog: Dialog | null = null;
  const extras: (() => void)[] = [];

  const notice = h('p', 'wl-notice wl-off', 'Settings cannot be saved here (browser storage is blocked). Changes last until you close the tab.');
  notice.setAttribute('role', 'status');
  const updateNotice = () => notice.classList.toggle('wl-off', store.persisted);

  let pending = 0;
  let appliedAt = 0;
  const applyNow = () => {
    pending = 0;
    appliedAt = performance.now();
    app.settingsChanged();
    updateNotice();
    for (const w of widgets) w.refresh();
    for (const f of extras) f();
  };
  /** Live slider drags are applied at most ten times a second. */
  const apply = (live = false) => {
    window.clearTimeout(pending);
    pending = 0;
    const wait = 100 - (performance.now() - appliedAt);
    if (!live || wait <= 0) applyNow();
    else pending = window.setTimeout(applyNow, wait);
  };

  const root = h('section', 'wl-screen wl-dim wl-settings');
  root.setAttribute('aria-label', 'Settings');
  const body = h('div', 'wl-settings-body');
  body.setAttribute('role', 'tabpanel');

  const addRow = (label: string, control: Widget | { el: HTMLElement }, hint?: string | HTMLElement) => {
    if ('refresh' in control) widgets.push(control);
    const hintEl = typeof hint === 'string' ? h('span', 'wl-row-hint', hint) : hint;
    const left = h('div', 'wl-row-label', h('span', 'wl-row-name', label), hintEl ?? null);
    const r = h('div', 'wl-row', left, h('div', 'wl-row-control', control.el));
    r.dataset.navrow = '';
    left.addEventListener('click', () => ctx.nav.focus(control.el.matches('[data-nav]') ? control.el : control.el.querySelector<HTMLElement>('[data-nav]')));
    body.append(r);
    return r;
  };
  const section = (text: string) => body.append(h('h3', 'wl-section', text));

  const range = (label: string, r: Range, format: (v: number) => string, get: () => number, set: (v: number) => void, fallback: number, hint?: string) =>
    addRow(label, slider(ctx.nav, label, r, format, get, (v, live) => {
      set(v);
      apply(live);
    }, fallback), hint);

  const flag = (label: string, get: () => boolean, set: (v: boolean) => void, hint?: string) =>
    addRow(label, toggle(ctx.nav, label, get, (v) => {
      set(v);
      apply();
    }), hint);

  function pick<T>(label: string, options: [T, string][], get: () => T, set: (v: T) => void, hint?: string | HTMLElement) {
    return addRow(label, choice<T>(ctx.nav, label, () => options.map(([value, l]) => ({ value, label: l })), get, (v) => {
      set(v);
      apply();
    }), hint);
  }

  function videoTab(): void {
    const v = () => store.settings.video;
    pick<VideoSettings['quality']>('Quality', [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']], () => v().quality, (q) => (v().quality = q), 'Shadows, particles and draw distance.');
    range('Resolution scale', { min: 0.5, max: 1, step: 0.05 }, pct, () => v().resolutionScale, (x) => (v().resolutionScale = x), defaults.video.resolutionScale);
    pick<VideoSettings['fpsCap']>('Frame rate cap', [[0, 'Match display'], [30, '30 fps'], [60, '60 fps'], [120, '120 fps']], () => v().fpsCap, (c) => (v().fpsCap = c));
    range('Field of view', { min: 70, max: 120, step: 1 }, (x) => `${x}°`, () => v().fov, (x) => (v().fov = x), defaults.video.fov, 'Horizontal, at 16:9.');
    flag('Performance readout', () => v().showStats, (x) => (v().showStats = x), 'Frames per second and draw calls.');
  }

  function controlsTab(): void {
    const c = () => store.settings.controls;
    const d = defaults.controls;
    section('Mouse');
    range('Mouse sensitivity', { min: 0.1, max: 4, step: 0.05 }, (v) => v.toFixed(2), () => c().mouseSensitivity, (v) => (c().mouseSensitivity = v), d.mouseSensitivity);
    flag('Invert mouse Y', () => c().mouseInvertY, (v) => (c().mouseInvertY = v));
    section('Aiming');
    range('Aim-down-sights speed', { min: 0.2, max: 2, step: 0.05 }, times, () => c().adsSensitivity, (v) => (c().adsSensitivity = v), d.adsSensitivity, 'Mouse and stick, while aiming.');
    range('Scoped speed', { min: 0.1, max: 2, step: 0.05 }, times, () => c().scopeSensitivity, (v) => (c().scopeSensitivity = v), d.scopeSensitivity, 'For zoomed optics.');
    section('Controller look');
    range('Turn speed', { min: 1, max: 7, step: 0.1 }, degPerSec, () => c().padYawSpeed, (v) => (c().padYawSpeed = v), d.padYawSpeed);
    range('Look up/down speed', { min: 0.6, max: 5, step: 0.1 }, degPerSec, () => c().padPitchSpeed, (v) => (c().padPitchSpeed = v), d.padPitchSpeed);
    flag('Invert controller Y', () => c().padInvertY, (v) => (c().padInvertY = v));
    range('Turn boost', { min: 1, max: 2.5, step: 0.05 }, times, () => c().padAccel, (v) => (c().padAccel = v), d.padAccel, 'Extra turn speed while the stick is held fully.');
    range('Turn boost delay', { min: 0, max: 1.5, step: 0.05 }, seconds, () => c().padAccelTime, (v) => (c().padAccelTime = v), d.padAccelTime);
    range('Response curve', { min: 1, max: 3.5, step: 0.1 }, (v) => v.toFixed(1), () => c().responseExponent, (v) => (c().responseExponent = v), d.responseExponent, 'Higher gives finer control near the centre.');
    range('Aim slowdown', { min: 0, max: 0.9, step: 0.05 }, (v) => (v <= 0 ? 'Off' : pct(v)), () => c().aimSlow, (v) => (c().aimSlow = v), d.aimSlow, 'Slows stick turning near visible enemies. Never moves your aim.');
    section('Sticks and triggers');
    range('Look inner dead zone', { min: 0, max: 0.4, step: 0.01 }, pct, () => c().lookInnerDeadzone, (v) => (c().lookInnerDeadzone = v), d.lookInnerDeadzone, 'Raise if the view drifts.');
    range('Look outer dead zone', { min: 0.6, max: 1, step: 0.01 }, pct, () => c().lookOuterDeadzone, (v) => (c().lookOuterDeadzone = v), d.lookOuterDeadzone);
    range('Move inner dead zone', { min: 0, max: 0.4, step: 0.01 }, pct, () => c().moveInnerDeadzone, (v) => (c().moveInnerDeadzone = v), d.moveInnerDeadzone);
    range('Move outer dead zone', { min: 0.6, max: 1, step: 0.01 }, pct, () => c().moveOuterDeadzone, (v) => (c().moveOuterDeadzone = v), d.moveOuterDeadzone);
    range('Trigger press point', { min: 0.1, max: 0.95, step: 0.05 }, pct, () => c().triggerPress, (v) => {
      c().triggerPress = v;
      c().triggerRelease = Math.max(0.05, Math.min(c().triggerRelease, Number((v - 0.05).toFixed(2))));
    }, d.triggerPress);
    range('Trigger release point', { min: 0.05, max: 0.9, step: 0.05 }, pct, () => c().triggerRelease, (v) => {
      c().triggerRelease = v;
      c().triggerPress = Math.min(0.95, Math.max(c().triggerPress, Number((v + 0.05).toFixed(2))));
    }, d.triggerRelease);
    section('Movement');
    pick<ControlSettings['sprintMode']>('Sprint (keyboard)', [['hold', 'Hold'], ['toggle', 'Toggle']], () => c().sprintMode, (v) => (c().sprintMode = v));
    pick<ControlSettings['padSprintMode']>('Sprint (controller)', [['hold', 'Hold'], ['toggle', 'Toggle']], () => c().padSprintMode, (v) => (c().padSprintMode = v));
    pick<ControlSettings['crouchMode']>('Crouch', [['hold', 'Hold'], ['toggle', 'Toggle']], () => c().crouchMode, (v) => (c().crouchMode = v));
    flag('Auto-sprint', () => c().autoSprint, (v) => (c().autoSprint = v), 'Sprint whenever you move forward.');
  }

  function accessTab(): void {
    const a = () => store.settings.access;
    range('Interface size', { min: 0.75, max: 1.5, step: 0.05 }, pct, () => a().uiScale, (v) => (a().uiScale = v), defaults.access.uiScale);
    flag('High contrast', () => a().highContrast, (v) => (a().highContrast = v), 'Solid panels and bolder outlines.');
    flag('Reduced motion', () => a().reducedMotion, (v) => (a().reducedMotion = v), 'Less view movement and no interface animation.');
    flag('Reduced flashing', () => a().reducedFlash, (v) => (a().reducedFlash = v), 'Softer hit, damage and explosion feedback.');
    flag('Damage numbers', () => a().damageNumbers, (v) => (a().damageNumbers = v));
    flag('Extra visual effects', () => a().extraEffects, (v) => (a().extraEffects = v), 'Screen tints and decorative particles.');
    flag('Ability descriptions on HUD', () => a().abilityDetails, (v) => (a().abilityDetails = v));
    flag('Sound direction cues', () => a().soundIndicators, (v) => (a().soundIndicators = v), 'Arcs toward unseen enemy footsteps, gunfire, revives, gadgets, blasts, clouds and breaking shields.');
  }

  function gameplayTab(): void {
    const g = () => store.settings.game;
    const blurb = h('span', 'wl-row-hint');
    const kit = h('div', 'wl-guide-row');
    const setBlurb = () => {
      const s = SPECIALISTS[g().specialist];
      setText(blurb, s.blurb);
      if (kit.dataset.spec === s.id) return;
      kit.dataset.spec = s.id;
      kit.replaceChildren(kitList(s.id));
    };
    setBlurb();
    extras.push(setBlurb);
    pick<SpecialistId>('Specialist', SPECIALIST_IDS.map((id) => [id, `${SPECIALISTS[id].name} · ${SPECIALISTS[id].title}`]), () => g().specialist, (v) => (g().specialist = v), blurb);
    body.append(kit);
    pick<GameplaySettings['difficulty']>('Bot difficulty', [['easy', 'Easy'], ['normal', 'Normal'], ['hard', 'Hard']], () => g().difficulty, (v) => (g().difficulty = v), 'Reaction and aim only. Health and damage never change.');
    flag('Wakes', () => g().wakes, (v) => (g().wakes = v), 'Turn off to replay the same seed without wakes.');
    flag('Third-party attack', () => g().thirdParty, (v) => (g().thirdParty = v), 'Breakwater training: another squad arrives mid-fight.');

    const squadOptions = (): [number, string][] => {
      const list = SQUAD_CHOICES.includes(g().squads) ? SQUAD_CHOICES : [...SQUAD_CHOICES, g().squads].sort((x, y) => x - y);
      return list.map((n) => [n, sizeLabel(n)]);
    };
    addRow('Trios size', choice<number>(ctx.nav, 'Trios size', () => squadOptions().map(([value, label]) => ({ value, label })), () => g().squads, (v) => {
      g().squads = v;
      apply();
    }), `The Wide Basin is 800 m across, for ${WIDE_FROM_SQUADS} squads and more. Smaller sizes play the 550 m Basin.`);

    const seedInput = h('input', 'wl-seed');
    seedInput.type = 'number';
    seedInput.min = '0';
    seedInput.max = '4294967295';
    seedInput.step = '1';
    seedInput.placeholder = 'Random';
    seedInput.setAttribute('aria-label', 'Match seed');
    const showSeed = () => {
      if (document.activeElement === seedInput && seedInput.value !== '') return;
      seedInput.value = g().seed ? String(g().seed) : '';
    };
    const setSeed = (v: number) => {
      g().seed = Math.max(0, Math.min(4294967295, Math.floor(v) || 0));
      apply();
    };
    seedInput.addEventListener('change', () => setSeed(Number(seedInput.value)));
    ctx.nav.register(seedInput, {
      activate: () => seedInput.select(),
      adjust: (d) => {
        setSeed(g().seed + d);
        seedInput.value = g().seed ? String(g().seed) : '';
        return true;
      },
      click: () => {},
    });
    extras.push(showSeed);
    showSeed();
    addRow('Match seed', { el: seedInput }, 'Empty picks a new seed every match. A fixed seed repeats the same match.');
    const seedButtons = h(
      'div',
      'wl-inline-buttons',
      button(ctx.nav, 'Random each match', () => setSeed(0), 'wl-small'),
      button(ctx.nav, 'Roll a fixed seed', () => setSeed(1 + Math.floor(Math.random() * 999999)), 'wl-small'),
    );
    const seedRow = h('div', 'wl-row wl-row-actions', h('div', 'wl-row-label'), h('div', 'wl-row-control', seedButtons));
    seedRow.dataset.navrow = '';
    body.append(seedRow);

    const modes = app.availableModes();
    pick<GameplaySettings['lastMode']>('Continue opens', modes.map((m) => [m, MODE_INFO[m].name]), () => g().lastMode, (v) => (g().lastMode = v));
    flag('Developer overlay', () => g().devOverlay, (v) => (g().devOverlay = v), 'Bot goals, sight and routes; [ ] or Watch bots on the pause menu to see through them. Keep it off for normal play.');
  }

  const BUILD: Record<Exclude<SettingsTab, 'bindings'>, () => void> = {
    video: videoTab, controls: controlsTab, access: accessTab, gameplay: gameplayTab,
  };

  const tabButtons = TABS.map(([id, label]) => {
    const b = button(ctx.nav, label, () => select(id, true), 'wl-tab');
    b.setAttribute('role', 'tab');
    b.dataset.tab = id;
    return b;
  });
  const tabBar = h('div', 'wl-tabs', ...tabButtons);
  tabBar.setAttribute('role', 'tablist');
  tabBar.dataset.navrow = '';

  const bumpers = [h('span', 'wl-tab-key'), h('span', 'wl-tab-key')];
  const resetButton = button(ctx.nav, 'Reset to defaults', () => resetTab(), 'wl-quiet');
  const done = button(ctx.nav, 'Done', () => ctx.back(), 'wl-primary');
  const footer = h('div', 'wl-button-row wl-settings-footer', resetButton, done);
  footer.dataset.navrow = '';
  const hints = hintBar(ctx, [['nav', 'Navigate'], ['adjust', 'Change'], ['confirm', 'Select'], ['tabs', 'Tabs'], ['back', 'Back']]);

  const card = h(
    'div',
    'wl-card wl-settings-card',
    h('div', 'wl-settings-head', h('h2', '', 'Settings'), h('div', 'wl-tabs-wrap', bumpers[0], tabBar, bumpers[1])),
    notice,
    body,
    footer,
  );
  root.append(h('div', 'wl-screen-center', card), hints.el);

  function select(next: SettingsTab, keepTabFocus: boolean): void {
    bindings?.dispose();
    tab = next;
    lastTab = next;
    widgets = [];
    extras.length = 0;
    bindings = null;
    body.textContent = '';
    body.scrollTop = 0;
    for (const b of tabButtons) {
      const on = b.dataset.tab === next;
      b.classList.toggle('wl-selected', on);
      b.setAttribute('aria-selected', String(on));
    }
    if (next === 'bindings') {
      bindings = bindingsTab({
        ctx,
        root,
        apply: () => apply(),
        dialog: (title, lines, actions) => showDialog(title, lines, actions),
      });
      body.append(...bindings.nodes);
      setText(resetButton, 'Reset all bindings');
    } else {
      BUILD[next]();
      setText(resetButton, `Reset ${TABS.find(([id]) => id === next)![1].toLowerCase()} to defaults`);
    }
    const tabButton = tabButtons.find((b) => b.dataset.tab === next)!;
    if (keepTabFocus) ctx.nav.focus(tabButton);
    else ctx.nav.focus(body.querySelector<HTMLElement>('[data-nav]') ?? tabButton);
  }

  function showDialog(title: string, lines: (Node | string)[], actions: DialogAction[]): void {
    dialog?.close();
    dialog = openDialog(ctx, root, title, lines, actions, () => (dialog = null));
  }

  function resetTab(): void {
    if (tab === 'bindings') {
      bindings?.confirmResetAll();
      return;
    }
    const name = TABS.find(([id]) => id === tab)![1].toLowerCase();
    const run = () => {
      const fresh = defaultSettings();
      if (tab === 'video') Object.assign(store.settings.video, fresh.video);
      else if (tab === 'controls') Object.assign(store.settings.controls, fresh.controls);
      else if (tab === 'access') Object.assign(store.settings.access, fresh.access);
      else if (tab === 'gameplay') Object.assign(store.settings.game, fresh.game);
      apply();
    };
    showDialog('Reset settings?', [`Restore every ${name} setting to its default.`], [
      { label: 'Reset', primary: true, run },
      { label: 'Cancel', run: () => {} },
    ]);
  }

  function step(d: -1 | 1): void {
    const i = TABS.findIndex(([id]) => id === tab);
    const onTab = !!ctx.nav.current?.classList.contains('wl-tab');
    select(TABS[(i + d + TABS.length) % TABS.length]![0], onTab);
  }

  const updateBumpers = () => {
    const d = ctx.glyphs.device;
    const keys = d === 'kbm' ? ['Q', 'E'] : d === 'dualsense' ? ['L1', 'R1'] : ['LB', 'RB'];
    bumpers.forEach((b, i) => setText(b, keys[i]!));
  };

  updateNotice();
  updateBumpers();
  // Content is built when the screen is attached so focus lands on a visible control.
  let built = false;

  return {
    el: root,
    initial: () => {
      if (!built) {
        built = true;
        select(tab, false);
      }
      return ctx.nav.current;
    },
    refresh: () => {
      updateNotice();
      for (const w of widgets) w.refresh();
      for (const f of extras) f();
      bindings?.refresh();
      hints.refresh();
      updateBumpers();
    },
    update: () => {
      hints.refresh();
      updateBumpers();
    },
    intent: (i: UiIntent) => {
      if (bindings?.capturing()) {
        if (i === 'back' || i === 'pause') bindings.cancelCapture();
        return true;
      }
      if (dialog) {
        if (i === 'back' || i === 'pause') dialog.cancel();
        return i !== 'navUp' && i !== 'navDown' && i !== 'navLeft' && i !== 'navRight' && i !== 'confirm';
      }
      if (i === 'tabPrev' || i === 'tabNext') {
        step(i === 'tabNext' ? 1 : -1);
        return true;
      }
      if (i === 'back' || i === 'pause') {
        ctx.back();
        return true;
      }
      return false;
    },
    dispose: () => {
      if (pending) {
        window.clearTimeout(pending);
        applyNow();
      }
      dialog?.close();
      bindings?.dispose();
    },
  };
}
