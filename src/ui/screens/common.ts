/** Pieces shared by menu screens: control hints and modal dialogs. */
import { codeLabel, keycap } from '../glyphs';
import { h } from '../dom';
import { button } from '../widgets';
import type { UiContext } from './types';

export type HintKind = 'nav' | 'adjust' | 'confirm' | 'back' | 'tabs' | 'spectate';

function hintKeys(kind: HintKind, ctx: UiContext): string[] {
  const device = ctx.glyphs.device;
  if (device === 'kbm') {
    switch (kind) {
      case 'nav': return ['↑', '↓'];
      case 'adjust': return ['←', '→'];
      case 'confirm': return ['Enter'];
      case 'back': return ['Esc'];
      case 'tabs': return ['Q', 'E'];
      case 'spectate': return ['Q', 'E'];
    }
  }
  const pad = (i: number) => codeLabel(`B${i}`, device);
  switch (kind) {
    case 'nav': return ['D-pad'];
    case 'adjust': return ['◀', '▶'];
    case 'confirm': return [pad(0)];
    case 'back': return [pad(1)];
    case 'tabs': return [pad(4), pad(5)];
    case 'spectate': return [pad(4), pad(5)];
  }
}

export function hintBar(ctx: UiContext, items: [HintKind, string][]): { el: HTMLElement; refresh(): void } {
  const el = h('div', 'wl-hints');
  let version = -1;
  const refresh = () => {
    if (version === ctx.glyphs.version) return;
    version = ctx.glyphs.version;
    el.textContent = '';
    for (const [kind, label] of items) {
      const item = h('span', 'wl-hint');
      for (const k of hintKeys(kind, ctx)) item.append(keycap(k, ctx.glyphs.device));
      item.append(label);
      el.append(item);
    }
  };
  refresh();
  return { el, refresh };
}

export interface DialogAction {
  label: string;
  primary?: boolean;
  run(): void;
}

export interface Dialog {
  el: HTMLElement;
  close(): void;
  cancel(): void;
}

/**
 * A modal card over `host`. It takes over focus; Back runs `onCancel`. Closing restores the
 * previous focus scope (the screen root).
 */
export function openDialog(
  ctx: UiContext,
  host: HTMLElement,
  title: string,
  body: (Node | string)[],
  actions: DialogAction[],
  onClose: () => void,
): Dialog {
  const previous = ctx.nav.current;
  const card = h('div', 'wl-card wl-dialog');
  card.setAttribute('role', 'alertdialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-label', title);
  const el = h('div', 'wl-dialog-shade', card);
  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    el.remove();
    ctx.nav.setScope(host);
    onClose();
    if (previous && previous.isConnected) ctx.nav.focus(previous);
  };
  const buttons = h('div', 'wl-button-row');
  buttons.dataset.navrow = '';
  let primary: HTMLElement | null = null;
  for (const a of actions) {
    const b = button(ctx.nav, a.label, () => {
      close();
      a.run();
    }, a.primary ? 'wl-primary' : '');
    if (a.primary) primary = b;
    buttons.append(b);
  }
  const text = h('div', 'wl-dialog-body');
  for (const line of body) text.append(typeof line === 'string' ? h('p', '', line) : line);
  card.append(h('h3', '', title), text, buttons);
  host.append(el);
  ctx.nav.setScope(el);
  ctx.nav.ensure(primary);
  return { el, close, cancel: close };
}
