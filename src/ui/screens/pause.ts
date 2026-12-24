/** Pause menu with a short movement reminder. */
import { h } from '../dom';
import { RichText } from '../glyphs';
import { button } from '../widgets';
import { hintBar } from './common';
import type { ScreenView, ShowData, UiContext } from './types';

const TIPS = [
  'Press {sprint} to sprint, then {crouch} to slide.',
  'Jump out of a long, fast slide with {jump} to leave a wake your squad can ride.',
  'Tap {ping} to mark, double-tap for danger, hold for squad calls.',
  'Hold {interact} beside a downed squadmate to revive them.',
];

export function pauseScreen(ctx: UiContext, data: ShowData | undefined): ScreenView {
  const { app } = ctx.deps;
  const resume = button(ctx.nav, 'Resume', () => app.resume(), 'wl-primary');
  const menu = h(
    'div',
    'wl-menu-list',
    resume,
    button(ctx.nav, 'Restart', () => app.restart()),
    button(ctx.nav, 'Settings', () => ctx.show('settings')),
    button(ctx.nav, 'Quit to title', () => app.quitToMenu()),
  );
  const message = h('p', 'wl-pause-message', data?.message ?? '');
  message.classList.toggle('wl-off', !data?.message);
  message.setAttribute('role', 'status');
  const headline = h('p', 'wl-card-sub');
  const card = h('div', 'wl-card wl-pause-card', h('h2', '', 'Paused'), headline, message, menu);

  const tips = TIPS.map((t) => ({ text: t, rich: new RichText(h('li', '')) }));
  const tipCard = h('div', 'wl-card wl-tips', h('h3', '', 'Moving together'), h('ul', '', ...tips.map((t) => t.rich.el)));
  const hints = hintBar(ctx, [['nav', 'Navigate'], ['confirm', 'Select'], ['back', 'Resume']]);
  const el = h('section', 'wl-screen wl-dim wl-pause', h('div', 'wl-screen-center', card, tipCard), hints.el);
  el.setAttribute('aria-label', 'Paused');

  const refresh = () => {
    for (const t of tips) t.rich.set(t.text, ctx.glyphs);
    hints.refresh();
    const hud = ctx.frame()?.hud;
    headline.textContent = hud?.headline && !hud.headline.includes('{') ? hud.headline : '';
    headline.classList.toggle('wl-off', !headline.textContent);
  };
  refresh();
  return {
    el,
    initial: () => resume,
    refresh,
    update: () => {
      for (const t of tips) t.rich.set(t.text, ctx.glyphs);
      hints.refresh();
    },
    intent: (i) => {
      if (i === 'back' || i === 'pause') {
        app.resume();
        return true;
      }
      if (i === 'restart') {
        // The shortcut only where restarting is the point; elsewhere use the button.
        const mode = ctx.deps.store.settings.game.lastMode; // the app records it on start
        if (mode === 'range' || mode === 'drill') app.restart();
        return true;
      }
      return false;
    },
  };
}
