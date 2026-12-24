/** Remapping rules: conflicts, swaps, presets and resets. Pure data, no DOM. */
import { BUMPER_PAD, DEFAULT_KBM, DEFAULT_PAD } from '../config/settings';
import type { ActionId, Bindings, DeviceKind } from '../config/settings';

/** Pairs that intentionally share one control (tap versus hold). */
const SHARED: ReadonlyArray<readonly [ActionId, ActionId]> = [['swap', 'holster']];

/** Actions that must always keep a control so menus stay reachable. */
const REQUIRED: ReadonlyArray<ActionId> = ['pause'];

export const canShare = (a: ActionId, b: ActionId): boolean =>
  a === b || SHARED.some(([x, y]) => (x === a && y === b) || (x === b && y === a));

export type PadPreset = 'default' | 'bumper';

export function defaultsFor(device: DeviceKind): Bindings {
  return structuredClone(device === 'kbm' ? DEFAULT_KBM : DEFAULT_PAD);
}

export function presetBindings(preset: PadPreset): Bindings {
  return structuredClone(preset === 'bumper' ? BUMPER_PAD : DEFAULT_PAD);
}

/** Other actions that use `code` and are not allowed to share it with `action`. */
export function conflicts(b: Bindings, action: ActionId, code: string): ActionId[] {
  return (Object.keys(b) as ActionId[]).filter((o) => !canShare(o, action) && (b[o] ?? []).includes(code));
}

export interface Assignment {
  next: Bindings;
  /** Other actions whose controls change because of this assignment. */
  changed: ActionId[];
  /** A required action that would be left with no control (the assignment must be refused). */
  blocked: ActionId | null;
}

const compact = (codes: (string | undefined)[]): string[] => codes.filter((c, i): c is string => !!c && codes.indexOf(c) === i);

/** Put `code` in one slot of `action`; actions already using it receive the replaced control. */
export function assign(b: Bindings, action: ActionId, slot: number, code: string): Assignment {
  const next: Bindings = structuredClone(b);
  const mine: (string | undefined)[] = [...(b[action] ?? [])];
  const old = mine[slot];
  for (let i = 0; i < mine.length; i++) if (mine[i] === code) mine[i] = undefined;
  mine[slot] = code;
  next[action] = compact(mine);
  const changed = conflicts(b, action, code);
  for (const other of changed) {
    const spare = old && old !== code && !conflicts(next, other, old).length ? old : undefined;
    next[other] = compact((next[other] ?? []).map((c) => (c === code ? spare : c)));
  }
  const blocked = REQUIRED.find((a) => !(next[a] ?? []).length && (b[a] ?? []).length) ?? null;
  return { next, changed, blocked };
}

/** Restore one action's default controls, moving them off whatever else took them. */
export function resetAction(b: Bindings, action: ActionId, device: DeviceKind): Assignment {
  const next: Bindings = structuredClone(b);
  const def = defaultsFor(device)[action] ?? [];
  const previous = [...(b[action] ?? [])];
  next[action] = [...def];
  const changed: ActionId[] = [];
  for (const code of def) {
    for (const other of conflicts(next, action, code)) {
      const spare = previous.find((p) => !def.includes(p) && !conflicts(next, other, p).length);
      if (spare) previous.splice(previous.indexOf(spare), 1);
      next[other] = compact((next[other] ?? []).map((c) => (c === code ? spare : c)));
      if (!changed.includes(other)) changed.push(other);
    }
  }
  const blocked = REQUIRED.find((a) => !(next[a] ?? []).length && (b[a] ?? []).length) ?? null;
  return { next, changed, blocked };
}

/** Remove one slot of an action. */
export function unassign(b: Bindings, action: ActionId, slot: number): Assignment {
  const next: Bindings = structuredClone(b);
  next[action] = (b[action] ?? []).filter((_, i) => i !== slot);
  const blocked = REQUIRED.includes(action) && !next[action]!.length ? action : null;
  return { next, changed: [], blocked };
}

export function sameBindings(a: Bindings, b: Bindings): boolean {
  const keys = new Set<ActionId>([...(Object.keys(a) as ActionId[]), ...(Object.keys(b) as ActionId[])]);
  for (const k of keys) {
    const x = a[k] ?? [];
    const y = b[k] ?? [];
    if (x.length !== y.length || x.some((c) => !y.includes(c))) return false;
  }
  return true;
}

export function presetOf(b: Bindings, device: DeviceKind): PadPreset | 'custom' {
  if (device === 'kbm') return sameBindings(b, DEFAULT_KBM) ? 'default' : 'custom';
  if (sameBindings(b, DEFAULT_PAD)) return 'default';
  if (sameBindings(b, BUMPER_PAD)) return 'bumper';
  return 'custom';
}
