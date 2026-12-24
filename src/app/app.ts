/** The browser app: owns the frame loop and wires input, simulation, presentation and menus. */
import { createAudio } from '../audio/audio';
import { DT, MAX_CATCHUP_STEPS } from '../config/game';
import { createSettingsStore } from '../config/settings';
import { WEAPONS } from '../config/weapons';
import { clamp, wrapAngle } from '../core/math';
import { createInput } from '../input/input';
import { createRenderer } from '../render/renderer';
import { activeWeapon } from '../sim/combat/weapons';
import type { GameEvent } from '../sim/events';
import type { Actor } from '../sim/types';
import { createUI } from '../ui/ui';
import { aimSlowFactor } from './aim';
import type { AppApi, BotDebug, InputContext, ModeId, UiIntent, ViewState } from './contracts';
import { availableModes, MODE_DEFS } from './modes';
import { Session } from './session';
import type { MatchOptions } from './session';

const randomSeed = (): number => crypto.getRandomValues(new Uint32Array(1))[0]! || 1;
const PITCH_LIMIT = 1.52;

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
  let failed = false;
  const events: GameEvent[] = [];

  const options = (mode: ModeId, seed: number, human = true): MatchOptions => {
    const g = store.settings.game;
    return {
      mode, seed, specialist: g.specialist, difficulty: g.difficulty, wakes: g.wakes, thirdParty: g.thirdParty,
      squads: g.squads, human,
    };
  };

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
    backdrop = null;
    store.settings.game.lastMode = mode;
    store.save();
    paused = false;
    failed = false;
    spectateId = null;
    useMap(session);
    resetClock();
    ui.reset();
    ui.show('none');
    input.reset();
    input.latch();
    input.requestPointerLock();
  };

  const pause = (message?: string) => {
    if (!session || session.result || paused) return;
    paused = true;
    document.exitPointerLock?.();
    ui.show('pause', message ? { message } : undefined);
  };

  const api: AppApi = {
    startMode(mode) {
      if (MODE_DEFS[mode]) begin(mode, store.settings.game.seed || randomSeed());
    },
    restart() {
      if (!session) {
        location.reload();
        return;
      }
      const mode = session.opts.mode;
      // The rescue drill repeats the same start unless a different seed is chosen.
      const seed = store.settings.game.seed || (mode === 'drill' ? session.opts.seed : randomSeed());
      begin(mode, seed);
    },
    quitToMenu() {
      session = null;
      paused = false;
      failed = false;
      spectateId = null;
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
      ui.show('none');
      input.latch();
      input.requestPointerLock();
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
      if (!session) return;
      const me = session.playerId !== null ? session.sim.actor(session.playerId) : undefined;
      const living = session.sim.actors.filter((a) => a.life !== 'out' && a.id !== me?.id);
      living.sort((a, b) => Number(b.squad === me?.squad) - Number(a.squad === me?.squad) || a.id - b.id);
      if (!living.length) return;
      const i = living.findIndex((a) => a.id === spectateId);
      spectateId = living[(Math.max(i, 0) + delta + living.length) % living.length]!.id;
    },
  };

  const ui = createUI(uiRoot, { app: api, input, renderer, store });

  const context = (me: Actor | undefined): InputContext => {
    const gameplay = !!session && !paused && !session.result && ui.current() === 'none';
    const s = session;
    const look = input.pendingLook();
    const weapon = me ? activeWeapon(me) : null;
    const zoom = me && weapon ? 1 + (WEAPONS[weapon.id].adsZoom - 1) * me.ads : 1;
    return {
      gameplay,
      ads: me?.ads ?? 0,
      zoom,
      aimSlow: gameplay && s && me ? aimSlowFactor(s.sim, me.id, me.yaw + look.yaw, me.pitch + look.pitch, store.settings.controls.aimSlow) : 1,
      previewing: !!me?.ability.preview,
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
    else if ((intent === 'spectatePrev' || intent === 'spectateNext') && spectateId !== null) {
      api.spectate(intent === 'spectateNext' ? 1 : -1);
    }
  };

  const viewState = (s: Session, alpha: number): ViewState => {
    if (!session) return { actorId: -1, alpha, yaw: 0, pitch: 0, spectating: false, cinematic: { t: time } };
    const me = s.playerId !== null ? s.sim.actor(s.playerId) : undefined;
    const watching = spectateId !== null ? s.sim.actor(spectateId) : undefined;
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
    for (const e of events) {
      if (e.t === 'round' && e.phase === 'start') {
        useMap(s);
        spectateId = null;
        input.latch();
        ui.show('none');
      }
      if (e.t === 'matchEnd') {
        document.exitPointerLock?.();
        ui.show('results', { summary: s.summary() });
      }
    }
    const me = s.playerId !== null ? s.sim.actor(s.playerId) : undefined;
    if (!me || s.result || s.opts.mode === 'range') return;
    if (me.life === 'out' && spectateId === null && ui.current() === 'none') {
      api.spectate(1);
      ui.show('eliminated');
    } else if (me.life !== 'out' && spectateId !== null) {
      spectateId = null;
      input.latch();
      ui.show('none');
    }
  };

  const frame = (now: number) => {
    requestAnimationFrame(frame);
    if (failed) return;
    try {
      const cap = store.settings.video.fpsCap;
      const elapsed = (now - last) / 1000;
      if (cap && elapsed < 1 / cap - 0.002) return;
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
      if (running) {
        acc += dt;
        let steps = 0;
        while (acc >= DT && steps < MAX_CATCHUP_STEPS) {
          const cmd = session && ui.current() === 'none' ? input.command() : null;
          events.push(...s.step(cmd));
          acc -= DT;
          steps++;
        }
        if (acc >= DT) acc = 0;
      }
      if (!session && s.result) backdrop = titleScene();
      if (session) followMatch(session);

      s = session ?? backdrop!;
      const view = viewState(s, clamp(acc / DT, 0, 1));
      const frameDt = running ? dt : 0;
      renderer.render(s.sim, view, events, frameDt);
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
      });
      events.length = 0;
    } catch (err) {
      failed = true;
      console.error(err);
      ui.show('error', { message: `Something went wrong: ${err instanceof Error ? err.message : String(err)}` });
    }
  };

  window.addEventListener('resize', () => renderer.resize(window.innerWidth, window.innerHeight));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause();
    else resetClock();
  });
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    paused = true;
    ui.show('error', { message: 'The graphics context was lost. It usually returns on its own; Retry reloads the game.' });
  });
  canvas.addEventListener('webglcontextrestored', () => {
    loadedMap = '';
    const s = session ?? backdrop;
    if (s) useMap(s);
    if (session) ui.show('pause');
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
    begin(autostart, seed);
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
