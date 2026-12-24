/** Device detection and short control labels for prompts. */
import type { ActionId, Bindings, DeviceKind } from '../config/settings';

export type PadKind = Exclude<DeviceKind, 'kbm'>;

/** Gamepad ids differ per browser; match vendor numbers as well as product names. */
export function padKind(id: string): PadKind {
  if (/vendor:\s*054c|^054c-|dualsense|dualshock|playstation|sony/i.test(id)) return 'dualsense';
  if (/vendor:\s*045e|^045e-|xbox|x-box|xinput|x-input/i.test(id)) return 'xbox';
  return 'generic';
}

/** Standard-mapping button order, B0..B17. */
const PAD_LABELS: Record<PadKind, readonly string[]> = {
  dualsense: [
    'Cross', 'Circle', 'Square', 'Triangle', 'L1', 'R1', 'L2', 'R2', 'Create', 'Options', 'L3', 'R3',
    'D-pad ↑', 'D-pad ↓', 'D-pad ←', 'D-pad →', 'PS', 'Touchpad',
  ],
  xbox: [
    'A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'LS', 'RS',
    'D-pad ↑', 'D-pad ↓', 'D-pad ←', 'D-pad →', 'Guide', 'Touchpad',
  ],
  generic: [
    'Face ↓', 'Face →', 'Face ←', 'Face ↑', 'L Bumper', 'R Bumper', 'L Trigger', 'R Trigger', 'Select', 'Start',
    'L Stick', 'R Stick', 'D-pad ↑', 'D-pad ↓', 'D-pad ←', 'D-pad →', 'Home', 'Extra',
  ],
};

const KEY_LABELS: Record<string, string> = {
  Space: 'Space', Tab: 'Tab', Escape: 'Esc', Enter: 'Enter', Backspace: 'Backspace', CapsLock: 'Caps',
  ShiftLeft: 'Shift', ShiftRight: 'R Shift', ControlLeft: 'Ctrl', ControlRight: 'R Ctrl', AltLeft: 'Alt',
  AltRight: 'R Alt', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Minus: '-', Equal: '=',
  BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Backquote: '`', Backslash: '\\', Comma: ',',
  Period: '.', Slash: '/', Insert: 'Ins', Delete: 'Del', PageUp: 'PgUp', PageDown: 'PgDn',
  Mouse0: 'LMB', Mouse1: 'MMB', Mouse2: 'RMB', Mouse3: 'Mouse 4', Mouse4: 'Mouse 5', WheelUp: 'Wheel ↑',
  WheelDown: 'Wheel ↓',
};

export function codeLabel(code: string, device: DeviceKind): string {
  if (device !== 'kbm') {
    const n = /^B(\d+)$/.exec(code);
    if (n) return PAD_LABELS[device][Number(n[1])] ?? `Button ${n[1]}`;
  }
  const known = KEY_LABELS[code];
  if (known) return known;
  const short = /^(?:Key|Digit)(.)$/.exec(code);
  if (short) return short[1]!;
  return code.startsWith('Numpad') ? `Num ${code.slice(6)}` : code;
}

/** Controls a given pad family does not physically have. */
const missing = (code: string, device: PadKind): boolean => device !== 'dualsense' && code === 'B17';

/** Label of the control bound to an action on a device ('—' when there is none). */
export function actionLabel(bindings: Bindings, action: ActionId, device: DeviceKind): string {
  const list = bindings[action] ?? [];
  if (device === 'kbm') {
    if (list.includes('WheelUp') && list.includes('WheelDown')) return 'Wheel';
    return list[0] ? codeLabel(list[0], device) : '—';
  }
  const code = list.find((c) => !missing(c, device));
  if (code) return codeLabel(code, device);
  // Movement lives on the stick unless it has been bound to buttons.
  return action === 'forward' || action === 'back' || action === 'left' || action === 'right' ? 'L Stick' : '—';
}
