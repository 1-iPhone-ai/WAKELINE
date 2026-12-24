/** What taking an item would change, in one line: for loot prompts and the inventory. No DOM. */
import { CONSUMABLES } from '../config/tuning';
import type { ConsumableKind } from '../config/tuning';
import { WEAPONS } from '../config/weapons';
import type { AmmoType } from '../config/weapons';
import { magazineSize } from '../sim/actor';
import { whyNot } from '../sim/items/loot';
import type { Actor, Attachments, Item, WeaponState } from '../sim/types';

export const EFFECT: Record<ConsumableKind, string> = {
  cell: 'Restores 25 shield', pack: 'Restores all shield', dressing: 'Restores 40 health',
};
export const AMMO_NAMES: Record<AmmoType, string> = { light: 'Light', heavy: 'Heavy', shells: 'Shells' };
export const ATTACHMENT_NAMES: Record<string, string> = { reflex: 'Reflex sight', scope: 'Scope', extended: 'Extended magazine', grip: 'Handling grip' };

export interface Comparison {
  /** Short facts, set against what is carried. */
  detail: string;
  tone: 'better' | 'worse' | 'plain';
  /** Why it cannot be taken right now. */
  blocked: string | null;
}

const weaponFacts = (w: WeaponState): string => {
  const d = WEAPONS[w.id];
  return `${d.damage}${d.pellets > 1 ? `×${d.pellets}` : ''} dmg · ${d.rpm} rpm · mag ${magazineSize(w)}`;
};

export const attachmentList = (att: Attachments): string => Object.values(att).map((v) => ATTACHMENT_NAMES[String(v)] ?? String(v)).join(', ');

/** The slot a picked-up attachment goes to, chosen the way pickUp chooses it. */
function fittingSlot(a: Actor, item: Extract<Item, { type: 'attachment' }>): number | undefined {
  const order = [a.active, 1 - a.active];
  return (
    order.find((i) => a.weapons[i] && !a.weapons[i]!.att[item.slot]) ??
    order.find((i) => a.weapons[i] && a.weapons[i]!.att[item.slot] !== item.value)
  );
}

function facts(a: Actor, item: Item): Omit<Comparison, 'blocked'> {
  switch (item.type) {
    case 'weapon': {
      // Attachments are already part of the item's name.
      const free = a.weapons.indexOf(null);
      const current = a.weapons[a.active];
      const yours = free >= 0 || !current ? `goes in slot ${Math.max(0, free) + 1}` : `your ${WEAPONS[current.id].name}: ${weaponFacts(current)}`;
      return { detail: `${weaponFacts(item.weapon)} · ${yours}`, tone: 'plain' };
    }
    case 'ammo': {
      const users = a.weapons.filter((w) => w && WEAPONS[w.id].ammo === item.ammo).map((w) => WEAPONS[w!.id].name);
      return { detail: `You carry ${a.ammo[item.ammo]} · ${users.length ? `feeds ${users.join(', ')}` : 'no weapon of yours uses it'}`, tone: 'plain' };
    }
    case 'consumable':
      return { detail: `You carry ${a.items[item.kind]} · ${EFFECT[item.kind]} in ${CONSUMABLES[item.kind].time} s`, tone: 'plain' };
    case 'throwable':
      return { detail: `You carry ${item.kind === 'frag' ? a.frags : a.clouds}`, tone: 'plain' };
    case 'shield': {
      if (!a.maxShield) return { detail: 'You have no shield', tone: 'better' };
      const max = item.max - a.maxShield;
      const charge = Math.round(item.charge) - Math.round(a.shield);
      const tone = max >= 0 && charge >= 0 && (max || charge) ? 'better' : max <= 0 && charge <= 0 && (max || charge) ? 'worse' : 'plain';
      const signed = (n: number) => (n > 0 ? `+${n}` : `−${-n}`);
      return { detail: `${max ? `${signed(max)} capacity` : 'Same capacity'}, ${charge ? `${signed(charge)} charge` : 'same charge'}`, tone };
    }
    case 'attachment': {
      const slot = fittingSlot(a, item);
      if (slot === undefined) return { detail: 'Your weapons have it already', tone: 'plain' };
      const w = a.weapons[slot]!;
      const old = w.att[item.slot];
      return {
        detail: `Fits your ${WEAPONS[w.id].name}${old ? `, replacing ${ATTACHMENT_NAMES[old] ?? old}` : ''}`,
        tone: old ? 'plain' : 'better',
      };
    }
    case 'backpack':
      return { detail: `${item.size} slots · yours has ${a.backpack}`, tone: item.size > a.backpack ? 'better' : 'worse' };
  }
}

export function compareItem(a: Actor, item: Item): Comparison {
  return { ...facts(a, item), blocked: whyNot(a, item) };
}
