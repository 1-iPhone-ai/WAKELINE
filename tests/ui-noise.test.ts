/** The direction arcs that stand in for sound: which events carry, how far, and when one shows. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultSettings } from '../src/config/settings';
import { vec } from '../src/core/math';
import type { Vec3 } from '../src/core/math';
import type { GameEvent } from '../src/sim/events';
import { HEARD, Indicators, noiseOf } from '../src/ui/hud/indicators';
import type { HudFrame } from '../src/ui/hud/types';
import { makeSim } from './helpers';

/** Just enough of an element for the arcs: classes, data and children. */
class El {
  private classes = new Set<string>();
  readonly children: El[] = [];
  readonly dataset: Record<string, string> = {};
  readonly style = { setProperty: () => {} };
  innerHTML = '';
  readonly classList = {
    contains: (c: string) => this.classes.has(c),
    toggle: (c: string, on = !this.classes.has(c)) => (on ? this.classes.add(c) : this.classes.delete(c), on),
  };
  set className(v: string) {
    this.classes = new Set(v.split(' ').filter(Boolean));
  }
  get className(): string {
    return [...this.classes].join(' ');
  }
  append(...c: El[]): void {
    this.children.push(...c);
  }
  setAttribute(k: string, v: string): void {
    if (k === 'class') this.className = v;
  }
}
Object.assign(globalThis, { document: { createElement: () => new El(), createElementNS: () => new El() } });

test('revives, gadgets, blasts, clouds and shield breaks each have a directional stand-in', () => {
  const sim = makeSim([{ squad: 0, human: true }, { squad: 1 }, { squad: 1 }]);
  const pos = vec(3, 0, 1);
  const events: [GameEvent, string, number][] = [
    [{ t: 'reviveStart', actor: 1, target: 2, pos }, 'revive', HEARD.reviveStart],
    [{ t: 'revived', actor: 2, by: 1, pos }, 'revive', HEARD.revived],
    [{ t: 'ability', actor: 1, name: 'Tow', pos }, 'gadget', HEARD.ability],
    [{ t: 'device', device: 4, kind: 'sensor', phase: 'deploy', pos, squad: 1 }, 'gadget', HEARD.device],
    [{ t: 'device', device: 4, kind: 'sensor', phase: 'destroyed', pos, squad: 1 }, 'gadget', HEARD.device],
    [{ t: 'explosion', pos, owner: 1 }, 'blast', HEARD.explosion],
    [{ t: 'cloud', pos, owner: 1 }, 'cloud', HEARD.cloud],
    [{ t: 'shieldBreak', attacker: 0, victim: 2, pos }, 'break', HEARD.shieldBreak],
  ];
  for (const [event, kind, range] of events) {
    const n = noiseOf(sim, event);
    assert.ok(n, event.t);
    assert.deepEqual([n.kind, n.range, n.squad, n.pos], [kind, range, 1, pos], event.t);
  }
  // A device merely being hit or running out says nothing new, and footsteps and shots have arcs of their own.
  assert.equal(noiseOf(sim, { t: 'device', device: 4, kind: 'sensor', phase: 'hit', pos, squad: 1 }), null);
  assert.equal(noiseOf(sim, { t: 'device', device: 4, kind: 'sensor', phase: 'expired', pos, squad: 1 }), null);
  assert.equal(noiseOf(sim, { t: 'footstep', actor: 1, pos, loud: 24 }), null);
});

/** The kinds of arc shown after the player, at the origin facing -Z, hears `events`. */
function arcs(events: (at: Vec3) => GameEvent[], at: Vec3, options: { squad?: number; cues?: boolean } = {}): string[] {
  const sim = makeSim([{ squad: 0, human: true, pos: vec(0, 0.01, 0) }, { squad: options.squad ?? 1, pos: at }, { squad: options.squad ?? 1, pos: at }]);
  const settings = defaultSettings();
  settings.access.soundIndicators = options.cues ?? true;
  const hud = new Indicators();
  hud.update({ sim, me: sim.actors[0]!, view: { yaw: 0 }, time: 1, events: events(at), settings } as unknown as HudFrame);
  return (hud.el as unknown as El).children
    .filter((c) => c.classList.contains('wl-snd') && !c.classList.contains('wl-off'))
    .map((c) => c.dataset.kind!);
}

const revive = (pos: Vec3): GameEvent[] => [{ t: 'reviveStart', actor: 1, target: 2, pos }];

test('an arc shows for an enemy noise you cannot see, within earshot and with cues on', () => {
  const behind = vec(0, 0.01, 8);
  assert.deepEqual(arcs(revive, behind), ['revive']);
  assert.deepEqual(arcs(revive, vec(0, 0.01, -8)), [], 'in plain view');
  assert.deepEqual(arcs(revive, behind, { squad: 0 }), [], 'your own squad');
  assert.deepEqual(arcs(revive, vec(0, 0.01, 20)), [], 'too far');
  assert.deepEqual(arcs(revive, behind, { cues: false }), [], 'turned off');
  const blast = (pos: Vec3): GameEvent[] => [{ t: 'explosion', pos, owner: 1 }];
  assert.deepEqual(arcs(blast, vec(0, 0.01, 60)), ['blast']);
  // A cast and the device it drops, at one spot, make one arc.
  const cast = (pos: Vec3): GameEvent[] => [{ t: 'ability', actor: 1, name: 'Dry Dock', pos }, { t: 'device', device: 2, kind: 'spindle', phase: 'deploy', pos, squad: 1 }];
  assert.deepEqual(arcs(cast, behind), ['gadget']);
});

test('noises from different places each keep their own arc', () => {
  // A revive behind, a blast off to the right and a second revive on the left, all in one tick.
  const events = (pos: Vec3): GameEvent[] => [
    ...revive(pos),
    { t: 'explosion', pos: vec(30, 0.01, 0), owner: 1 },
    { t: 'reviveStart', actor: 2, target: 1, pos: vec(-9, 0.01, 0) },
  ];
  assert.deepEqual(arcs(events, vec(0, 0.01, 8)).sort(), ['blast', 'revive', 'revive']);
});
