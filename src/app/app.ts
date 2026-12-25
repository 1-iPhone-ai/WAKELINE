/** The browser app: owns the frame loop and wires input, simulation, presentation and menus. */
import { buildNav } from '../ai/nav';
import { createAudio } from '../audio/audio';
import { DT } from '../config/game';
import { createSettingsStore } from '../config/settings';
import { clamp, wrapAngle } from '../core/math';
import { createInput } from '../input/input';
import { basinPhrase } from '../maps/trios-maps';
import { createRenderer } from '../render/renderer';
import { emptyCommand } from '../sim/commands';
import type { Command, CommandAction } from '../sim/commands';
import { activeWeapon } from '../sim/combat/weapons';
import { zoomFor } from '../sim/items/inventory';
import type { GameEvent } from '../sim/events';
import type { Actor } from '../sim/types';
import { botViewTarget, followBot, followTarget, spectateTarget } from '../ui/match-info';
import { createUI } from '../ui/ui';
import { aimSlowFactor } from './aim';
import type { AppApi, BotDebug, InputContext, ModeId, UiIntent, ViewState } from './contracts';
import { createFrameGate, runSteps } from './frame';
import { availableModes, MODE_DEFS } from './modes';
import { Session } from './session';
import type { MatchOptions } from './session';

const randomSeed = (): number => crypto.getRandomValues(new Uint32Array(1))[0]! || 1;
const PITCH_LIMIT = 1.52;
/** Time spent simulating per frame while skipping to the results. */
const SKIP_SLICE_MS = 30;

export function startApp(canvas: HTMLCanvasElement, uiRoot: HTMLElement): void {
  const params = new URLSearchParams(location.search);
  const store = createSettingsStore();
  const quality = params.get('quality');
  if (quality === 'low' || quality === 'medium' || quality === 'high') store.settings.video.quality = quality;

  const renderer = createRenderer(canvas);
  const input = createInput(canvas, store);
  const audio = createAudio();

  let session: Session | null = null;
  let backdrop: Session | null = null;
  let paused = false;
  let acc = 0;
  let last = performance.now();
  let fps = 60;
  let time = 0;
  let loadedMap = '';
  let spectateId: number | null = null;
  /** Developer overlay: the bot whose eyes the camera uses instead of yours. */
  let botView: number | null = null;
  let failed = false;
  let loading = false;
  let skipping = false;
  let drawnAt = 0;
  /** No WebGL context: nothing can be drawn, so a match started now would run unseen. */
  let contextLost = false;
  const frameDue = createFrameGate();
  /** Actions taken in an overlay, sent with the next simulation step. */
  let queued: CommandAction[] = [];
  const events: GameEvent[] = [];

  const options = (mode: ModeId, seed: number, human = true): MatchOptions => {
    const g = store.settings.game;
    return {
      mode, seed, specialist: g.specialist, difficulty: g.difficulty, wakes: g.wakes, thirdParty: g.thirdParty,
      squads: g.squads, human,
    };
  };

  /** What the loading screen says while the basin for the size set is built. */
  const building = (): string => `Building ${basinPhrase(store.settings.game.squads)}`;

  const useMap = (s: Session) => {
    if (s.sim.map.id !== loadedMap) {
      renderer.loadMap(s.sim.map);
      loadedMap = s.sim.map.id;
    }
    renderer.resetEffects();
  };

  const titleScene = (): Session => {
    const mode: ModeId = MODE_DEFS.skirmish ? 'skirmish' : 'range';
    const s = new Session(options(mode, 7, false));
    useMap(s);
    return s;
  };

  const resetClock = () => {
    acc = 0;
    last = performance.now();
    events.length = 0;
  };

  const begin = (mode: ModeId, seed: number) => {
    session = new Session(options(mode, seed));
    // The bots' navigation of the basin takes seconds to bake: do it behind the loading screen,
    // not on the first tick of the match.
    if (mode === 'trios') buildNav(session.sim.map);
    backdrop = null;
    store.settings.game.lastMode = mode;
    store.save();
    paused = false;
    failed = false;
    spectateId = null;
    botView = null;
    skipping = false;
    queued = [];
    useMap(session);
    resetClock();
    ui.reset();
    ui.show('none');
    input.reset();
    input.latch();
    input.requestPointerLock();
  };

  const fail = (err: unknown) => {
    failed = true;
    console.error(err);
    ui.show('error', { message: `Something went wrong: ${err instanceof Error ? err.message : String(err)}` });
  };

  /** Building the basin and its bot navigation takes seconds, so say so before it starts. */
  const start = (mode: ModeId, seed: number) => {
    if (loading) return;
    if (mode !== 'trios') {
      begin(mode, seed);
      return;
    }
    loading = true;
    paused = true;
    // Asked for now, while it still counts as the player's own click or key press.
    input.requestPointerLock();
    ui.show('loading', { message: building() });
    // One frame to paint the message, then the synchronous work.
    requestAnimationFrame(() => setTimeout(() => {
      loading = false;
      // The context went while the message was painting: its error screen and Retry stay up.
      if (contextLost) return;
      try {
        begin(mode, seed);
        // Switched away while it was building: do not start a match nobody is watching.
        if (document.hidden) pause();
      } catch (err) {
        fail(err);
      }
    }, 0));
  };

  const pause = (message?: string) => {
    if (!session || session.result || paused) return;
    paused = true;
    document.exitPointerLock?.();
    ui.show('pause', message ? { message } : undefined);
  };

  // With the context lost, every way out of the error screen is a reload.
  const api: AppApi = {
    startMode(mode) {
      if (contextLost) location.reload();
      else if (MODE_DEFS[mode]) start(mode, store.settings.game.seed || randomSeed());
    },
    restart() {
      if (!session || contextLost) {
        location.reload();
        return;
      }
      const mode = session.opts.mode;
      // The rescue drill repeats the same start unless a different seed is chosen.
      const seed = store.settings.game.seed || (mode === 'drill' ? session.opts.seed : randomSeed());
      start(mode, seed);
    },
    quitToMenu() {
      if (contextLost) {
        location.reload();
        return;
      }
      session = null;
      paused = false;
      failed = false;
      spectateId = null;
      botView = null;
      skipping = false;
      queued = [];
      document.exitPointerLock?.();
      input.reset();
      backdrop = titleScene();
      resetClock();
      ui.reset();
      ui.show('title');
    },
    resume() {
      if (!session) return;
      paused = false;
      resetClock();
      // Still out: back to the spectator bar, which needs the pointer.
      const out = spectateId !== null && !session.result;
      ui.show(out ? 'eliminated' : 'none');
      input.latch();
      if (!out) input.requestPointerLock();
    },
    pause: () => pause(),
    settingsChanged() {
      store.save();
      renderer.applySettings(store.settings);
      audio.applySettings(store.settings);
      ui.applySettings(store.settings);
    },
    availableModes,
    spectate(delta) {
      if (botView !== null) api.watchBots(delta);
      else if (session) spectateId = spectateTarget(session.sim, session.playerId, spectateId, delta);
    },
    watchBots(delta) {
      if (!session) return;
      botView = delta === 0 ? null : botViewTarget(session.sim, botView, delta);
      // A button still held from switching must not act once you are back in your own view.
      input.latch();
    },
    watchedBot: () => botView,
    act(action) {
      if (session && !session.result) queued.push(action);
    },
    skipToResults() {
      const s = session;
      const me = s && s.playerId !== null ? s.sim.actor(s.playerId) : undefined;
      if (s && !s.result && me && s.sim.outSquads.has(me.squad)) skipping = true;
    },
    cancelSkip() {
      skipping = false;
    },
  };

  const ui = createUI(uiRoot, { app: api, input, renderer, store });

  const context = (me: Actor | undefined): InputContext => {
    const gameplay = !!session && !paused && !session.result && ui.current() === 'none';
    const s = session;
    const look = input.pendingLook();
    const weapon = me ? activeWeapon(me) : null;
    const zoom = me && weapon ? 1 + (zoomFor(weapon) - 1) * me.ads : 1;
    return {
      gameplay,
      ads: me?.ads ?? 0,
      zoom,
      aimSlow: gameplay && s && me ? aimSlowFactor(s.sim, me.id, me.yaw + look.yaw, me.pitch + look.pitch, store.settings.controls.aimSlow) : 1,
      previewing: !!me?.ability.preview,
      traversing: !!(me?.move.cable || me?.move.mantle),
      radialEnabled(kind, id) {
        if (!me) return false;
        if (kind === 'heal') return id === 'cell' || id === 'pack' || id === 'dressing' ? me.items[id] > 0 : false;
        if (kind === 'throw') return id === 'frag' ? me.frags > 0 : me.clouds > 0;
        return true;
      },
    };
  };

  const route = (intent: UiIntent) => {
    if (intent === 'devOverlay') {
      store.settings.game.devOverlay = !store.settings.game.devOverlay;
      if (botView !== null) api.watchBots(0);
      return;
    }
    if (intent === 'botPrev' || intent === 'botNext') {
      const screen = ui.current();
      if (store.settings.game.devOverlay && (screen === 'none' || screen === 'eliminated')) api.watchBots(intent === 'botNext' ? 1 : -1);
      return;
    }
    if (ui.current() !== 'none' || !session) {
      ui.handleIntent(intent);
      return;
    }
    const mode = session.opts.mode;
    if (intent === 'pause') pause();
    else if (intent === 'map') ui.show('map');
    else if (intent === 'inventory') ui.show('inventory');
    else if (intent === 'resetRange' && (mode === 'range' || mode === 'drill')) api.restart();
    else if (intent === 'restart' && (mode === 'range' || mode === 'drill')) api.restart();
    else if ((intent === 'spectatePrev' || intent === 'spectateNext') && (spectateId !== null || botView !== null)) {
      api.spectate(intent === 'spectateNext' ? 1 : -1);
    }
  };

  const viewState = (s: Session, alpha: number): ViewState => {
    if (!session) return { actorId: -1, alpha, yaw: 0, pitch: 0, spectating: false, cinematic: { t: time } };
    const me = s.playerId !== null ? s.sim.actor(s.playerId) : undefined;
    const other = botView ?? spectateId;
    const watching = other !== null ? s.sim.actor(other) : undefined;
    if (watching) {
      const yaw = watching.prevYaw + wrapAngle(watching.yaw - watching.prevYaw) * alpha;
      return { actorId: watching.id, alpha, yaw, pitch: watching.prevPitch + (watching.pitch - watching.prevPitch) * alpha, spectating: true };
    }
    if (!me) return { actorId: -1, alpha, yaw: 0, pitch: 0, spectating: true, cinematic: { t: time } };
    const look = input.pendingLook();
    return { actorId: me.id, alpha, yaw: wrapAngle(me.yaw + look.yaw), pitch: clamp(me.pitch + look.pitch, -PITCH_LIMIT, PITCH_LIMIT), spectating: false };
  };

  const botDebug = (s: Session, view: ViewState): BotDebug | null => {
    if (!store.settings.game.devOverlay) return null;
    const me = s.sim.actor(view.actorId);
    const id = view.spectating ? view.actorId : s.sim.actors.find((a) => !a.human && a.squad === me?.squad)?.id;
    return id === undefined ? null : s.bots.debug(id);
  };

  /** Show results, spectating and returns as the match changes. */
  const followMatch = (s: Session) => {
    // The developer view ends with the overlay.
    const watched = botView;
    botView = store.settings.game.devOverlay ? followBot(s.sim, botView) : null;
    // Back in your own view without having asked: a button still held must not act on your character.
    if (watched !== null && botView === null) input.latch();
    for (const e of events) {
      if (e.t === 'round' && e.phase === 'start') {
        useMap(s);
        spectateId = null;
        ui.show('none');
        // Elimination or a map freed the mouse: take it back, so the round starts in play.
        if (input.lastDevice() === 'kbm') input.requestPointerLock();
      }
      if (e.t === 'matchEnd') {
        skipping = false;
        document.exitPointerLock?.();
        ui.show('results', { summary: s.summary() });
      }
    }
    const me = s.playerId !== null ? s.sim.actor(s.playerId) : undefined;
    if (!me || s.result || s.opts.mode === 'range') return;
    if (me.life === 'out') {
      // Someone to watch, moving on a moment after they fall too.
      spectateId = followTarget(s.sim, me.id, spectateId);
      // Also with a map or inventory open at the moment of elimination.
      const screen = ui.current();
      if (screen === 'none' || screen === 'map' || screen === 'inventory') ui.show('eliminated');
    } else if (spectateId !== null || ui.current() === 'eliminated') {
      // Back in the fight (a teammate called you back): nothing already held may act.
      spectateId = null;
      ui.show('none');
      input.latch();
      input.requestPointerLock();
    }
  };

  /** The player's command for one step: the controls in play, overlay actions otherwise. */
  const command = (): Command | null => {
    let cmd = ui.current() === 'none' ? input.command() : null;
    // Through a bot's eyes the controls are read, so nothing piles up, but not obeyed.
    if (cmd && botView !== null) cmd = emptyCommand();
    if (!cmd && queued.length) cmd = emptyCommand();
    if (cmd && queued.length) {
      cmd.actions.push(...queued);
      queued = [];
    }
    return cmd;
  };

  /** Simulate as much of the rest of the match as one frame allows; only its end is reported. */
  const fastForward = (s: Session) => {
    const until = performance.now() + SKIP_SLICE_MS;
    do {
      for (const e of s.step(null)) if (e.t === 'matchEnd') events.push(e);
    } while (!s.result && performance.now() < until);
    acc = 0;
  };

  const frame = (now: number) => {
    requestAnimationFrame(frame);
    if (failed) return;
    try {
      if (!frameDue(now, store.settings.video.fpsCap)) return;
      const elapsed = (now - last) / 1000;
      last = now;
      const dt = clamp(elapsed, 0, 0.25);
      if (dt > 0) fps += (1 / dt - fps) * 0.05;
      time += dt;

      if (!session && !backdrop) backdrop = titleScene();
      let s = session ?? backdrop!;
      const me = session && s.playerId !== null ? s.sim.actor(s.playerId) : undefined;
      input.poll(dt, context(me));
      for (const intent of input.takeUiIntents()) route(intent);
      if (input.takeDisconnect()) pause('The controller disconnected. Reconnect it, then resume.');
      if (input.takePointerLockLost() && ui.current() === 'none' && input.lastDevice() === 'kbm') pause();
      if (!session && !backdrop) backdrop = titleScene();
      s = session ?? backdrop!;

      const running = session ? !paused && !session.result : true;
      if (running && skipping && session) fastForward(session);
      else if (running) {
        // A round starting within the frame latches at once: nothing held across it may fire.
        const latch = () => {
          if (session) input.latch();
        };
        acc = runSteps(s, acc + dt, () => (session ? command() : null), latch, events);
      }
      if (!session && s.result) backdrop = titleScene();
      if (session && !loading) followMatch(session);

      s = session ?? backdrop!;
      const view = viewState(s, clamp(acc / DT, 0, 1));
      const frameDt = running && !skipping ? dt : 0;
      // While skipping, draw only now and then: the frame is better spent simulating.
      if (!skipping || time - drawnAt > 1) {
        drawnAt = time;
        renderer.render(s.sim, view, events, frameDt);
      }
      if (session) audio.handle(events, s.sim, view.actorId);
      ui.update({
        sim: session ? s.sim : null,
        view: session ? view : null,
        events,
        dt: frameDt,
        summary: session?.result ? session.summary() : null,
        fps,
        debug: session ? botDebug(s, view) : null,
        hud: session ? s.hud(view.actorId) : null,
        skipping,
      });
      events.length = 0;
    } catch (err) {
      fail(err);
    }
  };

  window.addEventListener('resize', () => renderer.resize(window.innerWidth, window.innerHeight));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause();
    else resetClock();
  });
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    contextLost = true;
    paused = true;
    ui.show('error', { message: 'The graphics context was lost. It usually returns on its own; Retry reloads the game.' });
  });
  canvas.addEventListener('webglcontextrestored', () => {
    contextLost = false;
    loadedMap = '';
    const s = session ?? backdrop;
    if (s) useMap(s);
    // A crash stopped the frame loop: its message stays.
    if (failed) return;
    // A finished match has only its results: there is nothing to resume.
    if (loading) ui.show('loading', { message: building() });
    else if (session?.result) ui.show('results', { summary: session.summary() });
    else if (session) ui.show('pause');
    else ui.show('title');
  });
  document.addEventListener('click', () => {
    if (session && !paused && ui.current() === 'none' && !input.pointerLocked()) input.requestPointerLock();
  });

  renderer.applySettings(store.settings);
  audio.applySettings(store.settings);
  ui.applySettings(store.settings);
  renderer.resize(window.innerWidth, window.innerHeight);
  backdrop = titleScene();
  ui.show('title');

  const autostart = params.get('mode') as ModeId | null;
  if (autostart && MODE_DEFS[autostart]) {
    const seed = Number(params.get('seed')) || store.settings.game.seed || randomSeed();
    start(autostart, seed);
  }
  if (params.has('debug')) {
    // Read-only hooks for browser smoke tests.
    Object.assign(window, {
      __wakeline: {
        get session() { return session; },
        get screen() { return ui.current(); },
        get paused() { return paused; },
        get fps() { return fps; },
        rendererStats: () => renderer.stats(),
        start: (mode: ModeId) => api.startMode(mode),
      },
    });
  }
  requestAnimationFrame(frame);
}
