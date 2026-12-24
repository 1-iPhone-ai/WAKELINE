/** Shown for the few seconds it takes to build a big map and teach the bots its ground. */
import { h } from '../dom';
import type { ScreenView, ShowData, UiContext } from './types';

export function loadingScreen(_ctx: UiContext, data: ShowData | undefined): ScreenView {
  const card = h(
    'div',
    'wl-card wl-loading-card',
    h('h2', '', data?.message ?? 'Loading'),
    h('p', 'wl-card-sub', 'Laying out the districts and teaching the bots the ground. A few seconds.'),
    h('div', 'wl-loading-bar', h('i')),
  );
  card.setAttribute('role', 'status');
  const el = h('section', 'wl-screen wl-dim wl-loading', h('div', 'wl-screen-center', card));
  el.setAttribute('aria-label', 'Loading');
  // Nothing to press: swallow everything until the match starts.
  return { el, intent: () => true };
}
