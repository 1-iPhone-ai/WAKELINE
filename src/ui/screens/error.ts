/** Load and runtime failures, always with a way forward. */
import { h } from '../dom';
import { button } from '../widgets';
import { hintBar } from './common';
import type { ScreenView, ShowData, UiContext } from './types';

export function errorScreen(ctx: UiContext, data: ShowData | undefined): ScreenView {
  const { app } = ctx.deps;
  document.exitPointerLock?.();
  const attempt = (fn: () => void) => () => {
    try {
      fn();
    } catch (err) {
      console.error(err);
      location.reload();
    }
  };
  const retry = button(ctx.nav, 'Retry', attempt(() => app.restart()), 'wl-primary');
  const row = h(
    'div',
    'wl-button-row',
    retry,
    button(ctx.nav, 'Quit to title', attempt(() => app.quitToMenu())),
    button(ctx.nav, 'Reload page', () => location.reload()),
  );
  row.dataset.navrow = '';
  const message = h('p', 'wl-error-message', data?.message ?? 'An unknown error occurred.');
  const card = h('div', 'wl-card wl-error-card', h('h2', '', 'Something broke'), message, row);
  card.setAttribute('role', 'alert');
  const hints = hintBar(ctx, [['nav', 'Navigate'], ['confirm', 'Select']]);
  const el = h('section', 'wl-screen wl-dim wl-error', h('div', 'wl-screen-center', card), hints.el);
  return { el, initial: () => retry, update: () => hints.refresh(), refresh: () => hints.refresh() };
}
