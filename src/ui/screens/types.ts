import type { MatchSummary, Screen, UiDeps, UiFrame, UiIntent } from '../../app/contracts';
import type { Glyphs } from '../glyphs';
import type { Nav } from '../nav';

export interface ShowData {
  message?: string;
  summary?: MatchSummary | null;
}

export interface ScreenView {
  el: HTMLElement;
  /** Control focused when the screen opens. */
  initial?(): HTMLElement | null;
  /** Return true when the intent was handled here. */
  intent?(i: UiIntent): boolean;
  update?(frame: UiFrame): void;
  /** Settings or glyphs changed. */
  refresh?(): void;
  dispose?(): void;
}

export interface UiContext {
  deps: UiDeps;
  nav: Nav;
  glyphs: Glyphs;
  show(screen: Screen, data?: ShowData): void;
  /** The latest frame passed to update(). */
  frame(): UiFrame | null;
  toast(message: string): void;
  /** Close an in-game overlay (map, inventory) and hand control back to the player. */
  closeOverlay(): void;
  /** Leave settings for the screen it was opened from. */
  back(): void;
  /** Ignore clicks and intents for a moment (after a binding capture). */
  guardInput(ms: number): void;
}
