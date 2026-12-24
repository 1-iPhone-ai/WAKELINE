/** Read-only view of what you carry. */
import type { UiFrame } from '../../app/contracts';
import { CONSUMABLES } from '../../config/tuning';
import type { ConsumableKind } from '../../config/tuning';
import { WEAPONS } from '../../config/weapons';
import { magazineSize } from '../../sim/actor';
import type { Actor } from '../../sim/types';
import { h } from '../dom';
import { fillKeycap } from '../glyphs';
import { itemIcon, weaponIcon } from '../icons';
import { button } from '../widgets';
import type { ScreenView, UiContext } from './types';

const EFFECT: Record<ConsumableKind, string> = {
  cell: 'Restores 25 shield', pack: 'Restores all shield', dressing: 'Restores 40 health',
};
const AMMO_NAMES = { light: 'Light', heavy: 'Heavy', shells: 'Shells' } as const;
const ATTACHMENT_NAMES: Record<string, string> = { reflex: 'Reflex sight', scope: 'Scope', extended: 'Extended magazine', grip: 'Handling grip' };

function weaponCard(a: Actor, slot: number): HTMLElement {
  const w = a.weapons[slot];
  const card = h('div', 'wl-inv-weapon');
  if (!w) {
    card.classList.add('wl-empty');
    card.append(h('span', 'wl-inv-slot', `Slot ${slot + 1}`), h('span', 'wl-inv-name', 'Empty'));
    return card;
  }
  const def = WEAPONS[w.id];
  const inHand = slot === a.active && !a.holstered;
  card.classList.toggle('wl-active', inHand);
  const attachments = Object.values(w.att).map((v) => ATTACHMENT_NAMES[String(v)] ?? String(v));
  card.append(
    h('span', 'wl-inv-slot', inHand ? `Slot ${slot + 1} · in hand` : `Slot ${slot + 1}`),
    h('span', 'wl-inv-art', weaponIcon(w.id)),
    h('span', 'wl-inv-name', def.name),
    h('span', 'wl-inv-role', def.role),
    h('span', 'wl-inv-ammo', h('b', '', String(w.ammo)), ` / ${magazineSize(w)} · ${AMMO_NAMES[def.ammo]} reserve ${a.ammo[def.ammo]}`),
    h('span', 'wl-inv-mods', attachments.length ? attachments.join(', ') : 'No attachments'),
  );
  return card;
}

function content(a: Actor): Node[] {
  const items = h('div', 'wl-inv-items');
  for (const kind of Object.keys(CONSUMABLES) as ConsumableKind[]) {
    const c = CONSUMABLES[kind];
    const tile = h(
      'div',
      'wl-inv-item',
      itemIcon(kind),
      h('span', 'wl-inv-count', `×${a.items[kind]}`),
      h('span', 'wl-inv-name', c.label),
      h('span', 'wl-inv-role', EFFECT[kind]),
      h('span', 'wl-inv-role', `Takes ${c.time}\u00a0s`),
    );
    tile.classList.toggle('wl-empty', a.items[kind] <= 0);
    items.append(tile);
  }
  for (const kind of ['frag', 'cloud'] as const) {
    const count = kind === 'frag' ? a.frags : a.clouds;
    const tile = h(
      'div',
      'wl-inv-item',
      itemIcon(kind),
      h('span', 'wl-inv-count', `×${count}`),
      h('span', 'wl-inv-name', kind === 'frag' ? 'Fragmentation charge' : 'Sight cloud'),
      h('span', 'wl-inv-role', a.throwable === kind ? 'Selected to throw' : kind === 'frag' ? 'Timed blast' : 'Blocks sight'),
    );
    tile.classList.toggle('wl-empty', count <= 0);
    tile.classList.toggle('wl-active', a.throwable === kind);
    items.append(tile);
  }
  const vitals = h(
    'dl',
    'wl-stats',
    h('div', 'wl-stat', h('dt', '', 'Shield'), h('dd', '', `${Math.ceil(a.shield)} / ${a.maxShield}`)),
    h('div', 'wl-stat', h('dt', '', 'Health'), h('dd', '', `${Math.ceil(a.health)}`)),
    ...(['light', 'heavy', 'shells'] as const).map((t) => h('div', 'wl-stat', h('dt', '', `${AMMO_NAMES[t]} ammo`), h('dd', '', String(a.ammo[t])))),
    h('div', 'wl-stat', h('dt', '', 'Backpack'), h('dd', '', `${a.backpack} slots`)),
  );
  return [h('div', 'wl-inv-weapons', weaponCard(a, 0), weaponCard(a, 1)), items, vitals];
}

const signature = (a: Actor): string =>
  [a.active, a.holstered, a.weapons.map((w) => (w ? `${w.id}:${w.ammo}:${Object.values(w.att).join()}` : '-')).join(),
    a.items.cell, a.items.pack, a.items.dressing, a.frags, a.clouds, a.throwable, a.ammo.light, a.ammo.heavy, a.ammo.shells,
    Math.ceil(a.shield), Math.ceil(a.health), a.maxShield, a.backpack].join('|');

export function inventoryScreen(ctx: UiContext): ScreenView {
  const body = h('div', 'wl-inv-body');
  const close = button(ctx.nav, 'Close', () => ctx.closeOverlay(), 'wl-primary');
  const closeKey = h('kbd', 'wl-key');
  const footer = h('div', 'wl-button-row', h('span', 'wl-hint', closeKey, 'Close'), close);
  footer.dataset.navrow = '';
  const card = h('div', 'wl-card wl-inv-card', h('h2', '', 'Inventory'), body, footer);
  const el = h('section', 'wl-screen wl-dim wl-inventory', h('div', 'wl-screen-center', card));
  el.setAttribute('aria-label', 'Inventory');

  let shown = '';
  const update = (frame: UiFrame) => {
    fillKeycap(closeKey, ctx.glyphs.get('inventory'), ctx.glyphs.device);
    const a = frame.sim && frame.view ? frame.sim.actor(frame.view.actorId) : undefined;
    if (!a) return;
    const sig = signature(a);
    if (sig === shown) return;
    shown = sig;
    body.textContent = '';
    body.append(...content(a));
  };
  const initialFrame = ctx.frame();
  if (initialFrame) update(initialFrame);

  return {
    el,
    initial: () => close,
    update,
    intent: (i) => {
      if (i === 'inventory' || i === 'back' || i === 'pause') {
        ctx.closeOverlay();
        return true;
      }
      if (i === 'map') {
        ctx.show('map');
        return true;
      }
      return false;
    },
  };
}
