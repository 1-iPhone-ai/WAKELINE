/** Title screen over the live arena view. Offers only the modes the app reports as playable. */
import type { ModeId } from '../../app/contracts';
import { GAME_TITLE } from '../../config/game';
import { SPECIALIST_IDS, SPECIALISTS } from '../../config/specialists';
import type { SpecialistId } from '../../config/specialists';
import { basinPhrase, experimentalSize, squadCount } from '../../maps/trios-maps';
import { h } from '../dom';
import { specialistIcon, wakeRibbon } from '../icons';
import { kitList } from '../kit';
import { button, choice } from '../widgets';
import { hintBar } from './common';
import type { ScreenView, UiContext } from './types';

/** The Trios line under its menu button: the size set, the basin it plays on and whether it is tested. */
export function triosBlurb(squads: number): string {
  const size = `${squadCount(squads)} squads of three on ${basinPhrase(squads)}`;
  return `${size}. ${experimentalSize(squads) ? 'Experimental size.' : 'Last squad standing.'}`;
}

export const MODE_INFO: Record<ModeId, { name: string; blurb: string }> = {
  range: { name: 'Range', blurb: 'Learn the moves, try every gun, reset in one press.' },
  skirmish: { name: 'Breakwater', blurb: '3v3, best of three, with two bot squadmates.' },
  drill: { name: 'Rescue drill', blurb: 'A squadmate is down behind the winch. Get them up.' },
  trios: { name: 'Trios', blurb: 'Six squads on the salt basin. Last squad standing.' },
};

function specialistCard(id: SpecialistId): Node[] {
  const s = SPECIALISTS[id];
  const card = h(
    'span',
    'wl-spec-card',
    h('span', 'wl-spec-emblem', specialistIcon(id)),
    h(
      'span',
      'wl-spec-text',
      h('span', 'wl-spec-name', s.name, h('span', 'wl-spec-role', s.title)),
      h('span', 'wl-spec-kit', `${s.tactical.name} · ${s.ultimate.name}`),
    ),
  );
  card.style.setProperty('--spec', s.accent);
  return [card];
}

export function titleScreen(ctx: UiContext): ScreenView {
  const { app, store } = ctx.deps;
  const modes = app.availableModes();
  const game = () => store.settings.game;
  const start = (mode: ModeId) => {
    game().lastMode = mode;
    app.settingsChanged();
    app.startMode(mode);
  };

  const menu = h('nav', 'wl-menu-list wl-title-menu');
  menu.setAttribute('aria-label', 'Main menu');
  const last = modes.includes(game().lastMode) ? game().lastMode : modes[0];
  let first: HTMLElement | null = null;
  let lastSub: HTMLElement | null = null;
  let triosSub: HTMLElement | null = null;
  const blurb = (mode: ModeId) => (mode === 'trios' ? triosBlurb(game().squads) : MODE_INFO[mode].blurb);
  const continueSub = () => (last ? `${MODE_INFO[last].name} · ${SPECIALISTS[game().specialist].name}` : '');
  if (last) {
    lastSub = h('span', 'wl-btn-sub', continueSub());
    first = button(ctx.nav, [h('span', 'wl-btn-title', 'Continue'), lastSub], () => start(last), 'wl-primary wl-continue');
    menu.append(first);
  }
  menu.append(h('div', 'wl-menu-label', 'Play'));
  for (const mode of modes) {
    const sub = h('span', 'wl-btn-sub', blurb(mode));
    if (mode === 'trios') triosSub = sub;
    const b = button(ctx.nav, [h('span', 'wl-btn-title', MODE_INFO[mode].name), sub], () => start(mode), 'wl-mode');
    b.dataset.mode = mode;
    menu.append(b);
    first ??= b;
  }

  // What the chosen specialist does, beside the menu.
  const kit = h('aside', 'wl-card wl-guide-panel');
  kit.setAttribute('aria-label', 'Specialist kit');
  const showKit = () => {
    const s = SPECIALISTS[game().specialist];
    if (kit.dataset.spec === s.id) return;
    kit.dataset.spec = s.id;
    kit.replaceChildren(h('h3', '', `${s.name} · ${s.title}`), kitList(s.id));
  };
  showKit();

  menu.append(h('div', 'wl-menu-label', 'Specialist'));
  const spec = choice<SpecialistId>(
    ctx.nav,
    'Specialist',
    () => SPECIALIST_IDS.map((id) => ({ value: id, label: SPECIALISTS[id].name })),
    () => game().specialist,
    (v) => {
      game().specialist = v;
      app.settingsChanged();
      showKit();
    },
    specialistCard,
  );
  spec.el.classList.add('wl-spec-choice');
  menu.append(spec.el);
  menu.append(button(ctx.nav, [h('span', 'wl-btn-title', 'Settings')], () => ctx.show('settings'), 'wl-quiet'));

  const hints = hintBar(ctx, [['nav', 'Navigate'], ['adjust', 'Change'], ['confirm', 'Select']]);
  const column = h(
    'div',
    'wl-title-column',
    h('h1', 'wl-logo', GAME_TITLE),
    wakeRibbon(),
    h('p', 'wl-tagline', 'Slide. Jump. Leave a wake your squad can ride.'),
    menu,
  );
  const el = h('section', 'wl-screen wl-title', column, kit, hints.el);
  el.setAttribute('aria-label', `${GAME_TITLE} main menu`);
  return {
    el,
    initial: () => first,
    refresh: () => {
      spec.refresh();
      showKit();
      if (lastSub) lastSub.textContent = continueSub();
      if (triosSub) triosSub.textContent = blurb('trios');
      hints.refresh();
    },
    update: () => hints.refresh(),
  };
}
