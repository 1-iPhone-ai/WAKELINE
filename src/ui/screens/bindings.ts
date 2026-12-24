/** Bindings tab: per-device profiles, layout presets, capture with conflict warnings, resets. */
import { ACTION_LABELS } from '../../config/settings';
import type { ActionId, Bindings, DeviceKind } from '../../config/settings';
import { assign, defaultsFor, presetBindings, presetOf, resetAction, sameBindings, unassign } from '../bindings-model';
import type { Assignment, PadPreset } from '../bindings-model';
import { h } from '../dom';
import { codeLabel, DEVICE_LABELS, fillKeycap, isPad } from '../glyphs';
import { button, choice } from '../widgets';
import type { DialogAction } from './common';
import type { UiContext } from './types';

const DEVICES: DeviceKind[] = ['kbm', 'xbox', 'dualsense', 'generic'];
const ACTIONS = Object.keys(ACTION_LABELS) as ActionId[];
const CAPTURE_SECONDS = 8;

export interface BindingsHost {
  ctx: UiContext;
  /** Screen root: dialogs and the capture card are placed over it. */
  root: HTMLElement;
  apply(): void;
  dialog(title: string, body: (Node | string)[], actions: DialogAction[]): void;
}

export interface BindingsTab {
  nodes: Node[];
  refresh(): void;
  capturing(): boolean;
  cancelCapture(): void;
  confirmResetAll(): void;
  dispose(): void;
}

export function bindingsTab(host: BindingsHost): BindingsTab {
  const { ctx } = host;
  const { input, store } = ctx.deps;
  let profile: DeviceKind = input.lastDevice();
  const bindings = (): Bindings => store.settings.bindings[profile];
  const commit = (next: Bindings) => {
    store.settings.bindings[profile] = next;
    host.apply();
    ctx.glyphs.invalidate();
    refresh();
  };

  const row = (label: string, control: HTMLElement, hint?: string) => {
    const r = h(
      'div',
      'wl-row',
      h('div', 'wl-row-label', h('span', 'wl-row-name', label), hint ? h('span', 'wl-row-hint', hint) : null),
      h('div', 'wl-row-control', control),
    );
    r.dataset.navrow = '';
    return r;
  };

  const profileChoice = choice<DeviceKind>(
    ctx.nav,
    'Controls for',
    () => DEVICES.map((d) => ({ value: d, label: DEVICE_LABELS[d] })),
    () => profile,
    (d) => {
      profile = d;
      refresh();
    },
  );

  const applyPreset = (preset: PadPreset) => commit(presetBindings(preset));
  const presetChoice = choice<PadPreset | 'custom'>(
    ctx.nav,
    'Layout',
    () => {
      const options: { value: PadPreset | 'custom'; label: string }[] = [
        { value: 'default', label: 'Default' },
        { value: 'bumper', label: 'Bumper jumper' },
      ];
      if (presetOf(bindings(), profile) === 'custom') options.push({ value: 'custom', label: 'Custom' });
      return options;
    },
    () => presetOf(bindings(), profile),
    (p) => {
      if (p === 'custom') return;
      if (presetOf(bindings(), profile) !== 'custom') applyPreset(p);
      else {
        host.dialog('Replace your layout?', ['This discards the custom bindings for this controller.'], [
          { label: 'Replace', primary: true, run: () => applyPreset(p) },
          { label: 'Keep mine', run: () => {} },
        ]);
      }
    },
  );
  const presetRow = row('Layout', presetChoice.el, 'Bumper jumper puts jump and slide on the bumpers.');

  const note = h('p', 'wl-note');
  const header = h('div', 'wl-bind-row wl-bind-head', h('span', '', 'Action'), h('span', '', 'Primary'), h('span', '', 'Alternate'), h('span'));

  interface Slot {
    el: HTMLButtonElement;
    key: HTMLElement;
  }
  const slots = new Map<ActionId, Slot[]>();
  const list = ACTIONS.map((action) => {
    const pair: Slot[] = [0, 1].map((slot) => {
      const key = h('kbd', 'wl-key');
      const b = button(ctx.nav, [key], () => startCapture(action, slot), 'wl-bind-slot');
      return { el: b, key };
    });
    slots.set(action, pair);
    const reset = button(ctx.nav, '↺', () => resetOne(action), 'wl-bind-reset');
    reset.setAttribute('aria-label', `Reset ${ACTION_LABELS[action]}`);
    reset.title = 'Reset to default';
    const r = h('div', 'wl-bind-row wl-row', h('span', 'wl-bind-name', ACTION_LABELS[action]), pair[0]!.el, pair[1]!.el, reset);
    r.dataset.navrow = '';
    r.dataset.action = action;
    return r;
  });

  function refresh(): void {
    profileChoice.refresh();
    presetRow.classList.toggle('wl-off', !isPad(profile));
    presetChoice.refresh();
    note.textContent = isPad(profile)
      ? 'On a controller, Interact also reloads when nothing is in reach. Bind "Reload only" to split them. Swap and Holster share a button (tap / hold).'
      : 'Keys, mouse buttons and the wheel can be bound. Escape cancels a capture.';
    const b = bindings();
    for (const [action, pair] of slots) {
      const codes = b[action] ?? [];
      pair.forEach((slot, i) => {
        const code = codes[i];
        fillKeycap(slot.key, code ? codeLabel(code, profile) : '—', profile);
        slot.key.classList.toggle('wl-unbound', !code);
        slot.el.setAttribute('aria-label', `${ACTION_LABELS[action]}, ${i ? 'alternate' : 'primary'}: ${code ? codeLabel(code, profile) : 'not bound'}`);
      });
    }
  }

  const names = (actions: ActionId[]) => actions.map((a) => ACTION_LABELS[a]).join(', ');
  const labels = (b: Bindings, a: ActionId) => (b[a] ?? []).map((c) => codeLabel(c, profile)).join(' / ') || 'no control';

  function blockedDialog(action: ActionId): void {
    host.dialog('Pause needs a control', [`That would leave "${ACTION_LABELS[action]}" with no control. Bind it to something else first.`], [
      { label: 'OK', primary: true, run: () => {} },
    ]);
  }

  function applyAssignment(result: Assignment, action: ActionId, code: string): void {
    if (result.blocked) {
      blockedDialog(result.blocked);
      return;
    }
    if (!result.changed.length) {
      commit(result.next);
      return;
    }
    const lines = h('ul', 'wl-swap-list');
    for (const other of result.changed) lines.append(h('li', '', `${ACTION_LABELS[other]} → ${labels(result.next, other)}`));
    lines.prepend(h('li', '', `${ACTION_LABELS[action]} → ${labels(result.next, action)}`));
    host.dialog('Already in use', [`${codeLabel(code, profile)} is bound to ${names(result.changed)}. Swap them?`, lines], [
      { label: 'Swap', primary: true, run: () => commit(result.next) },
      { label: 'Cancel', run: () => {} },
    ]);
  }

  function resetOne(action: ActionId): void {
    const result = resetAction(bindings(), action, profile);
    if (result.blocked) {
      blockedDialog(result.blocked);
      return;
    }
    if (sameBindings(result.next, bindings())) return;
    commit(result.next);
    if (result.changed.length) ctx.toast(`Also updated: ${result.changed.map((a) => `${ACTION_LABELS[a]} (${labels(result.next, a)})`).join(', ')}`);
  }

  // Capture overlay.
  let capture: { token: number; el: HTMLElement; timer: number } | null = null;
  let tokens = 0;

  function closeCapture(): void {
    if (!capture) return;
    window.clearInterval(capture.timer);
    capture.el.remove();
    capture = null;
    ctx.nav.setScope(host.root);
  }

  function cancelCapture(): void {
    if (!capture) return;
    closeCapture();
    input.cancelCapture();
    ctx.guardInput(250);
    input.latch();
  }

  function startCapture(action: ActionId, slot: number): void {
    if (capture) return;
    const device = profile;
    const token = ++tokens;
    const origin = slots.get(action)![slot]!.el;
    const countdown = h('p', 'wl-capture-count', `Cancels in ${CAPTURE_SECONDS} s`);
    const prompt = isPad(device)
      ? `Press a button on your ${DEVICE_LABELS[device] === 'Other controller' ? 'controller' : DEVICE_LABELS[device]}.`
      : 'Press a key, mouse button or wheel direction.';
    const card = h('div', 'wl-card wl-dialog', h('h3', '', `${ACTION_LABELS[action]} · ${slot ? 'alternate' : 'primary'}`), h('p', 'wl-capture-prompt', prompt), countdown);
    const actions = h('div', 'wl-button-row');
    actions.dataset.navrow = '';
    if (isPad(device)) actions.append(button(ctx.nav, 'Cancel', cancelCapture));
    else card.append(h('p', 'wl-note', slot ? 'Escape cancels. Delete or Backspace clears this slot.' : 'Escape cancels.'));
    card.append(actions);
    const el = h('div', 'wl-dialog-shade wl-capture', card);
    el.setAttribute('role', 'alertdialog');
    let left = CAPTURE_SECONDS;
    const started = performance.now();
    const timer = window.setInterval(() => {
      const s = Math.ceil(CAPTURE_SECONDS - (performance.now() - started) / 1000);
      if (s !== left) {
        left = s;
        countdown.textContent = `Cancels in ${Math.max(0, s)} s`;
      }
      if (s <= 0) cancelCapture();
    }, 200);
    host.root.append(el);
    ctx.nav.setScope(el);
    capture = { token, el, timer };
    // Held buttons (including the one that started this) must be released first.
    input.latch();
    input.captureBinding(device).then(
      (code) => {
        if (!capture || capture.token !== token) return;
        closeCapture();
        ctx.guardInput(250);
        input.latch();
        ctx.nav.focus(origin);
        if (code === null) return;
        if (slot === 1 && (code === 'Delete' || code === 'Backspace')) {
          const result = unassign(store.settings.bindings[device], action, slot);
          if (!result.blocked) commit(result.next);
          return;
        }
        if (code === 'Escape' && action !== 'pause') return;
        profile = device;
        applyAssignment(assign(store.settings.bindings[device], action, slot, code), action, code);
      },
      () => {
        if (!capture || capture.token !== token) return;
        closeCapture();
        ctx.nav.focus(origin);
      },
    );
  }

  const confirmResetAll = () => {
    host.dialog('Reset bindings?', [`Restore the default ${DEVICE_LABELS[profile].toLowerCase()} bindings.`], [
      { label: 'Reset all', primary: true, run: () => commit(defaultsFor(profile)) },
      { label: 'Cancel', run: () => {} },
    ]);
  };

  refresh();
  return {
    nodes: [row('Controls for', profileChoice.el, 'Each device keeps its own profile.'), presetRow, note, header, ...list],
    refresh,
    capturing: () => capture !== null,
    cancelCapture,
    confirmResetAll,
    dispose: cancelCapture,
  };
}
