/**
 * Keyboard, mouse and gamepad input. Raw device state goes in; one sim Command per tick comes
 * out, plus UI intents for menus. It never touches the DOM except through InputEnv.
 *
 * The rules that keep it predictable:
 * - `poll` runs once per rendered frame, `command` once per simulation step. Press and release
 *   edges, actions and look wait for the next command, so frames without a step lose nothing.
 * - A button or trigger held across a menu, wheel, latch() or reconnect does nothing until it is
 *   released. Movement, crouch and sprint are stances and simply carry on.
 * - Tap, hold and double tap are decided here, never by the simulation.
 */
import type { InputContext, InputSystem, RadialState, UiIntent } from '../app/contracts';
import type { ActionId, DeviceKind, SettingsStore } from '../config/settings';
import { MOVE, PING } from '../config/tuning';
import { clamp } from '../core/math';
import { Btn, emptyCommand } from '../sim/commands';
import type { Command, CommandAction } from '../sim/commands';
import { browserEnv } from './env';
import type { EventTargetLike, GamepadLike, InputEnv } from './env';
import { actionLabel, padKind } from './labels';
import type { PadKind } from './labels';
import { RadialMenu } from './radial';
import type { RadialKind } from './radial';
import { shapeStick, StickWatch } from './sticks';
import type { StickSample } from './sticks';

export { browserEnv } from './env';
export type { EventTargetLike, GamepadButtonLike, GamepadLike, InputEnv } from './env';
export { padKind } from './labels';
export { RADIAL_ITEMS, sectorAt } from './radial';

export const MOUSE_RADIANS_PER_COUNT = 0.0022;
/** A press shorter than this is a tap; longer is a hold (opens a wheel). */
export const HOLD_TIME = 0.25;
export const HOLSTER_HOLD_TIME = 0.3;
export const DOUBLE_TAP_TIME = PING.doubleTapWindow;
export const RESET_HOLD_TIME = 0.8;
export const NAV_DELAY = 0.4;
export const NAV_INTERVAL = 0.11;
/** After play turns into a menu, buttons still being mashed must not click through it. */
export const MENU_GUARD_TIME = 0.4;
const GUARDED: ReadonlySet<UiIntent> = new Set<UiIntent>(['confirm', 'back', 'restart']);
/** A toggled sprint survives this long without forward input. */
const SPRINT_STOP_GRACE = 0.25;
/** Auto-sprint engages only on a nearly full push, so analog walking still works. */
const AUTO_SPRINT_PUSH = 0.9;
/** Scrolling has to pause this long before it counts as another step. */
const WHEEL_QUIET = 0.15;
const EPS = 1e-6;
/** How long the turn boost takes to build once its delay has passed. */
const BOOST_RAMP = 0.2;

const PAD_CODES: readonly string[] = Array.from({ length: 18 }, (_, b) => `B${b}`);
/** Face buttons. Holding a wheel open with one leaves the right stick out of reach. */
const RIGHT_THUMB: ReadonlySet<string> = new Set(['B0', 'B1', 'B2', 'B3']);

const BUTTON_OF: Partial<Record<ActionId, number>> = {
  jump: Btn.Jump, fire: Btn.Fire, ads: Btn.Ads, reload: Btn.Reload, swap: Btn.Swap, slot1: Btn.Slot1,
  slot2: Btn.Slot2, melee: Btn.Melee, tactical: Btn.Tactical, ultimate: Btn.Ultimate, inspect: Btn.Inspect,
};

/** Keys the browser must not act on during play, whether or not they are bound. */
const RESERVED_KEYS = new Set([
  'Space', 'Tab', 'Escape', 'Backspace', 'Backquote', 'F3', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
]);

const KEY_NAV: Partial<Record<string, UiIntent>> = {
  ArrowUp: 'navUp', ArrowDown: 'navDown', ArrowLeft: 'navLeft', ArrowRight: 'navRight',
};
const PAD_NAV: readonly (readonly [string, UiIntent])[] = [
  ['B12', 'navUp'], ['B13', 'navDown'], ['B14', 'navLeft'], ['B15', 'navRight'],
];
/** Menu shortcuts on letter keys. Enter and Space are left to the focused DOM button. */
/** Enter and Space go through the queue too, so they never overtake the arrows that moved focus. */
const KEY_MENU: Partial<Record<string, UiIntent>> = {
  KeyQ: 'tabPrev', KeyE: 'tabNext', KeyR: 'restart', Enter: 'confirm', NumpadEnter: 'confirm', Space: 'confirm',
};
const PAD_MENU: Partial<Record<string, UiIntent>> = {
  B0: 'confirm', B1: 'back', B3: 'restart', B4: 'tabPrev', B5: 'tabNext', B9: 'pause',
};
/** Raw buttons that step through spectator views (the app ignores them unless spectating). */
const SPECTATE: Partial<Record<string, UiIntent>> = {
  Mouse0: 'spectateNext', Mouse2: 'spectatePrev', B4: 'spectatePrev', B5: 'spectateNext',
};
/** Developer view keys, `[` and `]` (the app ignores them unless the developer overlay is on). */
const BOT_VIEW: Partial<Record<string, UiIntent>> = { BracketLeft: 'botPrev', BracketRight: 'botNext' };

/** The kind of form control a key press was aimed at; native controls keep their own keys. */
type Field = 'line' | 'text' | 'range' | 'select' | null;
const NOT_TYPING = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file', 'image']);

function fieldKind(target: EventTarget | null): Field {
  const el = target as { tagName?: string; type?: string; isContentEditable?: boolean } | null;
  if (!el) return null;
  if (el.isContentEditable || el.tagName === 'TEXTAREA') return 'text';
  if (el.tagName === 'SELECT') return 'select';
  if (el.tagName !== 'INPUT') return null;
  if (el.type === 'range') return 'range';
  return NOT_TYPING.has(el.type ?? '') ? null : 'line';
}

/** May an arrow key move menu focus, given what it was aimed at? Single-line boxes give up up/down. */
const arrowNavigates = (field: Field, code: string): boolean =>
  field === null || (field === 'line' && (code === 'ArrowUp' || code === 'ArrowDown'));

type TapHold = RadialKind | 'holster';

/** A key or button that is currently down. */
interface Control {
  code: string;
  device: DeviceKind;
  /** Bindings as they were when it went down. */
  actions: readonly ActionId[];
  /** Command bits it holds (crouch and sprint are worked out separately). */
  bits: number;
  /** Ignored until released. */
  latched: boolean;
  /** Tap-or-hold that has not been decided yet. */
  pending: TapHold | null;
  downAt: number;
  /** Intent sent on a short release (pad View also has a hold meaning). */
  tapIntent: UiIntent | null;
  longDone: boolean;
}

/** Keyboard and mouse events wait here, in order, until the next poll. */
type Raw =
  | { type: 'down'; code: string; repeat: boolean; field: Field }
  | { type: 'up'; code: string }
  | { type: 'move'; x: number; y: number }
  /** Releases that will never be reported (focus or pointer lock lost). */
  | { type: 'drop'; from: 'keyboard' | 'mouse' | 'kbm' };

interface Pad {
  index: number;
  id: string;
  kind: PadKind;
  down: boolean[];
  was: boolean[];
  left: StickWatch;
  right: StickWatch;
}

const usablePad = (g: GamepadLike | null | undefined): g is GamepadLike =>
  !!g && g.connected && g.mapping === 'standard';

const newPad = (g: GamepadLike): Pad => ({
  index: g.index, id: g.id, kind: padKind(g.id), down: PAD_CODES.map(() => false), was: PAD_CODES.map(() => false),
  left: new StickWatch(), right: new StickWatch(),
});

export function createInput(canvas: HTMLElement, store: SettingsStore, env: InputEnv = browserEnv()): InputSystem {
  return new Input(canvas, store, env);
}

class Input implements InputSystem {
  private time = 0;
  private ctx: InputContext | null = null;
  /** Mode of the last poll: decides what a press means and when to preventDefault. */
  private gameplay = false;
  private polled: boolean | null = null;
  private device: DeviceKind = 'kbm';

  private readonly controls = new Map<string, Control>();
  private queue: Raw[] = [];
  private spare: Raw[] = [];
  /** Queued presses older than the last mode change or latch are ignored. */
  private stale = 0;

  private pressedBits = 0;
  private releasedBits = 0;
  private actions: CommandAction[] = [];
  private yaw = 0;
  private pitch = 0;
  private readonly look = { yaw: 0, pitch: 0 };
  private readonly move = { x: 0, y: 0 };
  private readonly menu = { x: 0, y: 0 };
  private intents: UiIntent[] = [];

  private crouchOn = false;
  private crouchLetGo = false;
  private sprintOn = false;
  private sprintIdle = 0;
  private lastPingTap = -Infinity;
  private readonly wheel = new RadialMenu();
  private readonly scrolledAt: Record<string, number> = {};

  private readonly pads = new Map<number, Pad>();
  private activePad = -1;
  private latchPads = false;
  private padMoveX = 0;
  private padMoveY = 0;
  private lookBlocked = false;
  /** The left stick has been let go since a face-button wheel opened, so it may steer it. */
  private leftSteers = false;
  private moveBlocked = false;
  private turnHeld = 0;
  private readonly stick: StickSample = { x: 0, y: 0, mag: 0 };
  private navStick: UiIntent | null = null;
  private navDir: UiIntent | null = null;
  private navAt = 0;
  private navBlocked = true;
  private guardUntil = 0;

  private locked = false;
  private lockAskedAt = -Infinity;
  /** Unadjusted mouse movement, until the platform says it has none. */
  private rawMouse = true;
  private skipMove = false;
  private lockLost = false;
  private disconnected = false;
  private travel = 0;
  private travelSince = 0;
  private ctrlDown = false;
  private swallowClick = false;
  private capture: { device: DeviceKind; resolve(code: string | null): void } | null = null;
  private readonly removers: (() => void)[] = [];

  constructor(
    private readonly canvas: HTMLElement,
    private readonly store: SettingsStore,
    private readonly env: InputEnv,
  ) {
    const w = env.window;
    // Capture phase, so a key being captured for a binding never reaches the menu behind it.
    this.listen(w, 'keydown', this.onKeyDown, { capture: true });
    this.listen(w, 'keyup', this.onKeyUp, { capture: true });
    this.listen(w, 'mousedown', this.onMouseDown, { capture: true });
    this.listen(w, 'mouseup', this.onMouseUp, { capture: true });
    this.listen(w, 'mousemove', this.onMouseMove);
    this.listen(w, 'wheel', this.onWheel, { passive: false });
    this.listen(w, 'click', this.onClick, { capture: true });
    this.listen(w, 'auxclick', this.onClick, { capture: true });
    this.listen(w, 'contextmenu', this.onContextMenu, { capture: true });
    this.listen(w, 'blur', this.onBlur);
    this.listen(w, 'beforeunload', this.onBeforeUnload);
    this.listen(w, 'gamepaddisconnected', this.onPadGone);
    this.listen(env.document, 'visibilitychange', this.onVisibility);
    this.listen(env.document, 'pointerlockchange', this.onLockChange);
    this.listen(env.document, 'pointerlockerror', this.onLockError);
  }

  // ------------------------------------------------------------------ public API

  poll(dt: number, ctx: InputContext): void {
    const step = dt > 0 ? Math.min(dt, 0.1) : 0;
    this.time += step;
    this.ctx = ctx;
    if (this.polled !== null && this.polled !== ctx.gameplay) this.changeMode();
    this.polled = this.gameplay = ctx.gameplay;
    // Losing the mouse while a menu is up is expected.
    if (!ctx.gameplay) this.lockLost = false;

    this.readPads(step);
    this.readQueue();
    if (ctx.gameplay) {
      this.checkHolds();
      this.stopIdleSprint(step);
    } else this.repeatNav();
    this.wheel.refresh(this.enabled);
  }

  command(): Command {
    const cmd = emptyCommand();
    if (!this.gameplay) return cmd;
    const s = this.store.settings.controls;
    if (s.crouchMode !== 'toggle') this.crouchOn = false;
    if (!this.sprintToggles()) this.sprintOn = false;
    const move = this.movement();
    cmd.moveX = move.x;
    cmd.moveY = move.y;
    cmd.held = this.bitsHeld();
    if (s.autoSprint && move.y >= MOVE.sprintForwardThreshold && Math.hypot(move.x, move.y) >= AUTO_SPRINT_PUSH) {
      cmd.held |= Btn.Sprint;
    }
    cmd.pressed = this.pressedBits;
    cmd.released = this.releasedBits;
    cmd.actions = this.actions;
    cmd.dYaw = this.yaw;
    cmd.dPitch = this.pitch;
    this.clearPending();
    // A jump releases a toggled crouch only after the jump has gone out, so slide-jumps still launch.
    if (this.crouchLetGo) this.releaseCrouch();
    return cmd;
  }

  pendingLook(): { yaw: number; pitch: number } {
    this.look.yaw = this.yaw;
    this.look.pitch = this.pitch;
    return this.look;
  }

  takeUiIntents(): UiIntent[] {
    if (!this.intents.length) return [];
    const out = this.intents;
    this.intents = [];
    return out;
  }

  radial(): RadialState | null {
    return this.wheel.state;
  }

  menuStick(): { x: number; y: number } {
    // A stick already held when the menu opened has to be let go first, like navigation.
    const idle = this.gameplay || this.navBlocked;
    this.menu.x = idle ? 0 : this.padMoveX || 0;
    this.menu.y = idle ? 0 : -this.padMoveY || 0;
    return this.menu;
  }

  latch(): void {
    this.latchAll();
  }

  reset(): void {
    this.latchAll();
    this.crouchOn = false;
    this.lastPingTap = -Infinity;
    this.intents = [];
    this.lockLost = false;
    this.lookBlocked = false;
    this.moveBlocked = false;
  }

  lastDevice(): DeviceKind {
    return this.device;
  }

  glyph(action: ActionId): string {
    return actionLabel(this.store.settings.bindings[this.device], action, this.device);
  }

  captureBinding(device: DeviceKind): Promise<string | null> {
    this.finishCapture(null);
    return new Promise((resolve) => {
      this.capture = { device, resolve };
    });
  }

  cancelCapture(): void {
    this.finishCapture(null);
  }

  takeDisconnect(): boolean {
    const out = this.disconnected;
    this.disconnected = false;
    return out;
  }

  requestPointerLock(): void {
    // Browsers reject a second request while one is outstanding.
    if (this.pointerLocked() || this.time - this.lockAskedAt < 1) return;
    this.lockAskedAt = this.time;
    this.askForLock(this.rawMouse);
  }

  pointerLocked(): boolean {
    return this.env.pointerLockElement() === this.canvas;
  }

  takePointerLockLost(): boolean {
    const out = this.lockLost;
    this.lockLost = false;
    return out;
  }

  dispose(): void {
    for (const remove of this.removers.splice(0)) remove();
    this.finishCapture(null);
    this.controls.clear();
    this.pads.clear();
    this.queue.length = 0;
    this.wheel.cancel();
    this.intents = [];
    this.clearPending();
    this.gameplay = false;
  }

  // ------------------------------------------------------------------ presses

  private press(code: string, device: DeviceKind, latched: boolean, field: Field): void {
    if (this.controls.has(code)) return;
    const bindings = this.store.settings.bindings[device];
    const actions = (Object.keys(bindings) as ActionId[]).filter((a) => bindings[a]?.includes(code));
    const c: Control = {
      code, device, actions, bits: 0, latched, pending: null, downAt: this.time, tapIntent: null, longDone: false,
    };
    this.controls.set(code, c);
    if (latched) return;
    if (this.gameplay) this.actInGame(c);
    else this.actInMenu(c, field);
  }

  private release(code: string): void {
    const c = this.controls.get(code);
    if (!c) return;
    const before = this.bitsHeld();
    this.controls.delete(code);
    this.releasedBits |= before & ~this.bitsHeld();
    if (this.wheel.owner === code) this.closeWheel();
    else if (this.gameplay && !c.latched) {
      if (c.pending) this.tap(c, c.pending);
      if (c.tapIntent) this.emit(c.tapIntent);
    }
  }

  private actInGame(c: Control): void {
    const { code, device, actions } = c;
    const kbm = device === 'kbm';
    const wheelOpen = this.wheel.state !== null;
    if (code === 'Escape') this.emit('pause');
    else if (code === 'Backspace') this.emit('resetRange');
    else if (code === 'Backquote' || code === 'F3') this.emit('devOverlay');
    else if (code === 'B9' && !actions.length) this.emit('pause');
    const bot = BOT_VIEW[code];
    if (bot) this.emit(bot);
    const spectate = SPECTATE[code];
    if (spectate && !wheelOpen) this.emit(spectate);

    for (const action of actions) {
      switch (action) {
        case 'map':
        case 'inventory':
        case 'pause':
          if (code === 'Escape') break;
          if (code === 'B8') c.tapIntent = action;
          else this.emit(action);
          break;
        case 'crouch':
          this.pressCrouch();
          break;
        case 'sprint':
          this.pressSprint();
          break;
        case 'interact':
          this.holdBit(c, kbm ? Btn.Interact : Btn.Use);
          break;
        case 'fire':
        case 'ads':
          if (wheelOpen) this.latchControl(c);
          else if (action === 'ads' && this.ctx?.previewing) {
            this.actions.push({ type: 'cancel' });
            this.latchControl(c);
          } else this.holdBit(c, BUTTON_OF[action]!);
          break;
        case 'jump':
          this.holdBit(c, Btn.Jump);
          if (this.crouchOn) this.crouchLetGo = true;
          break;
        case 'swap':
          // Sharing a button with holster: tap swaps, decided on release.
          if (!actions.includes('holster')) this.holdBit(c, Btn.Swap);
          break;
        default:
          this.holdBit(c, BUTTON_OF[action] ?? 0);
      }
    }
    if (c.latched) return;
    const kind: TapHold | null = actions.includes('ping') ? 'ping' : actions.includes('heal') ? 'heal'
      : actions.includes('throw') ? 'throw' : actions.includes('holster') ? 'holster' : null;
    if (!kind || (wheelOpen && kind !== 'holster')) return;
    if (kind === 'ping' && this.time - this.lastPingTap <= DOUBLE_TAP_TIME + EPS) {
      // Second tap: send at once so it replaces the mark the first one made.
      this.lastPingTap = -Infinity;
      this.actions.push({ type: 'ping', kind: 'danger' });
    } else c.pending = kind;
  }

  private actInMenu(c: Control, field: Field): void {
    const { code, actions } = c;
    const screen = actions.find((a): a is 'pause' | 'map' | 'inventory' => a === 'pause' || a === 'map' || a === 'inventory');
    let intent: UiIntent | undefined;
    const typing = field === 'line' || field === 'text';
    if (c.device !== 'kbm') {
      // The d-pad navigates here, whatever it is bound to in play.
      intent = PAD_MENU[code] ?? (PAD_NAV.some(([nav]) => nav === code) ? undefined : screen);
    } else if (KEY_NAV[code]) intent = arrowNavigates(field, code) ? KEY_NAV[code] : undefined;
    else if (typing) intent = code === 'Escape' ? 'back' : undefined;
    else if (code === 'Backquote' || code === 'F3') intent = 'devOverlay';
    else if (code === 'Escape' || code === 'Backspace') intent = 'back';
    else intent = screen ?? KEY_MENU[code] ?? BOT_VIEW[code];
    if (intent && !(GUARDED.has(intent) && this.time < this.guardUntil)) this.emit(intent);
  }

  private holdBit(c: Control, bit: number): void {
    if (c.latched) return;
    c.bits |= bit;
    this.pressedBits |= bit;
  }

  /** A bit that goes down and up again in the same command. */
  private pulse(bit: number): void {
    this.pressedBits |= bit;
    this.releasedBits |= bit;
  }

  private tap(c: Control, kind: TapHold): void {
    if (kind === 'ping') {
      this.lastPingTap = this.time;
      this.actions.push({ type: 'ping', kind: 'auto' });
    } else if (kind === 'heal') {
      this.sprintOn = false;
      this.pulse(Btn.Heal);
    } else if (kind === 'throw') this.pulse(Btn.Throw);
    else if (c.actions.includes('swap')) this.pulse(Btn.Swap);
  }

  private checkHolds(): void {
    for (const c of this.controls.values()) {
      if (c.latched) continue;
      const age = this.time - c.downAt + EPS;
      const kind = c.pending;
      if (kind && age >= (kind === 'holster' ? HOLSTER_HOLD_TIME : HOLD_TIME)) {
        c.pending = null;
        if (kind === 'holster') this.holdBit(c, Btn.Holster);
        else if (!this.wheel.state) this.openWheel(kind, c.code);
      }
      if (c.code === 'B8' && !c.longDone && age >= RESET_HOLD_TIME) {
        c.longDone = true;
        c.tapIntent = null;
        this.emit('resetRange');
      }
    }
  }

  // ------------------------------------------------------------------ stances

  private pressCrouch(): void {
    this.crouchLetGo = false;
    if (this.ctx?.traversing) {
      // Letting go of a cable or ledge is not a change of stance: land on your feet.
      if (this.crouchOn) this.releaseCrouch();
    } else if (this.store.settings.controls.crouchMode === 'toggle') {
      this.crouchOn = !this.crouchOn;
      if (!this.crouchOn) this.releasedBits |= Btn.Crouch;
    }
    // Sent on every press: the sim also uses it to drop from cables and cancel a mantle.
    this.pressedBits |= Btn.Crouch;
  }

  private releaseCrouch(): void {
    this.crouchLetGo = false;
    this.crouchOn = false;
    this.releasedBits |= Btn.Crouch;
  }

  /** Keyboard and controller keep their own sprint mode. */
  private sprintToggles(): boolean {
    const s = this.store.settings.controls;
    return (this.device === 'kbm' ? s.sprintMode : s.padSprintMode) === 'toggle';
  }

  private pressSprint(): void {
    if (this.sprintToggles()) {
      // Out of a toggled crouch (after a slide) a press means "up and sprint", even if still latched on.
      this.sprintOn = this.crouchOn || !this.sprintOn;
      this.sprintIdle = 0;
      if (!this.sprintOn) {
        this.releasedBits |= Btn.Sprint;
        return;
      }
    }
    this.pressedBits |= Btn.Sprint;
    // Sprinting stands a toggled crouch up.
    if (this.crouchOn) this.releaseCrouch();
  }

  private stopIdleSprint(dt: number): void {
    if (!this.sprintOn) return;
    if (this.movement().y >= MOVE.sprintForwardThreshold) this.sprintIdle = 0;
    else if ((this.sprintIdle += dt) > SPRINT_STOP_GRACE) {
      this.sprintOn = false;
      this.releasedBits |= Btn.Sprint;
    }
  }

  private movement(): { x: number; y: number } {
    let forward = 0;
    let back = 0;
    let left = 0;
    let right = 0;
    for (const c of this.controls.values()) {
      for (const action of c.actions) {
        if (action === 'forward') forward = 1;
        else if (action === 'back') back = 1;
        else if (action === 'left') left = 1;
        else if (action === 'right') right = 1;
      }
    }
    const x = right - left + this.padMoveX;
    const y = forward - back + this.padMoveY;
    const length = Math.max(1, Math.hypot(x, y));
    this.move.x = x / length || 0;
    this.move.y = y / length || 0;
    return this.move;
  }

  private anyDown(action: ActionId): boolean {
    for (const c of this.controls.values()) if (c.actions.includes(action)) return true;
    return false;
  }

  private bitsHeld(): number {
    const s = this.store.settings.controls;
    let bits = 0;
    for (const c of this.controls.values()) bits |= c.bits;
    if (s.crouchMode === 'toggle' ? this.crouchOn : this.anyDown('crouch')) bits |= Btn.Crouch;
    if (this.sprintToggles() ? this.sprintOn : this.anyDown('sprint')) bits |= Btn.Sprint;
    return bits;
  }

  // ------------------------------------------------------------------ latches and wheel

  private latchControl(c: Control): void {
    c.latched = true;
    c.bits = 0;
    c.pending = null;
    c.tapIntent = null;
  }

  /** Latch everything down or queued, and forget input that has not reached the sim. */
  private latchAll(): void {
    for (const c of this.controls.values()) this.latchControl(c);
    this.stale = this.queue.length;
    this.latchPads = true;
    this.wheel.cancel();
    if (this.crouchLetGo) this.releaseCrouch();
    this.sprintOn = false;
    this.turnHeld = 0;
    this.clearPending();
  }

  private clearPending(): void {
    this.pressedBits = 0;
    this.releasedBits = 0;
    this.actions = [];
    this.yaw = 0;
    this.pitch = 0;
  }

  /** A menu opened or closed: nothing held or queued may act on the other side. */
  private changeMode(): void {
    this.latchAll();
    this.navDir = null;
    this.navBlocked = true;
    this.guardUntil = this.time + MENU_GUARD_TIME;
  }

  private readonly enabled = (kind: RadialKind, id: string): boolean => this.ctx?.radialEnabled(kind, id) ?? false;

  private openWheel(kind: RadialKind, code: string): void {
    this.wheel.open(kind, code, this.enabled);
    this.leftSteers = false;
    // A trigger already down must not keep firing behind the wheel.
    const before = this.bitsHeld();
    for (const c of this.controls.values()) {
      if (c.actions.includes('fire') || c.actions.includes('ads')) this.latchControl(c);
    }
    this.releasedBits |= before & ~this.bitsHeld();
  }

  private closeWheel(): void {
    const action = this.wheel.confirm(this.enabled);
    if (action) {
      this.actions.push(action);
      if (action.type === 'heal') this.sprintOn = false;
    }
    const before = this.bitsHeld();
    for (const c of this.controls.values()) this.latchControl(c);
    this.releasedBits |= before & ~this.bitsHeld();
    // The stick that picked an item must come home before it turns the camera again.
    this.lookBlocked = true;
  }

  // ------------------------------------------------------------------ keyboard and mouse

  private readQueue(): void {
    const queue = this.queue;
    this.queue = this.spare;
    this.spare = queue;
    for (let i = 0; i < queue.length; i++) {
      const e = queue[i]!;
      if (e.type === 'move') this.turnByMouse(e.x, e.y);
      else if (e.type === 'up') this.release(e.code);
      else if (e.type === 'drop') this.drop((c) => fromKbm(c, e.from));
      else if (e.repeat) {
        // Key auto-repeat only matters for walking through menus.
        const c = this.controls.get(e.code);
        const nav = KEY_NAV[e.code];
        if (!this.gameplay && nav && c && !c.latched && arrowNavigates(e.field, e.code)) this.emit(nav);
      } else this.press(e.code, 'kbm', i < this.stale, e.field);
    }
    queue.length = 0;
    this.stale = 0;
  }

  /** Release controls whose release will never arrive. */
  private drop(match: (c: Control) => boolean): void {
    const before = this.bitsHeld();
    for (const c of this.controls.values()) {
      if (!match(c)) continue;
      this.controls.delete(c.code);
      if (this.wheel.owner === c.code) this.wheel.cancel();
    }
    this.releasedBits |= before & ~this.bitsHeld();
  }

  /** ADS and scope multiplier: the chosen sensitivity, scaled with the field of view. */
  private aimScale(): number {
    const s = this.store.settings.controls;
    const ads = clamp(this.ctx?.ads || 0, 0, 1);
    if (ads === 0) return 1;
    const zoom = this.ctx && this.ctx.zoom > 0 ? Math.min(this.ctx.zoom, 1) : 1;
    const scoped = clamp((0.6 - zoom) / 0.1, 0, 1);
    const chosen = s.adsSensitivity + (s.scopeSensitivity - s.adsSensitivity) * scoped;
    return (1 + (chosen - 1) * ads) * zoom;
  }

  private turnByMouse(x: number, y: number): void {
    if (!this.gameplay) return;
    if (this.wheel.state) {
      this.wheel.mouse(x, y);
      return;
    }
    const s = this.store.settings.controls;
    const k = MOUSE_RADIANS_PER_COUNT * s.mouseSensitivity * this.aimScale();
    this.yaw -= x * k;
    this.pitch -= y * k * (s.mouseInvertY ? -1 : 1);
  }

  private isGameKey(code: string): boolean {
    if (RESERVED_KEYS.has(code)) return true;
    const bindings = this.store.settings.bindings.kbm;
    return (Object.keys(bindings) as ActionId[]).some((a) => bindings[a]?.includes(code));
  }

  // ------------------------------------------------------------------ gamepads

  private readPads(dt: number): void {
    const list = this.env.getGamepads();
    for (const [index, pad] of this.pads) {
      const g = list[index];
      if (!usablePad(g) || g.id !== pad.id) this.dropPad(index);
    }
    for (let i = 0; i < list.length; i++) {
      const g = list[i];
      if (!usablePad(g)) continue;
      let pad = this.pads.get(g.index);
      const fresh = !pad;
      if (!pad) this.pads.set(g.index, (pad = newPad(g)));
      if (!this.samplePad(pad, g, fresh)) continue;
      if (this.activePad !== pad.index) {
        this.drop((c) => c.device !== 'kbm');
        this.activePad = pad.index;
      }
      this.device = pad.kind;
      this.travel = 0;
    }
    if (!this.pads.has(this.activePad)) this.activePad = this.pads.keys().next().value ?? -1;
    const pad = this.pads.get(this.activePad);
    const g = list[this.activePad];
    if (pad && g) {
      this.applySticks(pad, g, dt);
      this.applyButtons(pad);
    } else {
      this.padMoveX = this.padMoveY = 0;
      this.navStick = null;
    }
    this.latchPads = false;
  }

  /** Update button and stick state; true when the player is actually using this pad. */
  private samplePad(pad: Pad, g: GamepadLike, fresh: boolean): boolean {
    const s = this.store.settings.controls;
    const press = clamp(s.triggerPress, 0.05, 1);
    const release = Math.min(s.triggerRelease, press - 0.01);
    let used = false;
    for (let b = 0; b < PAD_CODES.length; b++) {
      const button = g.buttons[b];
      let down = false;
      if (button && (b === 6 || b === 7)) {
        // Separate press and release points keep a half-squeezed trigger from chattering.
        const value = button.value || (button.pressed ? 1 : 0);
        down = pad.down[b] ? value > release : value >= press;
      } else if (button) down = button.pressed || button.value > 0.5;
      // A button already down when the pad appears is never a press.
      pad.was[b] = fresh ? down : pad.down[b]!;
      pad.down[b] = down;
      if (down && (fresh || !pad.was[b])) used = true;
    }
    const left = pad.left.sample(g.axes[0] ?? 0, g.axes[1] ?? 0, s.moveInnerDeadzone);
    const right = pad.right.sample(g.axes[2] ?? 0, g.axes[3] ?? 0, s.lookInnerDeadzone);
    return used || left || right;
  }

  private applySticks(pad: Pad, g: GamepadLike, dt: number): void {
    const s = this.store.settings.controls;
    // While the mouse is in use, only a deliberately pushed stick counts.
    const padInUse = this.device !== 'kbm';
    const useLeft = padInUse || pad.left.engaged;
    const lx = useLeft ? (g.axes[0] ?? 0) : 0;
    const ly = useLeft ? (g.axes[1] ?? 0) : 0;
    const out = this.stick;
    shapeStick(lx, ly, s.moveInnerDeadzone, s.moveOuterDeadzone, out);
    this.padMoveX = out.x * out.mag;
    this.padMoveY = -out.y * out.mag;

    const push = Math.hypot(lx, ly);
    if (push < 0.35) this.navStick = null;
    else if (push > 0.5) {
      this.navStick = Math.abs(lx) > Math.abs(ly) ? (lx > 0 ? 'navRight' : 'navLeft') : ly > 0 ? 'navDown' : 'navUp';
    }

    // With the right thumb on the button holding a wheel, the left stick steers it and the player
    // stands; movement returns once that stick has been let go again.
    const rest = Math.max(s.moveInnerDeadzone, 0.2);
    const thumbBusy = this.wheel.owner !== null && RIGHT_THUMB.has(this.wheel.owner);
    if (thumbBusy) {
      if (push <= rest) this.leftSteers = true;
      this.moveBlocked = this.leftSteers;
      this.padMoveX = this.padMoveY = 0;
    } else if (this.moveBlocked) {
      if (push <= rest) this.moveBlocked = false;
      else this.padMoveX = this.padMoveY = 0;
    }

    const useRight = padInUse || pad.right.engaged;
    const rx = useRight ? (g.axes[2] ?? 0) : 0;
    const ry = useRight ? (g.axes[3] ?? 0) : 0;
    if (this.wheel.state) {
      const left = thumbBusy && this.leftSteers && Math.hypot(rx, ry) < 0.35;
      this.wheel.stick(left ? lx : rx, left ? ly : ry, this.time);
      this.turnHeld = 0;
      return;
    }
    if (this.lookBlocked) {
      if (Math.hypot(rx, ry) <= Math.max(s.lookInnerDeadzone, 0.2)) this.lookBlocked = false;
      return;
    }
    shapeStick(rx, ry, s.lookInnerDeadzone, s.lookOuterDeadzone, out);
    const ctx = this.ctx!;
    if (!this.gameplay || out.mag === 0) {
      this.turnHeld = 0;
      return;
    }
    // Extra turn speed builds once the stick has been pinned past the delay, so flicks keep the base
    // speed. It is off while aiming down sights.
    if (out.mag >= 0.95) this.turnHeld += dt;
    else if (out.mag < 0.9) this.turnHeld = 0;
    const ramp = clamp((this.turnHeld - s.padAccelTime) / BOOST_RAMP, 0, 1);
    const boost = 1 + (s.padAccel - 1) * ramp * (1 - clamp(ctx.ads || 0, 0, 1));
    const slow = ctx.aimSlow > 0 ? Math.min(ctx.aimSlow, 1) : 1;
    const rate = Math.pow(out.mag, s.responseExponent) * this.aimScale() * slow * dt;
    this.yaw -= out.x * rate * s.padYawSpeed * boost;
    this.pitch -= out.y * rate * s.padPitchSpeed * (s.padInvertY ? -1 : 1);
  }

  private applyButtons(pad: Pad): void {
    for (let b = 0; b < PAD_CODES.length; b++) {
      if (pad.down[b] === pad.was[b]) continue;
      const code = PAD_CODES[b]!;
      if (!pad.down[b]) this.release(code);
      else if (this.capture) {
        // Tracked as latched so the captured press cannot also act. Start (B9) cancels.
        this.press(code, pad.kind, true, null);
        if (this.capture.device !== 'kbm') this.finishCapture(code === 'B9' ? null : code);
      } else this.press(code, pad.kind, this.latchPads, null);
    }
  }

  private dropPad(index: number): void {
    this.pads.delete(index);
    if (index !== this.activePad) return;
    this.drop((c) => c.device !== 'kbm');
    this.activePad = -1;
    this.padMoveX = this.padMoveY = 0;
    if (this.device !== 'kbm') this.disconnected = true;
  }

  /** D-pad and left stick navigation, with a delay before repeating. */
  private repeatNav(): void {
    let dir: UiIntent | null = null;
    let dpadDown = false;
    for (const [code, intent] of PAD_NAV) {
      const c = this.controls.get(code);
      if (!c) continue;
      dpadDown = true;
      if (!c.latched) dir = intent;
    }
    dir ??= this.navStick;
    // A direction already held when the menu opened has to be let go first.
    if (this.navBlocked) {
      this.navBlocked = dpadDown || this.navStick !== null;
      return;
    }
    if (dir !== this.navDir) {
      this.navDir = dir;
      this.navAt = this.time + NAV_DELAY;
    } else if (dir && this.time + EPS >= this.navAt) this.navAt = this.time + NAV_INTERVAL;
    else return;
    if (dir) this.emit(dir);
  }

  // ------------------------------------------------------------------ plumbing

  private emit(intent: UiIntent): void {
    if (!this.capture) this.intents.push(intent);
  }

  private finishCapture(code: string | null): void {
    const c = this.capture;
    this.capture = null;
    c?.resolve(code);
  }

  private askForLock(raw: boolean): void {
    const failed = (err: unknown): void => {
      // Raw mouse input is not offered everywhere; fall back to the ordinary pointer. Remembered,
      // because a refused attempt uses up the one re-lock a browser allows without a click.
      if (raw && (err as { name?: string } | null)?.name === 'NotSupportedError') {
        this.rawMouse = false;
        this.askForLock(false);
      } else this.lockAskedAt = -Infinity;
    };
    try {
      const result = this.env.requestPointerLock(this.canvas, raw ? { unadjustedMovement: true } : undefined);
      if (result instanceof Promise) result.then(() => (this.lockAskedAt = -Infinity), failed);
    } catch (err) {
      failed(err);
    }
  }

  private listen(target: EventTargetLike, type: string, fn: (e: Event) => void, options?: AddEventListenerOptions): void {
    target.addEventListener(type, fn, options);
    this.removers.push(() => target.removeEventListener(type, fn, options));
  }

  private readonly onKeyDown = (event: Event): void => {
    const e = event as KeyboardEvent;
    this.swallowClick = false;
    this.ctrlDown = !!e.ctrlKey;
    if (this.capture) {
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      if (e.code === 'Escape') this.finishCapture(null);
      else if (this.capture.device === 'kbm' && e.code) this.finishCapture(e.code);
      return;
    }
    if (!e.code) return;
    const field = fieldKind(e.target);
    if (this.gameplay) {
      if (!e.metaKey && this.isGameKey(e.code)) e.preventDefault();
    } else if (field === 'line' && (e.code === 'ArrowUp' || e.code === 'ArrowDown')) {
      e.preventDefault(); // Or a number box would change its value as focus passes through.
    }
    if (!e.repeat) this.device = 'kbm';
    this.queue.push({ type: 'down', code: e.code, repeat: !!e.repeat, field });
  };

  private readonly onKeyUp = (event: Event): void => {
    const e = event as KeyboardEvent;
    this.ctrlDown = !!e.ctrlKey;
    if (!e.code) return;
    if (this.gameplay && !e.metaKey && this.isGameKey(e.code)) e.preventDefault();
    this.queue.push({ type: 'up', code: e.code });
    // macOS never reports keys released while Command is down.
    if (e.code === 'MetaLeft' || e.code === 'MetaRight') this.queue.push({ type: 'drop', from: 'keyboard' });
  };

  private readonly onMouseDown = (event: Event): void => {
    const e = event as MouseEvent;
    const code = `Mouse${e.button}`;
    this.swallowClick = false;
    if (this.capture) {
      if (this.capture.device !== 'kbm') return;
      e.preventDefault();
      e.stopPropagation();
      this.swallowClick = true;
      this.finishCapture(code);
      return;
    }
    this.device = 'kbm';
    if (this.gameplay) {
      const locked = this.pointerLocked();
      if (locked || e.target === this.canvas) e.preventDefault();
      // Without pointer lock a click is a request to take the mouse back, never a shot.
      if (!locked) return;
    }
    this.queue.push({ type: 'down', code, repeat: false, field: null });
  };

  private readonly onMouseUp = (event: Event): void => {
    const e = event as MouseEvent;
    // The side buttons would otherwise navigate the browser back and forward.
    if (this.gameplay && (e.button === 3 || e.button === 4)) e.preventDefault();
    this.queue.push({ type: 'up', code: `Mouse${e.button}` });
  };

  private readonly onMouseMove = (event: Event): void => {
    const e = event as MouseEvent;
    const x = e.movementX || 0;
    const y = e.movementY || 0;
    if (!x && !y) return;
    if (this.time - this.travelSince > 0.5) {
      this.travel = 0;
      this.travelSince = this.time;
    }
    this.travel += Math.abs(x) + Math.abs(y);
    // A nudged desk is not a change of device.
    if (this.travel >= 8) this.device = 'kbm';
    // Browsers can report a jump to the lock point around the moment of locking: ignore movement
    // until the change has been announced, and the first real report after it.
    if (!this.gameplay || !this.locked || !this.pointerLocked()) return;
    if (this.skipMove) {
      this.skipMove = false;
      return;
    }
    const last = this.queue[this.queue.length - 1];
    if (last?.type === 'move') {
      last.x += x;
      last.y += y;
    } else this.queue.push({ type: 'move', x, y });
  };

  private readonly onWheel = (event: Event): void => {
    const e = event as WheelEvent;
    const code = e.deltaY < 0 ? 'WheelUp' : 'WheelDown';
    if (this.capture) {
      if (this.capture.device !== 'kbm' || !e.deltaY) return;
      e.preventDefault();
      this.finishCapture(code);
      return;
    }
    if (this.gameplay) {
      const locked = this.pointerLocked();
      if (locked || e.target === this.canvas) e.preventDefault();
      if (!locked) return;
    }
    if (!(Math.abs(e.deltaY) >= 1)) return;
    this.device = 'kbm';
    // One press per flick: a trackpad's long tail stays a single step.
    const quiet = this.time - (this.scrolledAt[code] ?? -Infinity);
    this.scrolledAt[code] = this.time;
    if (quiet < WHEEL_QUIET) return;
    this.queue.push({ type: 'down', code, repeat: false, field: null }, { type: 'up', code });
  };

  /** Swallow the click that follows a captured mouse button, so it does not press a menu button. */
  private readonly onClick = (event: Event): void => {
    if (!this.swallowClick) return;
    this.swallowClick = false;
    event.preventDefault();
    event.stopPropagation();
  };

  private readonly onContextMenu = (event: Event): void => {
    if (this.swallowClick || this.capture || this.gameplay || event.target === this.canvas) event.preventDefault();
    if (this.swallowClick) event.stopPropagation();
  };

  private readonly onBlur = (): void => {
    this.ctrlDown = false;
    this.queue.push({ type: 'drop', from: 'kbm' });
  };

  private readonly onVisibility = (): void => {
    if (this.env.document.visibilityState !== 'hidden') return;
    this.latchAll();
    this.queue.push({ type: 'drop', from: 'kbm' });
  };

  private readonly onLockChange = (): void => {
    const locked = this.pointerLocked();
    this.lockAskedAt = -Infinity;
    if (locked === this.locked) return;
    this.locked = locked;
    if (locked) this.skipMove = true;
    else {
      this.queue.push({ type: 'drop', from: 'mouse' });
      if (this.gameplay) this.lockLost = true;
    }
  };

  private readonly onLockError = (): void => {
    this.lockAskedAt = -Infinity;
  };

  private readonly onPadGone = (event: Event): void => {
    const index = (event as GamepadEvent).gamepad?.index;
    if (index !== undefined && this.pads.has(index)) this.dropPad(index);
  };

  /** Ctrl is a crouch key and Ctrl+W closes the tab: ask before leaving mid-fight. */
  private readonly onBeforeUnload = (event: Event): void => {
    if (!this.gameplay || !this.ctrlDown) return;
    event.preventDefault();
    (event as BeforeUnloadEvent).returnValue = '';
  };
}

function fromKbm(c: Control, from: 'keyboard' | 'mouse' | 'kbm'): boolean {
  if (c.device !== 'kbm') return false;
  if (from === 'kbm') return true;
  return c.code.startsWith('Mouse') === (from === 'mouse');
}
