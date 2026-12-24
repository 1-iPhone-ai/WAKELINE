/** Assembles the in-match HUD and feeds its parts from one reused frame object. */
import type { Screen, UiDeps, UiFrame } from '../../app/contracts';
import type { Sim } from '../../sim/sim';
import { h, setClass, setShown } from '../dom';
import type { Glyphs } from '../glyphs';
import { objectives } from '../match-info';
import { DropPanel } from './drop';
import { Feed } from './feed';
import { Indicators } from './indicators';
import { Minimap } from './minimap';
import { Diagnostics, DownedOverlay, Hints, Wheel } from './overlays';
import { Reticle } from './reticle';
import { SquadPanel } from './squad';
import { Abilities, Arsenal, Vitals } from './status';
import { Compass, ModeText, OutsideWarning, SquadsLeft } from './top';
import type { HudFrame } from './types';
import { DamageNumbers, WorldMarks } from './world';

export class Hud {
  readonly el: HTMLElement;
  private readonly reticle = new Reticle();
  private readonly drop = new DropPanel();
  private readonly indicators = new Indicators();
  private readonly vitals = new Vitals();
  private readonly arsenal = new Arsenal();
  private readonly abilities = new Abilities();
  private readonly squad = new SquadPanel();
  private readonly compass = new Compass();
  private readonly mode = new ModeText();
  private readonly squadsLeft = new SquadsLeft();
  private readonly outside = new OutsideWarning();
  private readonly minimap = new Minimap();
  private readonly feed = new Feed();
  private readonly marks = new WorldMarks();
  private readonly numbers = new DamageNumbers();
  private readonly downed = new DownedOverlay();
  private readonly wheel = new Wheel();
  private readonly diagnostics = new Diagnostics();
  private readonly hints: Hints;

  private frame: HudFrame | null = null;
  private sim: Sim | null = null;
  private time = 0;
  private width = window.innerWidth;
  private height = window.innerHeight;
  private readonly onResize = (): void => {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
  };

  constructor(private readonly deps: UiDeps, private readonly glyphs: Glyphs) {
    this.hints = new Hints(deps.input);
    this.el = h(
      'div',
      'wl-hud wl-off',
      this.indicators.vignette,
      this.outside.tint,
      this.marks.el,
      this.numbers.el,
      this.diagnostics.el,
      this.indicators.el,
      this.reticle.el,
      this.drop.el,
      this.downed.el,
      this.wheel.el,
      // The banner flows below the mode text, so a large interface size cannot print one on the other.
      h('div', 'wl-hud-top', h('div', 'wl-hud-head', this.compass.el, this.mode.el, this.outside.el), this.mode.banner),
      h('div', 'wl-hud-topleft', this.feed.el),
      h('div', 'wl-hud-topright', this.minimap.el, this.squadsLeft.el, this.mode.lines),
      h('div', 'wl-hud-bottomleft', this.squad.el, this.vitals.el),
      h('div', 'wl-hud-bottom', this.abilities.el),
      h('div', 'wl-hud-bottomright', this.arsenal.el),
      this.hints.el,
    );
    window.addEventListener('resize', this.onResize);
  }

  update(frame: UiFrame, screen: Screen): void {
    const sim = frame.sim;
    const view = frame.view;
    const me = sim && view ? sim.actor(view.actorId) : undefined;
    const visible = !!me && (screen === 'none' || screen === 'eliminated');
    setShown(this.el, visible);
    if (!sim || !view || !me) return;
    if (sim !== this.sim) {
      this.reset();
      this.sim = sim;
    }
    // The match keeps running behind the map and inventory; keep following it.
    if (!visible && screen !== 'map' && screen !== 'inventory') return;

    this.time += frame.dt;
    const { store, input, renderer } = this.deps;
    const f = (this.frame ??= {} as HudFrame);
    f.sim = sim;
    f.view = view;
    f.me = me;
    f.self = !view.spectating;
    f.events = frame.events;
    f.dt = frame.dt;
    f.time = this.time;
    f.settings = store.settings;
    f.glyphs = this.glyphs;
    f.hud = frame.hud;
    f.objectives = objectives(sim, me);
    f.width = this.width;
    f.height = this.height;

    for (const e of frame.events) {
      if (e.t === 'round' && e.phase === 'start') this.clearTransient();
    }

    this.reticle.update(f);
    this.indicators.update(f);
    this.vitals.update(f);
    this.arsenal.update(f);
    this.abilities.update(f);
    this.squad.update(f);
    this.feed.update(f);
    this.mode.update(f);
    this.squadsLeft.update(f);
    this.numbers.update(f, renderer);
    if (!visible) return;

    setClass(this.el, 'wl-spectating', view.spectating);
    setClass(this.el, 'wl-bars-hidden', screen === 'eliminated');
    setClass(this.el, 'wl-me-downed', f.self && me.life === 'downed');
    this.compass.update(f);
    this.drop.update(f);
    this.outside.update(f);
    this.minimap.update(f);
    this.marks.update(f, renderer);
    this.downed.update(f);
    const wheel = f.self ? input.radial() : null;
    this.wheel.update(f, wheel);
    setClass(this.el, 'wl-wheel-open', !!wheel);
    this.hints.update(f, screen !== 'none');
    this.diagnostics.update(f, renderer, frame.fps, frame.debug);
  }

  /** Clear messages, markers and effects that belong to the previous attempt. */
  private clearTransient(): void {
    this.reticle.reset();
    this.indicators.reset();
    this.numbers.reset();
    this.feed.reset();
    this.marks.reset();
    this.minimap.reset();
  }

  reset(): void {
    this.clearTransient();
    this.vitals.reset();
    this.arsenal.reset();
    this.abilities.reset();
    this.squad.reset();
    this.compass.reset();
    this.mode.reset();
    this.sim = null;
  }

  dispose(): void {
    window.removeEventListener('resize', this.onResize);
    this.el.remove();
  }
}
