/**
 * What you carry. Read-only outside Trios; there you also pick up, drop, equip and hand things to
 * a squadmate, with every action sent to the simulation.
 */
import type { UiFrame, UiIntent } from '../../app/contracts';
import { CONSUMABLES, VITALS } from '../../config/tuning';
import type { ConsumableKind } from '../../config/tuning';
import { WEAPONS } from '../../config/weapons';
import { hdistance } from '../../core/math';
import { eyePos, magazineSize } from '../../sim/actor';
import type { InventoryOp } from '../../sim/commands';
import { BACKPACK, backpackStacks, itemName, roomFor, slotsUsed, stackItem } from '../../sim/items/inventory';
import type { Stack } from '../../sim/items/inventory';
import { inLootReach, LOOT } from '../../sim/items/loot';
import type { Sim } from '../../sim/sim';
import type { Actor, GroundItem } from '../../sim/types';
import { AMMO_NAMES, attachmentList, compareItem, EFFECT } from '../compare';
import { h, setText } from '../dom';
import { fillKeycap, keycap } from '../glyphs';
import { itemIcon, weaponIcon } from '../icons';
import { SegBar } from '../hud/status';
import { button } from '../widgets';
import type { ScreenView, UiContext } from './types';

/** Most ground items listed at once. */
const NEARBY = 12;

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
  const attachments = attachmentList(w.att);
  card.append(
    h('span', 'wl-inv-slot', inHand ? `Slot ${slot + 1} · in hand` : `Slot ${slot + 1}`),
    h('span', 'wl-inv-art', weaponIcon(w.id)),
    h('span', 'wl-inv-name', def.name),
    h('span', 'wl-inv-role', def.role),
    h('span', 'wl-inv-ammo', h('b', '', String(w.ammo)), ` / ${magazineSize(w)} · ${AMMO_NAMES[def.ammo]} reserve ${a.ammo[def.ammo]}`),
    h('span', 'wl-inv-mods', attachments || 'No attachments'),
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
    a.maxShield, a.backpack, a.life].join('|');

const distanceTo = (a: Actor, g: GroundItem): number => hdistance(a.pos, g.pos);

/** Ground items within reach, nearest first. */
function nearby(sim: Sim, a: Actor): GroundItem[] {
  return sim.items.filter((g) => inLootReach(sim, a, g.pos)).sort((x, y) => distanceTo(a, x) - distanceTo(a, y)).slice(0, NEARBY);
}

/** Squadmates close enough, and in sight, to be handed something. */
function helpers(sim: Sim, a: Actor): Actor[] {
  return sim.actors.filter(
    (t) => t.squad === a.squad && t.id !== a.id && t.life === 'alive' && hdistance(a.pos, t.pos) <= LOOT.transferReach && sim.world.lineClear(eyePos(a), eyePos(t)),
  );
}

const cratesInReach = (sim: Sim, a: Actor): number => sim.crates.filter((c) => !c.opened && inLootReach(sim, a, c.pos)).length;

const stackName = (s: Stack): string => itemName(stackItem(s.kind, s.count));

const stackArt = (s: Stack): Node => {
  if (s.kind === 'light' || s.kind === 'heavy' || s.kind === 'shells') return h('span', `wl-inv-ammo-art wl-${s.kind}`, AMMO_NAMES[s.kind]);
  return itemIcon(s.kind);
};

/** Interactive columns for Trios. Each row's buttons carry a key so focus survives a rebuild. */
function triosContent(ctx: UiContext, sim: Sim, a: Actor): Node[] {
  const active = a.life === 'alive';
  const act = (inv: InventoryOp) => ctx.deps.app.act({ type: 'inventory', inv });
  const action = (key: string, text: string, run: () => void, enabled = true): HTMLButtonElement => {
    const b = button(ctx.nav, text, run, 'wl-small');
    b.dataset.key = key;
    // Menu navigation passes over disabled controls and they cannot be activated.
    if (!enabled || !active) b.setAttribute('aria-disabled', 'true');
    return b;
  };
  const row = (cls: string, ...children: Node[]): HTMLElement => {
    const el = h('div', cls, ...children);
    el.dataset.navrow = '';
    return el;
  };
  const section = (name: string, sub: string, ...children: Node[]): HTMLElement =>
    h('section', 'wl-inv-col', h('h3', '', name, h('span', 'wl-inv-col-sub', sub)), ...children);

  const weapons: Node[] = [0, 1].map((slot) => {
    const w = a.weapons[slot];
    const card = weaponCard(a, slot);
    if (!w) return card;
    const inHand = slot === a.active && !a.holstered;
    card.append(
      row(
        'wl-inv-actions',
        action(`w:${slot}:equip`, inHand ? 'In hand' : 'Equip', () => act({ op: 'equip', index: slot }), !inHand),
        action(`w:${slot}:drop`, 'Drop', () => act({ op: 'dropWeapon', slot })),
      ),
    );
    return card;
  });

  const mates = helpers(sim, a);
  const stacks = backpackStacks(a).map((s, i) =>
    row(
      'wl-inv-row',
      h('span', 'wl-inv-row-art', stackArt(s)),
      h('span', 'wl-inv-row-text', h('span', 'wl-inv-row-name', stackName(s))),
      action(`s:${i}:drop`, 'Drop', () => act({ op: 'drop', slot: i })),
      ...mates.map((m) => action(`s:${i}:give:${m.id}`, `Give ${m.name}`, () => act({ op: 'transfer', slot: i, to: m.id }), roomFor(m, s.kind) > 0)),
    ),
  );
  for (let i = stacks.length; i < a.backpack; i++) stacks.push(h('div', 'wl-inv-row wl-inv-free', 'Empty slot'));

  const ground: Node[] = nearby(sim, a).map((g) => {
    const c = compareItem(a, g.item);
    const text = h('span', 'wl-inv-row-text', h('span', 'wl-inv-row-name', itemName(g.item)), h('span', `wl-inv-row-detail wl-${c.tone}`, c.detail));
    if (c.blocked) text.append(h('span', 'wl-inv-row-blocked', c.blocked));
    return row('wl-inv-row', text, action(`g:${g.id}:take`, 'Take', () => act({ op: 'pickup', itemId: g.id }), !c.blocked));
  });
  const crates = cratesInReach(sim, a);
  if (crates) {
    ground.push(h('p', 'wl-inv-note', 'A sealed crate is in reach: close this and press ', keycap(ctx.glyphs.get('interact'), ctx.glyphs.device), ' to open it.'));
  }
  if (!ground.length) ground.push(h('p', 'wl-inv-note', 'Nothing within reach.'));

  const give = mates.length ? `Hand over to ${mates.map((m) => m.name).join(' or ')}` : 'Stand by a squadmate to hand things over';
  return [
    section('Weapons', '', ...weapons),
    section(`Backpack ${slotsUsed(a)} / ${a.backpack}`, a.backpack > BACKPACK.base ? 'Large pack' : give, ...stacks, ...(a.backpack > BACKPACK.base ? [h('p', 'wl-inv-note', give)] : [])),
    section('Within reach', '', ...ground),
  ];
}

export function inventoryScreen(ctx: UiContext): ScreenView {
  const body = h('div', 'wl-inv-body');
  const close = button(ctx.nav, 'Close', () => ctx.closeOverlay(), 'wl-primary');
  const closeKey = h('kbd', 'wl-key');
  const footer = h('div', 'wl-button-row', h('span', 'wl-hint', closeKey, 'Close'), close);
  footer.dataset.navrow = '';
  const shield = new SegBar('wl-shieldbar');
  const health = new SegBar('wl-healthbar');
  const shieldText = h('span', 'wl-num');
  const healthText = h('span', 'wl-num');
  const vitals = h(
    'div',
    'wl-inv-vitals wl-off',
    h('div', 'wl-bar-row', h('span', 'wl-inv-vital-name', 'Shield'), shield.el, shieldText),
    h('div', 'wl-bar-row', h('span', 'wl-inv-vital-name', 'Health'), health.el, healthText),
  );
  const note = h('p', 'wl-inv-note wl-off');
  const card = h('div', 'wl-card wl-inv-card', h('h2', '', 'Inventory'), vitals, note, body, footer);
  const el = h('section', 'wl-screen wl-dim wl-inventory', h('div', 'wl-screen-center', card));
  el.setAttribute('aria-label', 'Inventory');

  let shown = '';

  const enabled = ':not([aria-disabled="true"])';
  const columns = () => [...body.querySelectorAll<HTMLElement>('.wl-inv-col')];
  const rowsOf = (column: Element | undefined) => [...(column?.querySelectorAll('[data-navrow]') ?? [])];

  /** Rebuild the body, keeping the focus on the same control, or the one now in its place. */
  const replace = (nodes: Node[]) => {
    const focused = ctx.nav.current;
    const held = focused && body.contains(focused) ? focused : null;
    const column = held ? columns().findIndex((c) => c.contains(held)) : -1;
    const at = held ? rowsOf(columns()[column]).indexOf(held.closest('[data-navrow]')!) : -1;
    const key = held?.dataset.key;
    body.textContent = '';
    body.append(...nodes);
    if (!held) return;
    const same = key ? body.querySelector<HTMLElement>(`[data-key="${key}"]${enabled}`) : null;
    // Otherwise whatever moved up into its place, but never onto the other gun's Drop.
    const list = column > 0 ? rowsOf(columns()[column]) : [];
    const near = list[Math.min(at, list.length - 1)]?.querySelector<HTMLElement>(`[data-nav]${enabled}`);
    ctx.nav.ensure(same ?? near ?? close);
  };

  const update = (frame: UiFrame) => {
    fillKeycap(closeKey, ctx.glyphs.get('inventory'), ctx.glyphs.device);
    const sim = frame.sim;
    const a = sim && frame.view ? sim.actor(frame.view.actorId) : undefined;
    if (!sim || !a) return;
    const interactive = sim.rules.id === 'trios' && !frame.view?.spectating;
    card.classList.toggle('wl-trios', interactive);
    vitals.classList.toggle('wl-off', !interactive);
    note.classList.toggle('wl-off', !interactive || a.life === 'alive');
    if (interactive) {
      shield.set(a.shield, Math.max(1, a.maxShield), frame.dt);
      health.set(a.health, VITALS.health, frame.dt);
      setText(shieldText, a.maxShield ? `${Math.ceil(a.shield)} / ${a.maxShield}` : 'None');
      setText(healthText, `${Math.ceil(a.health)} / ${VITALS.health}`);
      setText(note, 'You are down: nothing can be moved until you are up.');
      const near = nearby(sim, a);
      const sig = [
        signature(a), helpers(sim, a).map((m) => `${m.id}:${slotsUsed(m)}`).join(), cratesInReach(sim, a), ctx.glyphs.version,
        near.map((g) => `${g.id}:${itemName(g.item)}:${compareItem(a, g.item).detail}:${compareItem(a, g.item).blocked}`).join(),
      ].join('|');
      if (sig === shown) return;
      shown = sig;
      replace(triosContent(ctx, sim, a));
      return;
    }
    const sig = `${signature(a)}|${Math.ceil(a.shield)}|${Math.ceil(a.health)}`;
    if (sig === shown) return;
    shown = sig;
    body.textContent = '';
    body.append(...content(a));
  };
  const initialFrame = ctx.frame();
  if (initialFrame) update(initialFrame);

  /** Shoulder buttons (or Q and E) jump between the columns. */
  const jump = (d: -1 | 1) => {
    const all = columns();
    const from = all.findIndex((c) => c.contains(ctx.nav.current));
    for (let step = 1; step <= all.length; step++) {
      const column = all[(Math.max(from, 0) + d * step + all.length * 2) % all.length]!;
      const target = column.querySelector<HTMLElement>(`[data-nav]${enabled}`);
      if (target) {
        ctx.nav.focus(target);
        return;
      }
    }
  };

  return {
    el,
    // Start on picking up, the usual reason to open this; never on a button that throws something away.
    initial: () => body.querySelector<HTMLElement>(`[data-key^="g:"]${enabled}`) ?? close,
    update,
    intent: (i: UiIntent) => {
      if (i === 'inventory' || i === 'back' || i === 'pause') {
        ctx.closeOverlay();
        return true;
      }
      if (i === 'map') {
        ctx.show('map');
        return true;
      }
      if (i === 'tabPrev' || i === 'tabNext') {
        jump(i === 'tabNext' ? 1 : -1);
        return true;
      }
      return false;
    },
  };
}
