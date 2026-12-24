/** Interfaces between the app shell, presentation, input and bots. */
import type { WebGLRenderer } from 'three';
import type { ActionId, DeviceKind, Settings, SettingsStore } from '../config/settings';
import type { Vec3 } from '../core/math';
import type { Command, CommandAction } from '../sim/commands';
import type { GameEvent } from '../sim/events';
import type { ModeHud } from '../sim/mode';
import type { Sim } from '../sim/sim';
import type { Actor } from '../sim/types';
import type { MapDef } from '../world/map';

export type ModeId = 'range' | 'skirmish' | 'drill' | 'trios';

export interface ViewState {
  /** Actor whose eyes the camera uses (the local player, or a spectated actor). */
  actorId: number;
  /** Interpolation between the previous and current tick, 0..1. */
  alpha: number;
  /** Camera angles, including look input that is not simulated yet. */
  yaw: number;
  pitch: number;
  spectating: boolean;
  /** When set, ignore actorId and draw a slow orbit of the map (title screen). */
  cinematic?: { t: number };
}

export interface ScreenPoint {
  x: number;
  y: number;
  visible: boolean;
  behind: boolean;
}

export interface RendererStats {
  drawCalls: number;
  triangles: number;
}

export interface GameRenderer {
  loadMap(map: MapDef): void;
  /** Sync with sim state, consume this frame's events and draw one frame. */
  render(sim: Sim, view: ViewState, events: readonly GameEvent[], dt: number): void;
  applySettings(settings: Settings): void;
  resize(width: number, height: number): void;
  /** World position to CSS pixel coordinates using the last camera. */
  project(x: number, y: number, z: number): ScreenPoint;
  stats(): RendererStats;
  /** Clear transient effects (restart, new round). */
  resetEffects(): void;
  dispose(): void;
}

/**
 * First-person arms and weapon, drawn after the world with a cleared depth buffer so they never
 * clip into walls. Implemented by `createViewModel()` in src/render/viewmodel.ts and owned by the
 * renderer (`createRenderer(canvas)` in src/render/renderer.ts).
 */
export interface ViewModel {
  /** Animate from the viewed actor's state and this frame's events. */
  update(sim: Sim, actor: Actor, events: readonly GameEvent[], dt: number, settings: Settings): void;
  /** Draw with its own camera. The renderer clears depth before calling this. */
  render(renderer: WebGLRenderer, aspect: number): void;
  setVisible(visible: boolean): void;
  dispose(): void;
}

/** Meta actions that drive menus and overlays rather than the simulation. */
export type UiIntent =
  | 'pause' | 'map' | 'inventory' | 'back' | 'confirm' | 'navUp' | 'navDown' | 'navLeft' | 'navRight'
  | 'tabPrev' | 'tabNext' | 'resetRange' | 'spectatePrev' | 'spectateNext' | 'devOverlay' | 'restart'
  | 'botPrev' | 'botNext';

export interface RadialState {
  kind: 'ping' | 'heal' | 'throw';
  items: { id: string; label: string; enabled: boolean }[];
  /** -1 when nothing is selected. */
  selected: number;
}

export interface InputContext {
  /** True when the player is controlling an actor (no menu open). */
  gameplay: boolean;
  /** 0..1 aim-down-sights amount of the local player. */
  ads: number;
  /** Field-of-view multiplier of the current sight (1 = hip). */
  zoom: number;
  /** Controller aim slowdown factor from the game (1 = none). Mouse ignores it. */
  aimSlow: number;
  /** A gadget or throwable preview is active: ADS means cancel. */
  previewing: boolean;
  /** On a cable or mid-mantle: a crouch press lets go, and must not latch toggle crouch. */
  traversing?: boolean;
  /** Which wheel items are usable right now. */
  radialEnabled(kind: RadialState['kind'], id: string): boolean;
}

/** Implemented by `createInput(canvas, store)` in src/input/input.ts. */
export interface InputSystem {
  poll(dt: number, ctx: InputContext): void;
  /** Command for the next simulation step. Consumes pressed edges, look and actions. */
  command(): Command;
  pendingLook(): { yaw: number; pitch: number };
  takeUiIntents(): UiIntent[];
  radial(): RadialState | null;
  /** Left stick while a menu is open (-1..1, right and down positive), for a map cursor. */
  menuStick(): { x: number; y: number };
  /** Require every held button and trigger to be released before it acts again. */
  latch(): void;
  /** Forget toggles and pending input (mode change, restart). */
  reset(): void;
  lastDevice(): DeviceKind;
  /** Short label for the control bound to an action on the last-used device. */
  glyph(action: ActionId): string;
  /** Next pressed code on a device for remapping, or null when cancelled. */
  captureBinding(device: DeviceKind): Promise<string | null>;
  cancelCapture(): void;
  /** True once after the active controller disconnects. */
  takeDisconnect(): boolean;
  requestPointerLock(): void;
  pointerLocked(): boolean;
  takePointerLockLost(): boolean;
  dispose(): void;
}

export interface SummaryRow {
  name: string;
  squad: number;
  you: boolean;
  damage: number;
  downs: number;
  elims: number;
  assists: number;
  revives: number;
  returns: number;
  placement?: number;
}

export interface MatchSummary {
  mode: ModeId;
  outcome: 'win' | 'loss' | 'draw';
  title: string;
  subtitle: string;
  rows: SummaryRow[];
  stats: { label: string; value: string }[];
}

/** What the UI can ask the app to do. */
export interface AppApi {
  startMode(mode: ModeId): void;
  /** Restart the current mode (the same seed when a fixed seed is set). */
  restart(): void;
  quitToMenu(): void;
  resume(): void;
  pause(): void;
  /** Persist and apply settings. */
  settingsChanged(): void;
  availableModes(): ModeId[];
  spectate(delta: number): void;
  /** Developer view: step through your own view and every bot; 0 returns to your own. */
  watchBots(delta: number): void;
  /** The bot whose eyes the developer view is using, or null. */
  watchedBot(): number | null;
  /** Send an action with the next simulation step, also while an overlay is open. */
  act(action: CommandAction): void;
  /** Your squad is wiped: simulate the rest of the match as fast as the page stays responsive. */
  skipToResults(): void;
  cancelSkip(): void;
}

export type Screen = 'title' | 'loading' | 'pause' | 'settings' | 'results' | 'error' | 'none' | 'map' | 'inventory' | 'eliminated';

export interface UiDeps {
  app: AppApi;
  input: InputSystem;
  renderer: GameRenderer;
  store: SettingsStore;
}

export interface UiFrame {
  sim: Sim | null;
  view: ViewState | null;
  events: readonly GameEvent[];
  dt: number;
  summary: MatchSummary | null;
  fps: number;
  debug: BotDebug | null;
  /** Mode text from Session.hud(); may contain '{action}' placeholders for control glyphs. */
  hud: ModeHud | null;
  /** The rest of the match is being fast-forwarded. */
  skipping?: boolean;
}

/** Implemented by `createUI(root, deps)` in src/ui/ui.ts. */
export interface GameUI {
  show(screen: Screen, data?: { message?: string; summary?: MatchSummary | null }): void;
  current(): Screen;
  update(frame: UiFrame): void;
  handleIntent(intent: UiIntent): void;
  applySettings(settings: Settings): void;
  /** Clear HUD state (restart). */
  reset(): void;
  dispose(): void;
}

export interface AudioSystem {
  handle(events: readonly GameEvent[], sim: Sim | null, listener: number): void;
  applySettings(settings: Settings): void;
  /** Cue ids with no supplied audio file. */
  missingCues(): string[];
  dispose(): void;
}

export interface BotDebug {
  name: string;
  goal: string;
  role: string;
  /** Why the bot last changed its mind. */
  reason: string;
  /** The goal held before the current one, or null when there has been no other. */
  previousGoal: string | null;
  /** Sim time at which the current goal began. */
  changedAt: number;
  path: Vec3[];
  target: Vec3 | null;
  sees: number[];
}

export interface BotDirector {
  /** Add one command per bot actor (never for human actors). */
  think(sim: Sim, out: Map<number, Command>): void;
  debug(actorId: number): BotDebug | null;
}
