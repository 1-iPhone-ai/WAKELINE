/**
 * Spectate controls after elimination. The view stays clear; only a bottom bar is added. It says
 * whether a squadmate can still bring you back and, once a Trios squad is wiped, offers to run the
 * rest of the match straight through to the results.
 */
import type { UiFrame, UiIntent } from '../../app/contracts';
import { squadStyle } from '../../config/teams';
import { clock, h, setClass, setShown, setStyle, setText } from '../dom';
import { patternBadge } from '../icons';
import { placement, returnStatus, squadsAlive } from '../match-info';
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
  const skip = button(ctx.nav, 'Skip to results', () => app.skipToResults(), 'wl-primary');
  const cancel = button(ctx.nav, 'Stop and watch', () => app.cancelSkip(), 'wl-primary');
  const results = button(ctx.nav, 'Results', () => ctx.show('results', { summary: ctx.frame()?.summary ?? null }));
  const restart = button(ctx.nav, 'Restart', () => app.restart());
  const title = button(ctx.nav, 'Quit to title', () => app.quitToMenu());
  for (const b of [skip, cancel, results]) b.classList.add('wl-off');
  const row = h('div', 'wl-button-row', prev, next, skip, cancel, results, restart, title);
  row.dataset.navrow = '';

  const badge = h('span', 'wl-elim-badge');
  const name = h('strong', 'wl-elim-name');
  const squadName = h('span', 'wl-elim-squad');
  const watching = h('p', 'wl-elim-watch', h('span', '', 'Spectating'), badge, name, squadName);
  const heading = h('h2', '', 'You were eliminated');
  const status = h('p', 'wl-elim-status wl-off');
  status.setAttribute('role', 'status');
  const fill = h('i');
  const progress = h('div', 'wl-elim-progress wl-off', fill);
  const hints = hintBar(ctx, [['spectate', 'Switch player'], ['confirm', 'Select']]);
  const bar = h('div', 'wl-card wl-elim-bar', heading, status, progress, watching, row);
  const el = h('section', 'wl-screen wl-eliminated', bar, hints.el);
  el.setAttribute('aria-label', 'Eliminated');

  let patternShown = '';
  let stage = '';
  let skipping = false;

  /** Which buttons make sense now; focus moves to the main one when that changes. */
  const arrange = (hasSummary: boolean, canSkip: boolean) => {
    const to = skipping ? 'skipping' : hasSummary ? 'over' : canSkip ? 'wiped' : 'watching';
    if (to === stage) return;
    stage = to;
    setShown(prev, !skipping);
    setShown(next, !skipping);
    setShown(skip, canSkip);
    setShown(cancel, skipping);
    setShown(results, hasSummary);
    setShown(restart, !hasSummary && !skipping);
    setClass(next, 'wl-primary', !canSkip && !hasSummary);
    ctx.nav.focus(skipping ? cancel : hasSummary ? results : canSkip ? skip : next);
  };

  const describe = (frame: UiFrame) => {
    const sim = frame.sim;
    const me = sim?.actors.find((a) => a.human);
    const hasSummary = !!frame.summary;
    const wiped = !!me && !!sim && sim.outSquads.has(me.squad);
    skipping = !!frame.skipping;
    arrange(hasSummary, !!sim && sim.rules.id === 'trios' && wiped && !hasSummary && !skipping);
    if (!sim || !me) return;

    let headline = 'You were eliminated';
    let text = '';
    let tone = 'lost';
    let done: number | null = null;
    if (skipping) {
      const left = squadsAlive(sim);
      headline = 'Finishing the match';
      text = `${clock(sim.time)} played · ${left} ${left === 1 ? 'squad' : 'squads'} left`;
      tone = 'waiting';
    } else if (wiped && sim.rules.id === 'trios') {
      const p = placement(sim, me.squad);
      headline = `Your squad is out · #${p.place} of ${p.of}`;
      text = hasSummary ? '' : 'Watch the others, or skip ahead to the results.';
    } else if (!hasSummary) {
      const back = returnStatus(sim, me);
      if (back) ({ text, tone, progress: done } = back);
    }
    setText(heading, headline);
    setText(status, text);
    setShown(status, !!text);
    if (status.dataset.tone !== tone) status.dataset.tone = tone;
    setShown(progress, done !== null);
    if (done !== null) setStyle(fill, 'transform', `scaleX(${done.toFixed(3)})`);
  };

  const update = (frame: UiFrame) => {
    hints.refresh();
    describe(frame);
    const sim = frame.sim;
    const view = frame.view;
    const watched = sim && view?.spectating && !skipping ? sim.actor(view.actorId) : undefined;
    setShown(watching, !!watched);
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
    initial: () => (stage === 'skipping' ? cancel : stage === 'over' ? results : stage === 'wiped' ? skip : next),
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
      if (i === 'back' && skipping) {
        app.cancelSkip();
        return true;
      }
      return i === 'back' || i === 'map' || i === 'inventory';
    },
  };
}
