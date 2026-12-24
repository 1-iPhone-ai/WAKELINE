/** Own vitals (bottom left), weapons and supplies (bottom right) and ability pips (bottom centre). */
import { SPECIALISTS } from '../../config/specialists';
import { CONSUMABLES, VITALS } from '../../config/tuning';
import type { ConsumableKind } from '../../config/tuning';
import { WEAPONS } from '../../config/weapons';
import type { WeaponId } from '../../config/weapons';
import { activeWeapon, bestConsumable } from '../../sim/combat/weapons';
import { magazineSize } from '../../sim/actor';
import { clamp01, h, pulse, setClass, setShown, setStyle, setText } from '../dom';
import { fillKeycap } from '../glyphs';
import { abilityIcon, itemIcon, specialistIcon, weaponIcon } from '../icons';
import type { AbilityIconId } from '../icons';
import { liveSeconds } from '../kit';
import type { HudFrame } from './types';

const SEGMENT = 25;

/** A bar split into 25-point segments, with a short "lost" trail after damage. */
export class SegBar {
  readonly el: HTMLElement;
  private parts: { fill: HTMLElement; trail: HTMLElement; preview: HTMLElement; size: number }[] = [];
  private max = -1;
  private last = -1;
  private trail = 0;
  private hold = 0;

  constructor(cls: string) {
    this.el = h('div', `wl-segbar ${cls}`);
  }

  private build(max: number): void {
    this.max = max;
    this.el.textContent = '';
    this.parts = [];
    for (let start = 0; start < max - 1e-6; start += SEGMENT) {
      const size = Math.min(SEGMENT, max - start);
      const trail = h('i', 'wl-seg-trail');
      const preview = h('i', 'wl-seg-preview');
      const fill = h('i', 'wl-seg-fill');
      const seg = h('span', 'wl-seg', trail, preview, fill);
      seg.style.flexGrow = String(size / SEGMENT);
      this.el.append(seg);
      this.parts.push({ fill, trail, preview, size });
    }
  }

  set(value: number, max: number, dt: number, preview = 0): void {
    if (max !== this.max) this.build(max);
    if (value < this.last - 1e-6) this.hold = 0.35;
    if (value >= this.trail || this.last < 0) this.trail = value;
    else if (this.hold > 0) this.hold -= dt;
    else this.trail = Math.max(value, this.trail - 120 * dt);
    this.last = value;
    let start = 0;
    for (const p of this.parts) {
      const at = (v: number) => `scaleX(${(Math.round(clamp01((v - start) / p.size) * 200) / 200).toString()})`;
      setStyle(p.fill, 'transform', at(value));
      setStyle(p.trail, 'transform', at(this.trail));
      setStyle(p.preview, 'transform', at(preview));
      start += p.size;
    }
  }

  reset(): void {
    this.last = -1;
    this.trail = 0;
  }
}

export class Vitals {
  readonly el: HTMLElement;
  private readonly icon = h('span', 'wl-id-icon');
  private readonly name = h('span', 'wl-id-name');
  private readonly role = h('span', 'wl-id-role');
  private readonly shield = new SegBar('wl-shieldbar');
  private readonly health = new SegBar('wl-healthbar');
  private readonly shieldNum = h('span', 'wl-num');
  private readonly healthNum = h('span', 'wl-num');
  private shownSpec = '';

  constructor() {
    this.el = h(
      'div',
      'wl-vitals',
      h('div', 'wl-id', this.icon, this.name, this.role),
      h('div', 'wl-bar-row', this.shield.el, this.shieldNum),
      h('div', 'wl-bar-row', this.health.el, this.healthNum),
    );
  }

  update(f: HudFrame): void {
    const me = f.me;
    const spec = SPECIALISTS[me.specialist];
    if (this.shownSpec !== me.specialist) {
      this.shownSpec = me.specialist;
      this.icon.textContent = '';
      this.icon.append(specialistIcon(me.specialist));
      setStyle(this.el, '--spec', spec.accent);
    }
    setText(this.name, f.self ? spec.name : me.name);
    setText(this.role, f.self ? spec.title : spec.name);
    const heal = me.heal ? CONSUMABLES[me.heal.kind] : null;
    this.shield.set(me.shield, me.maxShield, f.dt, heal && heal.shield > 0 ? Math.min(me.maxShield, me.shield + heal.shield) : 0);
    this.health.set(me.health, VITALS.health, f.dt, heal && heal.health > 0 ? Math.min(VITALS.health, me.health + heal.health) : 0);
    setText(this.shieldNum, String(Math.ceil(me.shield - 1e-6)));
    setText(this.healthNum, String(Math.ceil(me.health - 1e-6)));
    setClass(this.el, 'wl-hurt', me.life === 'alive' && me.health < 35);
    setClass(this.el, 'wl-downed', me.life === 'downed');
  }

  reset(): void {
    this.shield.reset();
    this.health.reset();
    this.shownSpec = '';
  }
}

const KIT = ['cell', 'pack', 'dressing', 'frag', 'cloud'] as const;
type KitKind = (typeof KIT)[number];

export class Arsenal {
  readonly el: HTMLElement;
  private readonly chips = new Map<KitKind, { el: HTMLElement; count: HTMLElement }>();
  private readonly healKey = h('kbd', 'wl-key');
  private readonly throwKey = h('kbd', 'wl-key');
  private readonly art = h('span', 'wl-gun-art');
  private readonly mag = h('span', 'wl-mag');
  private readonly reserve = h('span', 'wl-reserve');
  private readonly gunName = h('span', 'wl-gun-name');
  private readonly altKey = h('kbd', 'wl-key');
  private readonly altName = h('span', 'wl-alt-name');
  private readonly altAmmo = h('span', 'wl-alt-ammo');
  private readonly alt: HTMLElement;
  private readonly note = h('div', 'wl-ammo-note');
  private shownGun: WeaponId | '' = '';
  private emptyFlashUntil = 0;

  constructor() {
    const chip = (kind: KitKind) => {
      const count = h('span', 'wl-kit-count');
      const el = h('div', `wl-kit-chip wl-kit-${kind}`, itemIcon(kind), count);
      el.title = kind === 'frag' ? 'Fragmentation charge' : kind === 'cloud' ? 'Sight cloud' : CONSUMABLES[kind as ConsumableKind].label;
      this.chips.set(kind, { el, count });
      return el;
    };
    this.alt = h('div', 'wl-gun-alt', this.altKey, this.altName, this.altAmmo);
    this.el = h(
      'div',
      'wl-arsenal',
      h('div', 'wl-kit', this.healKey, chip('cell'), chip('pack'), chip('dressing'), h('span', 'wl-kit-gap'), chip('frag'), chip('cloud'), this.throwKey),
      this.note,
      h(
        'div',
        'wl-gun',
        this.art,
        h('div', 'wl-gun-text', h('div', 'wl-ammo', this.mag, this.reserve), this.gunName),
      ),
      this.alt,
    );
  }

  update(f: HudFrame): void {
    const me = f.me;
    for (const e of f.events) if (e.t === 'dryFire' && e.actor === me.id) this.emptyFlashUntil = f.time + 0.6;
    const best = me.health < VITALS.health || me.shield < me.maxShield ? bestConsumable(me) : null;
    for (const kind of KIT) {
      const chip = this.chips.get(kind)!;
      const n = kind === 'frag' ? me.frags : kind === 'cloud' ? me.clouds : me.items[kind];
      setText(chip.count, String(n));
      setClass(chip.el, 'wl-none', n <= 0);
      setClass(chip.el, 'wl-best', kind === best);
      setClass(chip.el, 'wl-picked', (kind === 'frag' || kind === 'cloud') && me.throwable === kind);
      setClass(chip.el, 'wl-using', me.heal?.kind === kind);
    }
    fillKeycap(this.healKey, f.glyphs.get('heal'), f.glyphs.device);
    fillKeycap(this.throwKey, f.glyphs.get('throw'), f.glyphs.device);

    const w = activeWeapon(me);
    const def = w ? WEAPONS[w.id] : null;
    if (this.shownGun !== (w?.id ?? '')) {
      this.shownGun = w?.id ?? '';
      this.art.textContent = '';
      if (w) this.art.append(weaponIcon(w.id));
    }
    const holstered = me.holstered || !w;
    setClass(this.el, 'wl-holstered', holstered);
    const reserve = def ? me.ammo[def.ammo] : 0;
    setText(this.mag, w ? String(w.ammo) : '–');
    setText(this.reserve, w ? `/ ${reserve}` : '');
    setText(this.gunName, def ? def.name : 'Unarmed');
    const low = !!w && w.ammo <= Math.ceil(magazineSize(w) * 0.25);
    setClass(this.mag, 'wl-low', low && !holstered);
    setClass(this.mag, 'wl-empty-flash', f.time < this.emptyFlashUntil);
    let note = '';
    if (w && holstered) note = 'Holstered';
    else if (w && w.ammo === 0 && reserve === 0) note = 'No ammo';
    else if (w && w.ammo === 0 && !me.reload) note = 'Reload';
    else if (w && low && !me.reload) note = 'Low ammo';
    setText(this.note, note);
    setClass(this.note, 'wl-off', !note);
    setClass(this.note, 'wl-urgent', note === 'Reload' || note === 'No ammo');

    const other = me.weapons[1 - me.active];
    setShown(this.alt, !!other);
    if (other) {
      const d = WEAPONS[other.id];
      setText(this.altName, d.name);
      setText(this.altAmmo, `${other.ammo} / ${me.ammo[d.ammo]}`);
      fillKeycap(this.altKey, f.glyphs.get(me.active === 0 ? 'slot2' : 'slot1') === '—' ? f.glyphs.get('swap') : f.glyphs.get(me.active === 0 ? 'slot2' : 'slot1'), f.glyphs.device);
    }
  }

  reset(): void {
    this.shownGun = '';
    this.emptyFlashUntil = 0;
  }
}

interface Pip {
  el: HTMLElement;
  icon: HTMLElement;
  cool: HTMLElement;
  time: HTMLElement;
  live: HTMLElement;
  key: HTMLElement;
  name: HTMLElement;
  desc: HTMLElement;
  ready: boolean;
  shown: string;
}

export class Abilities {
  readonly el: HTMLElement;
  private readonly pips: Record<'tactical' | 'ultimate', Pip>;

  constructor() {
    const make = (slot: 'tactical' | 'ultimate'): Pip => {
      const icon = h('span', 'wl-pip-icon');
      const cool = h('span', 'wl-pip-cool');
      const time = h('span', 'wl-pip-time');
      // Seconds left of the device this ability has standing in the world.
      const live = h('span', 'wl-pip-live wl-off');
      const key = h('kbd', 'wl-key');
      const name = h('span', 'wl-ability-name');
      const desc = h('span', 'wl-ability-desc');
      const el = h('div', `wl-ability wl-${slot}`, h('div', 'wl-pip', icon, cool, time, live, key), name, desc);
      return { el, icon, cool, time, live, key, name, desc, ready: true, shown: '' };
    };
    this.pips = { tactical: make('tactical'), ultimate: make('ultimate') };
    this.el = h('div', 'wl-abilities', this.pips.tactical.el, this.pips.ultimate.el);
  }

  update(f: HudFrame): void {
    const me = f.me;
    const spec = SPECIALISTS[me.specialist];
    setStyle(this.el, '--spec', spec.accent);
    for (const slot of ['tactical', 'ultimate'] as const) {
      const pip = this.pips[slot];
      const def = spec[slot];
      if (pip.shown !== me.specialist) {
        pip.shown = me.specialist;
        pip.icon.textContent = '';
        pip.icon.append(abilityIcon(`${me.specialist}:${slot}` as AbilityIconId));
        setText(pip.name, def.name);
        setText(pip.desc, def.short);
        pip.ready = true;
      }
      const readyAt = slot === 'tactical' ? me.ability.tacticalReadyAt : me.ability.ultimateReadyAt;
      const left = Math.max(0, readyAt - f.sim.time);
      const ready = left <= 0;
      setStyle(pip.cool, '--p', (Math.round(clamp01(left / def.cooldown) * 100) / 100).toString());
      setText(pip.time, ready ? '' : String(Math.ceil(left)));
      const live = liveSeconds(f.sim, me.id, me.specialist, slot);
      setShown(pip.live, live > 0);
      if (live > 0) setText(pip.live, `${Math.ceil(live)}s left`);
      setClass(pip.el, 'wl-ready', ready);
      setClass(pip.el, 'wl-aiming', me.ability.preview === slot);
      fillKeycap(pip.key, f.glyphs.get(slot), f.glyphs.device);
      setShown(pip.desc, f.settings.access.abilityDetails);
      if (ready && !pip.ready && !f.settings.access.reducedFlash && !f.settings.access.reducedMotion) {
        pulse(pip.el, [{ transform: 'scale(1.18)', filter: 'brightness(1.8)' }, { transform: 'none', filter: 'none' }], 450);
      }
      pip.ready = ready;
    }
  }

  reset(): void {
    for (const p of Object.values(this.pips)) {
      p.shown = '';
      p.ready = true;
    }
  }
}
