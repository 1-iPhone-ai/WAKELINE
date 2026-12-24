/**
 * Selection wheel. Item 0 sits at twelve o'clock and the rest follow clockwise, evenly spaced;
 * whatever draws the wheel must use the same layout.
 */
import type { RadialState } from '../app/contracts';
import { CONSUMABLES } from '../config/tuning';
import type { CommandAction } from '../sim/commands';

export type RadialKind = RadialState['kind'];
type Enabled = (kind: RadialKind, id: string) => boolean;

interface ItemDef {
  id: string;
  label: string;
  action: CommandAction;
}

const ping = (id: 'regroup' | 'hold' | 'push' | 'ammo' | 'defend' | 'revive', label: string): ItemDef =>
  ({ id, label, action: { type: 'ping', kind: id } });
const heal = (id: 'cell' | 'pack' | 'dressing'): ItemDef =>
  ({ id, label: CONSUMABLES[id].label, action: { type: 'heal', kind: id } });

export const RADIAL_ITEMS: Record<RadialKind, readonly ItemDef[]> = {
  ping: [
    ping('regroup', 'Regroup'), ping('hold', 'Hold ground'), ping('push', 'Push'), ping('ammo', 'Need ammo'),
    ping('defend', 'Defend'), ping('revive', 'Revive'),
    { id: 'cycle', label: 'Cycle target', action: { type: 'cycleTarget' } },
  ],
  heal: [heal('cell'), heal('pack'), heal('dressing')],
  throw: [
    { id: 'frag', label: 'Frag charge', action: { type: 'throwable', kind: 'frag' } },
    { id: 'cloud', label: 'Sight cloud', action: { type: 'throwable', kind: 'cloud' } },
  ],
};

/** Index of the sector a direction points into (screen coordinates: y down). */
export function sectorAt(x: number, y: number, count: number): number {
  const step = (Math.PI * 2) / count;
  return ((Math.round(Math.atan2(x, -y) / step) % count) + count) % count;
}

/** Virtual mouse cursor radius and the dead circle in its middle, in mouse counts. */
const CURSOR_RADIUS = 100;
const CURSOR_DEAD = 30;
const STICK_SELECT = 0.55;
const STICK_CENTRE = 0.35;
/** A centred stick keeps its choice this long, so releasing stick and button together still works. */
const STICK_GRACE = 0.15;

export class RadialMenu {
  state: RadialState | null = null;
  /** Code of the control holding the wheel open. */
  owner: string | null = null;
  private x = 0;
  private y = 0;
  private byStick = false;
  private stickAt = 0;

  open(kind: RadialKind, owner: string, enabled: Enabled): void {
    this.owner = owner;
    this.x = 0;
    this.y = 0;
    this.byStick = false;
    this.state = {
      kind,
      selected: -1,
      items: RADIAL_ITEMS[kind].map((d) => ({ id: d.id, label: d.label, enabled: enabled(kind, d.id) })),
    };
  }

  /** Items can run out or become usable while the wheel is up. */
  refresh(enabled: Enabled): void {
    const s = this.state;
    if (s) for (const item of s.items) item.enabled = enabled(s.kind, item.id);
  }

  mouse(dx: number, dy: number): void {
    const s = this.state;
    if (!s) return;
    this.byStick = false;
    this.x += dx;
    this.y += dy;
    const r = Math.hypot(this.x, this.y);
    if (r > CURSOR_RADIUS) {
      this.x *= CURSOR_RADIUS / r;
      this.y *= CURSOR_RADIUS / r;
    }
    s.selected = r >= CURSOR_DEAD ? sectorAt(this.x, this.y, s.items.length) : -1;
  }

  stick(x: number, y: number, now: number): void {
    const s = this.state;
    if (!s) return;
    const m = Math.hypot(x, y);
    if (m > STICK_SELECT) {
      s.selected = sectorAt(x, y, s.items.length);
      this.byStick = true;
      this.stickAt = now;
      this.x = (x / m) * CURSOR_RADIUS;
      this.y = (y / m) * CURSOR_RADIUS;
    } else if (this.byStick) {
      if (m >= STICK_CENTRE) this.stickAt = now;
      else if (now - this.stickAt > STICK_GRACE) {
        s.selected = -1;
        this.byStick = false;
        this.x = 0;
        this.y = 0;
      }
    }
  }

  /** Close and return the chosen action, or null when nothing usable was chosen. */
  confirm(enabled: Enabled): CommandAction | null {
    const s = this.state;
    this.cancel();
    if (!s || s.selected < 0) return null;
    const def = RADIAL_ITEMS[s.kind][s.selected]!;
    return enabled(s.kind, def.id) ? { ...def.action } : null;
  }

  cancel(): void {
    this.state = null;
    this.owner = null;
  }
}
