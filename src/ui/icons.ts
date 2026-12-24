/** Original vector icons. Everything inherits `currentColor` unless noted. */
import type { SpecialistId } from '../config/specialists';
import type { SquadPattern } from '../config/teams';
import type { WeaponId } from '../config/weapons';
import type { ConsumableKind } from '../config/tuning';
import type { PingMarkKind } from '../sim/types';
import { svg } from './dom';

const stroke = (d: string, w = 2.4, extra = ''): string =>
  `<path d="${d}" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${extra}/>`;
const fill = (d: string, extra = ''): string => `<path d="${d}" fill="currentColor" ${extra}/>`;

// Weapon silhouettes, muzzle to the right (64 x 24).
const WEAPON_PATHS: Record<WeaponId, string> = {
  latch: fill('M2 9l12-1 2 2v5l-6 2-8-1z M14 8h24v6H14z M38 9h12v4H38z M50 10h12v2H50z M26 14h7l-2 8h-6z M17 14h5l-2 7h-4z M24 5h9v3h-9z M48 6h2v3h-2z'),
  bristle: fill('M14 7h28v7H14z M42 9h10v3H42z M52 8h4v5h-4z M30 14h6v9h-6z M18 14h6l-2 7h-5z M3 8h11v1.6H5v5.4h9v1.6H3z M20 4h3v3h-3z M36 4h3v3h-3z'),
  bellows: fill('M2 10l14-2 2 6-14 4z M16 8h12v6H16z M28 8h34v2.4H28z M28 11.6h28v1.9H28z M36 11h12v4.6H36z M19 14h5l-2 6h-4z'),
  sounder: fill('M2 10l12-1 4 5-2 2-14 1z M6 8h8v1H6z M14 9h20v5H14z M34 10.4h29v1.7H34z M18 3h18v3.6H18z M22 6.6h2.4V9H22z M31 6.6h2.4V9H31z M26 14h5v5h-5z M18 14h4l-2 7h-3z'),
  kiln: fill('M2 8h12v8H6l-4-3z M14 7h28v8H14z M42 9h18v4H42z M60 8h3v6h-3z M24 15h12v8H24z M17 15h5l-2 6h-4z M51 13h2l-4 10h-2z M53 13h2l4 10h-2z M28 4h10v3h-2V5.5h-6V7h-2z'),
  dart: fill('M18 7h28v5H18z M20 12h22v2H20z M22 14h8l-3 9h-7z M29 14c2 5 7 5 8 0h-2c-1 3-3.5 3-4 0z M19 5h3v2h-3z M43 5h2v2h-2z'),
};

export const weaponIcon = (id: WeaponId, cls = 'wl-weapon-icon'): SVGSVGElement => svg(WEAPON_PATHS[id], '0 0 64 24', cls);

const CONSUMABLE_PATHS: Record<ConsumableKind | 'frag' | 'cloud', string> = {
  cell: stroke('M12 6h8v-3h-8z M9 6h14v23H9z', 2.2) + fill('M18 10l-6 9h4l-2 7 7-10h-4z'),
  pack: stroke('M6 8h9v-3H6z M17 8h9v-3h-9z M4 8h24v21H4z', 2.2) + fill('M17 12l-7 9h5l-2 6 8-10h-5z'),
  dressing: stroke('M5 10a5 5 0 015-5h12a5 5 0 015 5v12a5 5 0 01-5 5H10a5 5 0 01-5-5z', 2.2) + fill('M13.5 9h5v4.5H23v5h-4.5V23h-5v-4.5H9v-5h4.5z'),
  frag: fill('M16 9c6 0 9 4.5 9 10s-3.5 10-9 10-9-4.5-9-10 3-10 9-10z M12.5 4h7v4h-7z') + stroke('M19 5l6 3v6', 2.2),
  cloud: fill('M9 25a6 6 0 01-.6-11.9A7.5 7.5 0 0122.6 11 6.5 6.5 0 0123 25z', 'opacity=".9"') + stroke('M6 29h20', 2),
};

export const itemIcon = (kind: ConsumableKind | 'frag' | 'cloud', cls = 'wl-item-icon'): SVGSVGElement =>
  svg(CONSUMABLE_PATHS[kind], '0 0 32 32', cls);

export type AbilityIconId = `${SpecialistId}:${'tactical' | 'ultimate'}`;

const ABILITY_PATHS: Record<AbilityIconId, string> = {
  'skiff:tactical': stroke('M8 28V17c0-7 6-10 16-9') + stroke('M19 3l6 5-5 6'),
  'skiff:ultimate': stroke('M4 10h15c6 0 6-7 1-7 M4 16h22 M4 22h13c6 0 6 7 1 7') + stroke('M22 12l5 4-5 4'),
  'spool:tactical': stroke('M11 3h10 M16 3v15c0 9-11 9-11 1') + stroke('M2 22l3-5 5 3'),
  'spool:ultimate': stroke('M16 14v15 M9 29h14') + stroke('M16 4v4 M11 9h10', 2.4) + stroke('M7 15a10 10 0 010-12 M25 15a10 10 0 000-12', 2),
  'gauge:tactical': stroke('M5 5v22 M27 5v22') + stroke('M5 17h22', 1.8, 'stroke-dasharray="4 3"') + fill('M16 13.5l3.5 3.5-3.5 3.5-3.5-3.5z'),
  'gauge:ultimate': fill('M16 4a3 3 0 110 6 3 3 0 010-6z M7 22a3 3 0 110 6 3 3 0 010-6z M25 22a3 3 0 110 6 3 3 0 010-6z') + stroke('M10.5 13a8 8 0 0111 0 M8 9.5a13 13 0 0116 0', 1.8),
};

export const abilityIcon = (id: AbilityIconId, cls = 'wl-ability-icon'): SVGSVGElement => svg(ABILITY_PATHS[id], '0 0 32 32', cls);

const SPECIALIST_PATHS: Record<SpecialistId, string> = {
  skiff: fill('M16 3c8 5 11 12 11 19H16z M13 8c-4 4-7 9-7 14h7z') + fill('M3 25h26l-5 4H8z'),
  spool: stroke('M8 5v22 M24 5v22', 3) + stroke('M8 11h16 M8 16h16 M8 21h16', 2.2) + fill('M5 4h6v3H5z M21 4h6v3h-6z M5 25h6v3H5z M21 25h6v3h-6z'),
  gauge: stroke('M16 28V9 M9 29l7-11 7 11') + stroke('M10 13a8 8 0 010-9 M22 4a8 8 0 010 9', 2.2) + fill('M16 5.5a3 3 0 110 6 3 3 0 010-6z'),
};

export const specialistIcon = (id: SpecialistId, cls = 'wl-spec-icon'): SVGSVGElement => svg(SPECIALIST_PATHS[id], '0 0 32 32', cls);

const PATTERN_PATHS: Record<SquadPattern, string> = {
  solid: fill('M1 1h12v12H1z'),
  chevron: stroke('M2 3l5 4 5-4 M2 8l5 4 5-4', 2.2),
  dash: stroke('M1.5 3h4 M8.5 3h4 M3 7h8 M1.5 11h4 M8.5 11h4', 2.2),
  dots: fill('M3.5 1.5a2 2 0 110 4 2 2 0 010-4z M10.5 1.5a2 2 0 110 4 2 2 0 010-4z M3.5 8.5a2 2 0 110 4 2 2 0 010-4z M10.5 8.5a2 2 0 110 4 2 2 0 010-4z'),
  bars: stroke('M2.5 1.5v11 M7 1.5v11 M11.5 1.5v11', 2.2),
};

export const patternBadge = (pattern: SquadPattern, cls = 'wl-pattern'): SVGSVGElement => svg(PATTERN_PATHS[pattern], '0 0 14 14', cls);

// Ping markers (32 x 32): enemy warnings are triangles, allied requests are rounded squares,
// routes are chevrons; loot and doors get their own outlines.
const ROUNDED = '<rect x="3" y="3" width="26" height="26" rx="7" fill="rgba(8,30,34,.82)" stroke="currentColor" stroke-width="2.6"/>';
const PING_PATHS: Record<PingMarkKind, string> = {
  enemy: '<path d="M16 29L2.5 6h27z" fill="currentColor" stroke="rgba(0,0,0,.75)" stroke-width="2" stroke-linejoin="round"/><path d="M16 12v7 M16 22.5v.5" stroke="#1a0703" stroke-width="3" stroke-linecap="round"/>',
  danger: '<path d="M16 3l13.5 24h-27z" fill="currentColor" stroke="rgba(0,0,0,.75)" stroke-width="2" stroke-linejoin="round"/><path d="M16 12v7 M16 22.8v.4" stroke="#1a0703" stroke-width="3.2" stroke-linecap="round"/>',
  ally: ROUNDED + fill('M16 11a5 5 0 110 10 5 5 0 010-10z'),
  regroup: ROUNDED + stroke('M7 16h6 M10 12.5l3.5 3.5-3.5 3.5 M25 16h-6 M22 12.5l-3.5 3.5 3.5 3.5', 2.4),
  hold: ROUNDED + stroke('M12 10v12 M20 10v12', 4),
  push: ROUNDED + stroke('M9 16l7-7 7 7 M9 23l7-7 7 7', 2.8),
  ammo: ROUNDED + fill('M13 24v-11c0-3 1.5-5 3-6 1.5 1 3 3 3 6v11z M13 25h6v1.5h-6z'),
  defend: ROUNDED + fill('M16 7l8 3v6c0 5-3.6 8-8 9.5-4.4-1.5-8-4.5-8-9.5v-6z'),
  revive: ROUNDED + fill('M13 7.5h6V13h5.5v6H19v5.5h-6V19H7.5v-6H13z'),
  route: '<path d="M4 8l12 10L28 8 M4 18l12 10 12-10" fill="none" stroke="rgba(0,0,0,.7)" stroke-width="7" stroke-linejoin="round"/>' + stroke('M4 8l12 10L28 8 M4 18l12 10 12-10', 3.6),
  item: '<path d="M16 3l11 8v10l-11 8-11-8V11z" fill="rgba(40,26,4,.85)" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"/>' + fill('M16 11l5 5-5 5-5-5z'),
  door: '<path d="M7 29V4h18v25z" fill="rgba(8,30,34,.82)" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"/>' + fill('M20 16a2 2 0 110 4 2 2 0 010-4z') + stroke('M3 29h26', 2.6),
};

export const pingIcon = (kind: PingMarkKind, cls = 'wl-ping-icon'): SVGSVGElement => svg(PING_PATHS[kind], '0 0 32 32', cls);

// Trios objectives: a flight log is a tagged canister, a launch station a mast with signal arcs.
export const logIcon = (cls = 'wl-obj-icon'): SVGSVGElement =>
  svg(fill('M10 4h12v4h3v18a3 3 0 01-3 3H10a3 3 0 01-3-3V8h3z', 'opacity=".95"') + '<path d="M12 14h8 M12 19h8 M12 24h5" stroke="#14213a" stroke-width="2.4" stroke-linecap="round"/>', '0 0 32 32', cls);

export const stationIcon = (cls = 'wl-obj-icon'): SVGSVGElement =>
  svg(stroke('M16 13v16 M10 29h12', 3) + fill('M16 8a3.4 3.4 0 110 6.8 3.4 3.4 0 010-6.8z') + stroke('M9.5 18a9 9 0 010-13 M22.5 5a9 9 0 010 13', 2.4) + stroke('M5 21a14 14 0 010-19 M27 2a14 14 0 010 19', 1.6), '0 0 32 32', cls);

export const landingIcon = (cls = 'wl-obj-icon'): SVGSVGElement =>
  svg(fill('M16 3l9 11h-5v7h-8v-7H7z') + stroke('M5 24c0 3 5 5 11 5s11-2 11-5', 2.6), '0 0 32 32', cls);

/** Medical cross used by downed-ally markers. */
export const crossIcon = (cls = 'wl-cross'): SVGSVGElement => svg(fill('M12 4h8v8h8v8h-8v8h-8v-8H4v-8h8z'), '0 0 32 32', cls);

export const chevronUp = (cls = ''): SVGSVGElement => svg(stroke('M4 13l12-9 12 9 M8 21l8-6 8 6', 3.2), '0 0 32 24', cls);

export const arrowIcon = (cls = 'wl-arrow'): SVGSVGElement => svg(fill('M16 3l10 22-10-5-10 5z'), '0 0 32 32', cls);

/** The title ribbon: a trail of air with direction chevrons. */
export const wakeRibbon = (cls = 'wl-ribbon'): SVGSVGElement =>
  svg(
    '<defs><linearGradient id="wl-rib" x1="0" x2="1"><stop offset="0" stop-color="#38e0c0" stop-opacity="0"/><stop offset=".55" stop-color="#38e0c0" stop-opacity=".85"/><stop offset="1" stop-color="#8ff6ff"/></linearGradient></defs>' +
      '<path d="M2 26C70 26 92 8 170 8s120 12 186 8" fill="none" stroke="url(#wl-rib)" stroke-width="5" stroke-linecap="round"/>' +
      '<path d="M2 34C70 34 98 18 172 18s112 12 178 8" fill="none" stroke="url(#wl-rib)" stroke-width="2" stroke-linecap="round" opacity=".6"/>' +
      '<path d="M236 6l9 7-9 7 M262 7l9 7-9 7 M288 8l9 7-9 7 M314 9l9 7-9 7" fill="none" stroke="#e9fffb" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" opacity=".85"/>',
    '0 0 360 40',
    cls,
  );
