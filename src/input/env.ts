/**
 * The slice of the browser the input system talks to. Everything is injectable so the whole
 * system runs headless in node with fake events, gamepads and pointer lock.
 */

export interface GamepadButtonLike {
  readonly pressed: boolean;
  readonly value: number;
}

export interface GamepadLike {
  readonly id: string;
  readonly index: number;
  readonly connected: boolean;
  readonly mapping: string;
  readonly axes: readonly number[];
  readonly buttons: readonly GamepadButtonLike[];
}

export interface EventTargetLike {
  addEventListener(type: string, listener: (e: Event) => void, options?: AddEventListenerOptions): void;
  removeEventListener(type: string, listener: (e: Event) => void, options?: AddEventListenerOptions): void;
}

export interface InputEnv {
  /** Keyboard, mouse, focus, unload and gamepad-connection events (the window). */
  window: EventTargetLike;
  /** Pointer-lock and visibility events (the document). */
  document: EventTargetLike & { readonly visibilityState?: string };
  getGamepads(): ArrayLike<GamepadLike | null>;
  /** May reject (no user gesture, cooldown after Escape, unsupported option). */
  requestPointerLock(element: HTMLElement, options?: { unadjustedMovement?: boolean }): Promise<void> | void;
  /** The element that currently holds pointer lock, or null. */
  pointerLockElement(): unknown;
}

export function browserEnv(): InputEnv {
  return {
    window,
    document,
    getGamepads: () => {
      try {
        return navigator.getGamepads?.() ?? [];
      } catch {
        return []; // Blocked by a permissions policy.
      }
    },
    requestPointerLock: (element, options) => element.requestPointerLock(options),
    pointerLockElement: () => document.pointerLockElement,
  };
}
