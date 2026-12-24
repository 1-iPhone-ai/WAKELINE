/**
 * A specialist's kit in plain words: what each part does, how long its effect lasts and how long it
 * takes to recharge, and how long a deployed one has left.
 */
import { SPECIALISTS } from '../config/specialists';
import type { AbilityDef, SpecialistId } from '../config/specialists';
import type { Sim } from '../sim/sim';
import type { DeviceKind } from '../sim/types';
import { h } from './dom';

export interface KitLine {
  slot: 'Passive' | 'Tactical' | 'Ultimate';
  name: string;
  text: string;
  /** Duration and recharge, empty for the passive. */
  timing: string;
}

/** Effects shorter than this read as instant: only the recharge is worth saying. */
const LASTING = 2;

function timing(a: AbilityDef): string {
  const recharge = `${a.cooldown} s recharge`;
  return a.duration >= LASTING ? `lasts ${a.duration} s · ${recharge}` : recharge;
}

export function kitLines(id: SpecialistId): KitLine[] {
  const s = SPECIALISTS[id];
  // The timing line carries the duration, so the description need not repeat it.
  const plain = (text: string) => text.replace(/ \(\d+ s\)/, '');
  return [
    { slot: 'Passive', name: s.passive.name, text: s.passive.short, timing: '' },
    { slot: 'Tactical', name: s.tactical.name, text: plain(s.tactical.short), timing: timing(s.tactical) },
    { slot: 'Ultimate', name: s.ultimate.name, text: plain(s.ultimate.short), timing: timing(s.ultimate) },
  ];
}

export function kitList(id: SpecialistId): HTMLElement {
  const list = h(
    'dl',
    'wl-guide',
    ...kitLines(id).map((l) =>
      h(
        'div',
        '',
        h('dt', '', h('span', 'wl-guide-slot', l.slot), h('span', 'wl-guide-name', l.name), l.timing ? h('span', 'wl-guide-time', l.timing) : null),
        h('dd', '', l.text),
      ),
    ),
  );
  list.style.setProperty('--spec', SPECIALISTS[id].accent);
  return list;
}

/** The device each lasting ability leaves in the world. */
const LEAVES: Partial<Record<`${SpecialistId}:${'tactical' | 'ultimate'}`, DeviceKind>> = {
  'skiff:ultimate': 'gust',
  'spool:ultimate': 'spindle',
  'gauge:tactical': 'thread',
  'gauge:ultimate': 'sensor',
};

/** Seconds the effect this actor deployed from `slot` has left, or 0 with none standing. */
export function liveSeconds(sim: Sim, owner: number, id: SpecialistId, slot: 'tactical' | 'ultimate'): number {
  const kind = LEAVES[`${id}:${slot}`];
  let left = 0;
  if (kind) for (const d of sim.devices) if (d.owner === owner && d.kind === kind && d.hp > 0) left = Math.max(left, d.until - sim.time);
  return left;
}
