/** Control glyphs: labels for stored binding codes and keycap chips for prompts. */
import { ACTION_LABELS } from '../config/settings';
import type { ActionId, DeviceKind } from '../config/settings';
import type { InputSystem } from '../app/contracts';
import { h, svg } from './dom';

const KBM: Record<string, string> = {
  Space: 'Space', Tab: 'Tab', Escape: 'Esc', Enter: 'Enter', NumpadEnter: 'Num Enter', Backspace: 'Backspace',
  CapsLock: 'Caps', ShiftLeft: 'L Shift', ShiftRight: 'R Shift', ControlLeft: 'L Ctrl', ControlRight: 'R Ctrl',
  AltLeft: 'L Alt', AltRight: 'R Alt', MetaLeft: 'L Meta', MetaRight: 'R Meta', ArrowUp: '↑', ArrowDown: '↓',
  ArrowLeft: '←', ArrowRight: '→', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';',
  Quote: "'", Backquote: '`', Backslash: '\\', Comma: ',', Period: '.', Slash: '/', Insert: 'Ins', Delete: 'Del',
  Home: 'Home', End: 'End', PageUp: 'PgUp', PageDown: 'PgDn', IntlBackslash: '\\', ContextMenu: 'Menu',
  Mouse0: 'LMB', Mouse1: 'MMB', Mouse2: 'RMB', Mouse3: 'Mouse 4', Mouse4: 'Mouse 5', WheelUp: 'Wheel ↑',
  WheelDown: 'Wheel ↓',
};

/** Standard gamepad mapping order (0..17). */
const XBOX = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'LS', 'RS', 'D-pad ↑', 'D-pad ↓', 'D-pad ←', 'D-pad →', 'Guide', 'Touchpad'];
const PS = ['✕', '○', '□', '△', 'L1', 'R1', 'L2', 'R2', 'Create', 'Options', 'L3', 'R3', 'D-pad ↑', 'D-pad ↓', 'D-pad ←', 'D-pad →', 'PS', 'Touchpad'];
const GENERIC = ['Face ↓', 'Face →', 'Face ←', 'Face ↑', 'L Bumper', 'R Bumper', 'L Trigger', 'R Trigger', 'Select', 'Start', 'L Stick', 'R Stick', 'D-pad ↑', 'D-pad ↓', 'D-pad ←', 'D-pad →', 'Home', 'Extra'];

/** Human-readable name of a stored binding code on a device. */
export function codeLabel(code: string, device: DeviceKind): string {
  const pad = /^B(\d+)$/.exec(code);
  if (pad) {
    const i = Number(pad[1]);
    const table = device === 'xbox' ? XBOX : device === 'dualsense' ? PS : GENERIC;
    return table[i] ?? `Button ${i}`;
  }
  const known = KBM[code];
  if (known) return known;
  let m = /^Key([A-Z])$/.exec(code);
  if (m) return m[1]!;
  m = /^Digit(\d)$/.exec(code);
  if (m) return m[1]!;
  m = /^Numpad(.+)$/.exec(code);
  if (m) return `Num ${m[1]}`;
  return code;
}

export const DEVICE_LABELS: Record<DeviceKind, string> = {
  kbm: 'Keyboard & mouse', xbox: 'Xbox controller', dualsense: 'DualSense', generic: 'Other controller',
};

export const isPad = (d: DeviceKind): boolean => d !== 'kbm';

/** Cached glyph strings for the last-used device. */
export class Glyphs {
  private readonly cache = new Map<ActionId, string>();
  private seen: DeviceKind | null = null;
  /** Bumps whenever any glyph may have changed (device switch or rebinding). */
  version = 0;

  constructor(private readonly input: InputSystem) {}

  get device(): DeviceKind {
    return this.seen ?? this.input.lastDevice();
  }

  /** Call once per frame. */
  refresh(): void {
    const d = this.input.lastDevice();
    if (d !== this.seen) {
      this.seen = d;
      this.invalidate();
    }
  }

  invalidate(): void {
    this.cache.clear();
    this.version++;
  }

  get(action: ActionId): string {
    let g = this.cache.get(action);
    if (g === undefined) {
      g = this.input.glyph(action) || '—';
      this.cache.set(action, g);
    }
    return g;
  }
}

/** Face-button shapes for PlayStation-style pads, drawn here so no font glyphs are needed. */
const PS_SHAPES: Record<string, string> = {
  '✕': '<path d="M5 5l10 10M15 5L5 15"/>',
  '○': '<circle cx="10" cy="10" r="6"/>',
  '□': '<rect x="4.5" y="4.5" width="11" height="11"/>',
  '△': '<path d="M10 4l6.5 11.5h-13z"/>',
};

const SHAPE_WORDS: Record<string, string> = { Cross: '✕', Circle: '○', Square: '□', Triangle: '△' };

/** Keycap chip for a glyph label. Face buttons get device styling. */
export function keycap(label: string, device: DeviceKind, cls = ''): HTMLElement {
  const k = h('kbd', `wl-key ${cls}`.trim());
  fillKeycap(k, label, device);
  return k;
}

export function fillKeycap(k: HTMLElement, label: string, device: DeviceKind): void {
  const tag = `${device}|${label}`;
  if (k.dataset.glyph === tag) return;
  k.dataset.glyph = tag;
  k.textContent = '';
  delete k.dataset.face;
  const shape = device !== 'kbm' ? (PS_SHAPES[label] ? label : SHAPE_WORDS[label]) : undefined;
  if (shape) {
    k.dataset.face = shape === '✕' ? 'cross' : shape === '○' ? 'circle' : shape === '□' ? 'square' : 'triangle';
    k.append(svg(PS_SHAPES[shape]!, '0 0 20 20'));
    k.setAttribute('aria-label', SHAPE_WORDS[label] ? label : k.dataset.face);
    return;
  }
  k.removeAttribute('aria-label');
  if (device === 'xbox' && /^[ABXY]$/.test(label)) k.dataset.face = label.toLowerCase();
  k.textContent = label;
}

const PLACEHOLDER = /\{([a-zA-Z0-9]+)\}/g;

/** Write mode text, turning `{action}` placeholders into keycaps for the current device. */
export function renderRich(target: HTMLElement, text: string, glyphs: Glyphs): void {
  target.textContent = '';
  let from = 0;
  PLACEHOLDER.lastIndex = 0;
  for (let m = PLACEHOLDER.exec(text); m; m = PLACEHOLDER.exec(text)) {
    const action = m[1] as ActionId;
    if (!(action in ACTION_LABELS)) continue;
    if (m.index > from) target.append(text.slice(from, m.index));
    target.append(keycap(glyphs.get(action), glyphs.device));
    from = m.index + m[0].length;
  }
  if (from < text.length) target.append(text.slice(from));
}

/** A rich text line that re-renders only when the text or the glyphs change. */
export class RichText {
  private key = '';
  constructor(readonly el: HTMLElement) {}

  set(text: string, glyphs: Glyphs): void {
    const key = text.includes('{') ? `${glyphs.version}|${text}` : text;
    if (key === this.key) return;
    this.key = key;
    renderRich(this.el, text, glyphs);
  }
}
