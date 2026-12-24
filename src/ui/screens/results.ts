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

type Column = (typeof COLUMNS)[number];

const columnsOf = (summary: MatchSummary): Column[] =>
  COLUMNS.filter((c) => c.key !== 'returns' || summary.mode === 'trios' || summary.rows.some((r) => r.returns > 0));

function tableShell(columns: Column[], first: string, cls = ''): HTMLElement {
  const wrap = h('div', `wl-table ${cls}`.trim());
  wrap.style.setProperty('--cols', String(columns.length));
  wrap.setAttribute('role', 'table');
  const head = h('div', 'wl-tr wl-thead', h('span', '', first), ...columns.map((c) => h('span', '', c.label)));
  head.setAttribute('role', 'row');
  wrap.append(head);
  return wrap;
}

/** Trios: your own line and your squad's, readable without scrolling the field. */
function ownTable(summary: MatchSummary): HTMLElement | null {
  const me = summary.rows.find((r) => r.you);
  if (!me) return null;
  const columns = columnsOf(summary);
  const squad = summary.rows.filter((r) => r.squad === me.squad);
  const wrap = tableShell(columns, '', 'wl-results-own');
  const line = (name: string, value: (c: Column) => number) => {
    const row = h('div', 'wl-tr', h('span', '', name), ...columns.map((c) => h('span', '', String(value(c)))));
    row.setAttribute('role', 'row');
    wrap.append(row);
  };
  line('You', (c) => Number(me[c.key] ?? 0));
  line('Your squad', (c) => squad.reduce((t, r) => t + Number(r[c.key] ?? 0), 0));
  return wrap;
}

/** "#2 of 6" for the Trios headline. */
function placementLine(summary: MatchSummary): HTMLElement | null {
  const place = summary.rows.find((r) => r.you)?.placement;
  if (summary.mode !== 'trios' || place === undefined) return null;
  return h('p', 'wl-placement', h('b', '', `#${place}`), ` of ${new Set(summary.rows.map((r) => r.squad)).size}`);
}

/** The placement has its own line, so the subtitle says who won, or why nobody did. */
function afterPlacement(summary: MatchSummary): string {
  const reason = summary.subtitle.replace(/^Placed \d+ of \d+ · /, '');
  if (summary.outcome !== 'loss' || reason !== 'Last squad standing') return reason;
  const mine = summary.rows.find((r) => r.you)?.squad ?? 0;
  const winner = summary.rows.find((r) => r.placement === 1);
  return winner ? `${squadStyle(winner.squad, mine).name} was the last squad standing` : reason;
}

function table(summary: MatchSummary, ctx: UiContext): HTMLElement {
  const rows = summary.rows;
  const mine = rows.find((r) => r.you)?.squad ?? 0;
  const columns = columnsOf(summary);
  const bySquad = new Map<number, SummaryRow[]>();
  for (const r of rows) {
    const list = bySquad.get(r.squad);
    if (list) list.push(r);
    else bySquad.set(r.squad, [r]);
  }
  const squads = [...bySquad.entries()].sort(
    ([a, x], [b, y]) => (x[0]!.placement ?? 99) - (y[0]!.placement ?? 99) || Number(b === mine) - Number(a === mine) || a - b,
  );
  const wrap = tableShell(columns, 'Player');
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
    const trios = summary.mode === 'trios';
    for (const s of summary.stats) {
      if (trios && s.label === 'Rounds') continue;
      stats.append(h('div', 'wl-stat', h('dt', '', s.label), h('dd', '', s.value)));
    }
    const scroller = h('div', 'wl-table-scroll', table(summary, ctx));
    const placed = placementLine(summary);
    const subtitle = placed ? afterPlacement(summary) : summary.subtitle;
    const own = trios ? ownTable(summary) : null;
    card.append(outcome, ...(placed ? [placed] : []), h('p', 'wl-subtitle', subtitle), ...(own ? [own] : []), scroller, stats, buttons);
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
