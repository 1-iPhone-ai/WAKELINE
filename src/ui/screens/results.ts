/** Round/match results: placements, grouped squads with you highlighted, and quick replay. */
import type { MatchSummary, SummaryRow } from '../../app/contracts';
import { squadStyle } from '../../config/teams';
import { h } from '../dom';
import { patternBadge } from '../icons';
import { button } from '../widgets';
import { hintBar } from './common';
import type { ScreenView, ShowData, UiContext } from './types';

const COLUMNS: { key: keyof SummaryRow; label: string }[] = [
  { key: 'damage', label: 'Damage' },
  { key: 'downs', label: 'Downs' },
  { key: 'elims', label: 'Elims' },
  { key: 'assists', label: 'Assists' },
  { key: 'revives', label: 'Revives' },
  { key: 'returns', label: 'Returns' },
];

function table(summary: MatchSummary, ctx: UiContext): HTMLElement {
  const rows = summary.rows;
  const mine = rows.find((r) => r.you)?.squad ?? 0;
  const columns = COLUMNS.filter((c) => c.key !== 'returns' || summary.mode === 'trios' || rows.some((r) => r.returns > 0));
  const bySquad = new Map<number, SummaryRow[]>();
  for (const r of rows) {
    const list = bySquad.get(r.squad);
    if (list) list.push(r);
    else bySquad.set(r.squad, [r]);
  }
  const squads = [...bySquad.entries()].sort(
    ([a, x], [b, y]) => (x[0]!.placement ?? 99) - (y[0]!.placement ?? 99) || Number(b === mine) - Number(a === mine) || a - b,
  );
  const wrap = h('div', 'wl-table');
  wrap.style.setProperty('--cols', String(columns.length));
  wrap.setAttribute('role', 'table');
  const head = h('div', 'wl-tr wl-thead', h('span', '', 'Player'), ...columns.map((c) => h('span', '', c.label)));
  head.setAttribute('role', 'row');
  wrap.append(head);
  for (const [squad, members] of squads) {
    const style = squadStyle(squad, mine);
    const placement = members[0]!.placement;
    const title = h('div', 'wl-squad-title', patternBadge(style.pattern), h('span', 'wl-squad-name', style.name));
    if (placement !== undefined && bySquad.size > 1) title.append(h('span', 'wl-squad-place', `#${placement}`));
    const group = h('div', 'wl-squad-group', title);
    group.style.setProperty('--squad', style.color);
    group.classList.toggle('wl-mine', squad === mine);
    group.setAttribute('role', 'rowgroup');
    for (const r of [...members].sort((a, b) => b.damage - a.damage)) {
      const name = h('span', 'wl-player', r.name);
      if (r.you && r.name !== 'You') name.append(h('span', 'wl-you-tag', 'You'));
      const row = h('div', 'wl-tr', name, ...columns.map((c) => h('span', '', String(r[c.key] ?? 0))));
      row.classList.toggle('wl-you', r.you);
      row.setAttribute('role', 'row');
      group.append(row);
    }
    ctx.nav.register(group, {});
    wrap.append(group);
  }
  return wrap;
}

export function resultsScreen(ctx: UiContext, data: ShowData | undefined): ScreenView {
  const { app } = ctx.deps;
  const card = h('div', 'wl-card wl-results-card');
  const again = button(ctx.nav, 'Play again', () => app.restart(), 'wl-primary');
  const toTitle = button(ctx.nav, 'Title', () => app.quitToMenu());
  const buttons = h('div', 'wl-button-row', again, toTitle);
  buttons.dataset.navrow = '';
  const hints = hintBar(ctx, [['nav', 'Navigate'], ['confirm', 'Select']]);
  const el = h('section', 'wl-screen wl-dim wl-results', h('div', 'wl-screen-center', card), hints.el);
  el.setAttribute('aria-label', 'Match results');

  let built = false;
  const build = (summary: MatchSummary) => {
    built = true;
    card.textContent = '';
    const outcome = h('h2', 'wl-outcome', summary.title);
    outcome.dataset.outcome = summary.outcome;
    const stats = h('dl', 'wl-stats');
    for (const s of summary.stats) stats.append(h('div', 'wl-stat', h('dt', '', s.label), h('dd', '', s.value)));
    const scroller = h('div', 'wl-table-scroll', table(summary, ctx));
    card.append(outcome, h('p', 'wl-subtitle', summary.subtitle), scroller, stats, buttons);
    el.dataset.outcome = summary.outcome;
  };

  const initialSummary = data?.summary ?? ctx.frame()?.summary ?? null;
  if (initialSummary) build(initialSummary);
  else card.append(h('h2', 'wl-outcome', 'Match over'), buttons);

  return {
    el,
    initial: () => again,
    update: (frame) => {
      hints.refresh();
      if (!built && frame.summary) {
        build(frame.summary);
        ctx.nav.ensure(again);
      }
    },
    refresh: () => hints.refresh(),
    intent: (i) => {
      if (i === 'restart') {
        app.restart();
        return true;
      }
      if (i === 'back' || i === 'pause') {
        ctx.nav.focus(toTitle);
        return true;
      }
      return false;
    },
  };
}
