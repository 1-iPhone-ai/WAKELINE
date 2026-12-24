/** Spectate controls after elimination. The view stays clear; only a bottom bar is added. */
import type { UiFrame, UiIntent } from '../../app/contracts';
import { squadStyle } from '../../config/teams';
import { h, setStyle, setText } from '../dom';
import { patternBadge } from '../icons';
import { button } from '../widgets';
import { hintBar } from './common';
import type { ScreenView, UiContext } from './types';

export function eliminatedScreen(ctx: UiContext): ScreenView {
  const { app } = ctx.deps;
  // The pointer is needed for the buttons.
  document.exitPointerLock?.();

  let lastStep = 0;
  const spectate = (d: -1 | 1) => {
    const now = performance.now();
    if (now - lastStep < 60) return;
    lastStep = now;
    app.spectate(d);
  };
  const prev = button(ctx.nav, '‹ Previous', () => spectate(-1));
  const next = button(ctx.nav, 'Next ›', () => spectate(1), 'wl-primary');
  const results = button(ctx.nav, 'Results', () => ctx.show('results', { summary: ctx.frame()?.summary ?? null }));
  const restart = button(ctx.nav, 'Restart', () => app.restart());
  const title = button(ctx.nav, 'Quit to title', () => app.quitToMenu());
  results.classList.add('wl-off');
  const row = h('div', 'wl-button-row', prev, next, results, restart, title);
  row.dataset.navrow = '';

  const badge = h('span', 'wl-elim-badge');
  const name = h('strong', 'wl-elim-name');
  const squadName = h('span', 'wl-elim-squad');
  const watching = h('p', 'wl-elim-watch', h('span', '', 'Spectating'), badge, name, squadName);
  const heading = h('h2', '', 'You were eliminated');
  const hints = hintBar(ctx, [['spectate', 'Switch player'], ['confirm', 'Select']]);
  const bar = h('div', 'wl-card wl-elim-bar', heading, watching, row);
  const el = h('section', 'wl-screen wl-eliminated', bar, hints.el);
  el.setAttribute('aria-label', 'Eliminated');

  let patternShown = '';
  const update = (frame: UiFrame) => {
    hints.refresh();
    const hasSummary = !!frame.summary;
    if (hasSummary === results.classList.contains('wl-off')) {
      results.classList.toggle('wl-off', !hasSummary);
      restart.classList.toggle('wl-off', hasSummary);
      ctx.nav.ensure(hasSummary ? results : next);
    }
    const sim = frame.sim;
    const view = frame.view;
    const watched = sim && view?.spectating ? sim.actor(view.actorId) : undefined;
    watching.classList.toggle('wl-off', !watched);
    if (!watched || !sim) return;
    const me = sim.actors.find((a) => a.human);
    const style = squadStyle(watched.squad, me?.squad ?? 0);
    if (patternShown !== style.pattern) {
      patternShown = style.pattern;
      badge.textContent = '';
      badge.append(patternBadge(style.pattern));
    }
    setStyle(watching, '--squad', style.color);
    setText(name, watched.name);
    setText(squadName, style.name);
  };

  return {
    el,
    initial: () => next,
    update,
    refresh: () => hints.refresh(),
    intent: (i: UiIntent) => {
      if (i === 'spectatePrev' || i === 'tabPrev') {
        spectate(-1);
        return true;
      }
      if (i === 'spectateNext' || i === 'tabNext') {
        spectate(1);
        return true;
      }
      if (i === 'pause') {
        app.pause();
        return true;
      }
      if (i === 'restart') {
        // Only where a fresh start is cheap (or the match is over); never by accident mid-match.
        if (ctx.frame()?.summary || ctx.deps.store.settings.game.lastMode === 'drill') app.restart();
        return true;
      }
      return i === 'back' || i === 'map' || i === 'inventory';
    },
  };
}
