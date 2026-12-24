/** The input system against a fake keyboard, mouse, gamepad and pointer lock. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { InputContext, UiIntent } from '../src/app/contracts';
import { runSteps } from '../src/app/frame';
import { Session } from '../src/app/session';
import { DT } from '../src/config/game';
import { BUMPER_PAD, createSettingsStore } from '../src/config/settings';
import { vec } from '../src/core/math';
import { createInput, sectorAt } from '../src/input/input';
import type { InputEnv } from '../src/input/input';
import { buildRangeMap } from '../src/maps/range';
import { CABLE } from '../src/maps/range/layout';
import { Btn, emptyCommand } from '../src/sim/commands';
import type { Command } from '../src/sim/commands';
import type { GameEvent } from '../src/sim/events';
import { wakeReady } from '../src/sim/wake';
import { makeSim, seconds } from './helpers';

const FRAME = 1 / 60;
const DUALSENSE = 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)';
const XBOX = 'Xbox 360 Controller (XInput STANDARD GAMEPAD)';

class FakeTarget extends EventTarget {
  listeners = 0;
  override addEventListener(...args: Parameters<EventTarget['addEventListener']>): void {
    this.listeners++;
    super.addEventListener(...args);
  }
  override removeEventListener(...args: Parameters<EventTarget['removeEventListener']>): void {
    this.listeners--;
    super.removeEventListener(...args);
  }
}

class FakePad {
  connected = true;
  mapping = 'standard';
  axes = [0, 0, 0, 0];
  buttons = Array.from({ length: 18 }, () => ({ pressed: false, value: 0 }));
  constructor(readonly index: number, readonly id: string) {}
  set(button: number, down: boolean, value = down ? 1 : 0): void {
    this.buttons[button] = { pressed: down, value };
  }
  sticks(lx = 0, ly = 0, rx = 0, ry = 0): void {
    this.axes = [lx, ly, rx, ry];
  }
}

function rig() {
  const window = new FakeTarget();
  const document = Object.assign(new FakeTarget(), { visibilityState: 'visible' });
  const canvas = {} as HTMLElement;
  const pads: (FakePad | null)[] = [];
  let lock: unknown = null;
  const setLock = (el: unknown): void => {
    lock = el;
    document.dispatchEvent(new Event('pointerlockchange'));
  };
  const env: InputEnv = {
    window,
    document,
    getGamepads: () => pads,
    requestPointerLock: () => setLock(canvas),
    pointerLockElement: () => lock,
  };
  const store = createSettingsStore(null);
  const ctx: InputContext = { gameplay: true, ads: 0, zoom: 1, aimSlow: 1, previewing: false, radialEnabled: () => true };
  const input = createInput(canvas, store, env);

  const send = (type: string, props: Record<string, unknown> = {}, target: unknown = canvas): Event => {
    const e = new Event(type, { cancelable: true });
    for (const [key, value] of Object.entries(props)) Object.defineProperty(e, key, { value });
    Object.defineProperty(e, 'target', { get: () => target });
    window.dispatchEvent(e);
    return e;
  };

  const r = {
    window, document, canvas, env, pads, store, ctx, input, send,
    frame(n = 1): void {
      for (let i = 0; i < n; i++) input.poll(FRAME, ctx);
    },
    wait(s: number): void {
      r.frame(Math.round(s / FRAME));
    },
    step(): Command {
      r.frame();
      return input.command();
    },
    down: (code: string, target?: unknown) => send('keydown', { code, repeat: false }, target),
    up: (code: string) => send('keyup', { code }),
    key(code: string): void {
      r.down(code);
      r.up(code);
    },
    mouseDown: (button: number) => send('mousedown', { button }),
    mouseUp: (button: number) => send('mouseup', { button }),
    move: (x: number, y: number) => send('mousemove', { movementX: x, movementY: y }),
    scroll: (deltaY: number) => send('wheel', { deltaY }),
    /** Plug in a pad and let the system see it at rest. */
    pad(id = DUALSENSE): FakePad {
      const p = new FakePad(pads.length, id);
      pads.push(p);
      r.frame();
      return p;
    },
    menu(open: boolean): void {
      ctx.gameplay = !open;
      r.frame();
    },
    intents: (): UiIntent[] => {
      r.frame();
      return input.takeUiIntents();
    },
    unlock: () => setLock(null),
    lockSilently: () => {
      lock = canvas;
    },
    announce: () => void document.dispatchEvent(new Event('pointerlockchange')),
  };
  r.frame();
  input.requestPointerLock();
  r.move(1, 0); // The first movement after locking is discarded.
  return r;
}

const has = (bits: number, b: number): boolean => (bits & b) !== 0;
const close = (actual: number, expected: number, what = '') =>
  assert.ok(Math.abs(actual - expected) < 1e-6, `${what} ${actual} != ${expected}`);

test('keyboard movement is bounded and interact, reload and pad use map to their own buttons', () => {
  const r = rig();
  r.down('KeyW');
  let c = r.step();
  assert.deepEqual([c.moveX, c.moveY], [0, 1]);
  r.down('KeyD');
  c = r.step();
  close(Math.hypot(c.moveX, c.moveY), 1, 'diagonal');
  r.up('KeyW');
  r.up('KeyD');
  c = r.step();
  assert.deepEqual([c.moveX, c.moveY], [0, 0]);

  r.down('KeyE');
  r.down('KeyR');
  c = r.step();
  assert.ok(has(c.pressed, Btn.Interact) && has(c.pressed, Btn.Reload) && !has(c.pressed, Btn.Use));
  const p = r.pad();
  p.set(2, true);
  c = r.step();
  assert.ok(has(c.pressed, Btn.Use) && !has(c.pressed, Btn.Interact));
});

test('mouse look follows sensitivity, invert, ADS and scope, and ignores aim slowdown', () => {
  const r = rig();
  const look = (x: number, y: number): Command => {
    r.move(x, y);
    return r.step();
  };
  r.ctx.aimSlow = 0.5;
  let c = look(100, 50);
  close(c.dYaw, -0.22, 'yaw');
  close(c.dPitch, -0.11, 'pitch');
  r.store.settings.controls.mouseSensitivity = 2;
  r.store.settings.controls.mouseInvertY = true;
  c = look(100, 50);
  close(c.dYaw, -0.44, 'yaw x2');
  close(c.dPitch, 0.22, 'inverted');

  r.store.settings.controls.mouseSensitivity = 1;
  r.ctx.ads = 1;
  r.ctx.zoom = 0.8;
  close(look(100, 0).dYaw, -0.22 * 0.85 * 0.8, 'ads');
  r.ctx.zoom = 0.25;
  close(look(100, 0).dYaw, -0.22 * 0.6 * 0.25, 'scope');

  r.unlock();
  assert.equal(look(100, 0).dYaw, 0, 'no pointer lock, no look');
});

test('the jump to the lock point never reaches the camera', () => {
  const r = rig();
  r.unlock();
  r.lockSilently(); // Locked, but not yet announced: browsers can report the warp here.
  r.move(-240, -180);
  assert.equal(r.step().dYaw, 0);
  r.announce();
  r.move(0, 0); // A report with no movement must not use up the guard.
  r.move(300, 200); // The first real report after locking.
  r.move(10, 0);
  close(r.step().dYaw, -0.022, 'only what follows');
});

test('edges, look and actions survive frames without a sim step and are consumed once', () => {
  const r = rig();
  r.down('Space');
  r.move(10, 0);
  r.frame();
  r.up('Space');
  r.key('KeyF');
  r.move(10, 0);
  r.frame();
  r.frame();
  close(r.input.pendingLook().yaw, -0.044, 'pending');
  const c = r.input.command();
  assert.ok(has(c.pressed, Btn.Jump) && has(c.released, Btn.Jump) && !has(c.held, Btn.Jump));
  close(c.dYaw, -0.044, 'look');
  assert.deepEqual(c.actions, [{ type: 'ping', kind: 'auto' }]);
  const next = r.input.command();
  assert.deepEqual([next.pressed, next.released, next.dYaw, next.actions.length], [0, 0, 0, 0]);
  assert.equal(r.input.pendingLook().yaw, 0);
});

test('ping: tap, double tap upgrades to danger, separate taps stay separate', () => {
  const r = rig();
  const tap = (): Command['actions'] => {
    r.down('KeyF');
    r.frame();
    r.up('KeyF');
    return r.step().actions;
  };
  assert.deepEqual(tap(), [{ type: 'ping', kind: 'auto' }]);
  r.wait(0.1);
  r.down('KeyF');
  assert.deepEqual(r.step().actions, [{ type: 'ping', kind: 'danger' }], 'sent on the second press');
  r.wait(0.5);
  assert.equal(r.input.radial(), null, 'a held second tap does not open the wheel');
  r.up('KeyF');
  assert.deepEqual(r.step().actions, []);
  assert.deepEqual(tap(), [{ type: 'ping', kind: 'auto' }]);
  r.wait(0.5);
  assert.deepEqual(tap(), [{ type: 'ping', kind: 'auto' }]);
});

test('hold opens a wheel, the mouse selects, release emits, nothing selected cancels', () => {
  const r = rig();
  r.down('KeyF');
  r.wait(0.2);
  assert.equal(r.input.radial(), null);
  r.wait(0.1);
  assert.equal(r.input.radial()?.kind, 'ping');
  assert.deepEqual(r.input.radial()!.items.map((i) => i.id), ['regroup', 'hold', 'push', 'ammo', 'defend', 'revive', 'cycle']);
  assert.equal(r.input.radial()!.selected, -1);
  r.move(98, 22);
  const during = r.step();
  assert.equal(during.dYaw, 0, 'look feeds the wheel');
  assert.equal(r.input.radial()!.selected, 2);
  r.up('KeyF');
  assert.deepEqual(r.step().actions, [{ type: 'ping', kind: 'push' }]);
  assert.equal(r.input.radial(), null);

  r.down('KeyF');
  r.wait(0.3);
  r.up('KeyF');
  assert.deepEqual(r.step().actions, [], 'no selection');

  r.ctx.radialEnabled = (_kind, id) => id !== 'push';
  r.down('KeyF');
  r.wait(0.3);
  r.move(98, 22);
  r.frame();
  assert.equal(r.input.radial()!.items[2]!.enabled, false);
  r.up('KeyF');
  assert.deepEqual(r.step().actions, [], 'disabled item');
  assert.equal(sectorAt(0, -1, 7), 0);
  assert.equal(sectorAt(-1, 0, 4), 3);
});

test('heal and throwable: tap uses, hold picks from a wheel with the right stick or mouse', () => {
  const r = rig();
  r.key('Digit4');
  let c = r.step();
  assert.ok(has(c.pressed, Btn.Heal) && has(c.released, Btn.Heal));
  r.key('KeyG');
  c = r.step();
  assert.ok(has(c.pressed, Btn.Throw));

  r.down('KeyG');
  r.wait(0.3);
  assert.equal(r.input.radial()?.kind, 'throw');
  r.move(0, 60);
  r.frame();
  r.up('KeyG');
  c = r.step();
  assert.deepEqual(c.actions, [{ type: 'throwable', kind: 'cloud' }]);
  assert.ok(!has(c.pressed, Btn.Throw));

  const p = r.pad();
  p.set(12, true);
  r.wait(0.3);
  assert.equal(r.input.radial()?.kind, 'heal');
  p.sticks(0, 0, 0.87, 0.5);
  c = r.step();
  assert.equal(r.input.radial()!.selected, 1);
  assert.equal(c.dYaw, 0, 'camera holds still under the wheel');
  p.set(12, false);
  c = r.step();
  assert.deepEqual(c.actions, [{ type: 'heal', kind: 'pack' }]);
  assert.equal(c.dYaw, 0);
  assert.equal(r.step().dYaw, 0, 'the stick that chose must come home before it turns the view');
  p.sticks();
  r.frame();
  p.sticks(0, 0, 1, 0);
  assert.ok(r.step().dYaw < 0);

  // Letting the stick fall back and waiting is a cancel; releasing both together is not.
  p.sticks();
  p.set(12, true);
  r.wait(0.3);
  p.sticks(0, 0, 0, -1);
  r.frame();
  p.sticks();
  r.wait(0.05);
  p.set(12, false);
  assert.deepEqual(r.step().actions, [{ type: 'heal', kind: 'cell' }]);
  p.set(12, true);
  r.wait(0.3);
  p.sticks(0, 0, 0, -1);
  r.frame();
  p.sticks();
  r.wait(0.4);
  p.set(12, false);
  assert.deepEqual(r.step().actions, []);
});

test('bumper preset: with ping on Circle the left stick steers the wheel', () => {
  const r = rig();
  r.store.settings.bindings.dualsense = structuredClone(BUMPER_PAD);
  const p = r.pad();
  p.sticks(0, -1);
  assert.equal(r.step().moveY, 1);
  p.set(1, true);
  r.wait(0.3);
  assert.equal(r.input.radial()?.kind, 'ping');
  assert.equal(r.input.radial()!.selected, -1, 'running forward must not pick an item by itself');
  assert.equal(r.input.command().moveY, 0);
  p.sticks();
  r.frame();
  p.sticks(1, 0);
  r.frame();
  assert.equal(r.input.radial()!.selected, 2);
  p.set(1, false);
  let c = r.step();
  assert.deepEqual(c.actions, [{ type: 'ping', kind: 'push' }]);
  assert.equal(r.step().moveX, 0, 'the stick that chose does not then walk');
  p.sticks();
  r.frame();
  p.sticks(1, 0);
  c = r.step();
  assert.equal(c.moveX, 1);
});

test('fire and ADS held through a wheel must be pressed again', () => {
  const r = rig();
  r.mouseDown(0);
  assert.ok(has(r.step().held, Btn.Fire));
  r.down('KeyF');
  r.wait(0.3);
  let c = r.input.command();
  assert.ok(!has(c.held, Btn.Fire) && has(c.released, Btn.Fire));
  r.mouseDown(2);
  assert.ok(!has(r.step().held, Btn.Ads), 'pressed while open');
  r.up('KeyF');
  c = r.step();
  assert.ok(!has(c.held, Btn.Fire | Btn.Ads), 'still latched after closing');
  r.mouseUp(0);
  r.mouseUp(2);
  r.frame();
  r.mouseDown(0);
  c = r.step();
  assert.ok(has(c.pressed, Btn.Fire) && has(c.held, Btn.Fire));
});

test('swap and holster: keyboard holster is a hold; pad Y taps to swap and holds to holster', () => {
  const r = rig();
  r.key('KeyH');
  assert.equal(r.step().pressed, 0, 'a tap of H does nothing');
  r.down('KeyH');
  r.wait(0.4);
  assert.ok(has(r.input.command().pressed, Btn.Holster));
  r.up('KeyH');
  r.scroll(-120);
  assert.ok(has(r.step().pressed, Btn.Swap));

  const p = r.pad();
  p.set(3, true);
  assert.equal(r.step().pressed, 0, 'undecided while held briefly');
  p.set(3, false);
  let c = r.step();
  assert.ok(has(c.pressed, Btn.Swap) && !has(c.pressed, Btn.Holster));
  p.set(3, true);
  r.wait(0.4);
  c = r.input.command();
  assert.ok(has(c.pressed, Btn.Holster) && !has(c.pressed, Btn.Swap));
  p.set(3, false);
  assert.ok(!has(r.step().pressed, Btn.Swap));
});

test('toggle crouch stays on, and a jump releases it only after the jump has gone out', () => {
  const r = rig();
  r.store.settings.controls.crouchMode = 'toggle';
  r.key('KeyC');
  assert.ok(has(r.step().held, Btn.Crouch));
  assert.ok(has(r.step().held, Btn.Crouch));
  r.key('KeyC');
  let c = r.step();
  assert.ok(!has(c.held, Btn.Crouch) && has(c.released, Btn.Crouch));
  r.key('KeyC');
  r.frame();
  r.down('Space');
  c = r.step();
  assert.ok(has(c.held, Btn.Jump) && has(c.held, Btn.Crouch));
  c = r.step();
  assert.ok(!has(c.held, Btn.Crouch) && has(c.released, Btn.Crouch));

  r.store.settings.controls.crouchMode = 'hold';
  r.down('KeyC');
  assert.ok(has(r.step().held, Btn.Crouch));
  r.up('KeyC');
  assert.ok(!has(r.step().held, Btn.Crouch));
});

test('a toggle-crouch slide-jump driven by real input still launches a wake in the sim', () => {
  const r = rig();
  r.store.settings.controls.crouchMode = 'toggle';
  r.store.settings.controls.sprintMode = 'toggle';
  const sim = makeSim([{ pos: vec(5, 0.01, 45) }]);
  const a = sim.actors[0]!;
  const tick = (n = 1): void => {
    for (let i = 0; i < n; i++) sim.step(new Map([[0, r.step()]]));
  };
  r.down('KeyW');
  r.key('ShiftLeft');
  tick(seconds(1.2));
  r.key('KeyC');
  tick();
  assert.ok(a.move.sliding);
  for (let i = 0; i < 60 && !wakeReady(sim, a); i++) tick();
  assert.ok(wakeReady(sim, a));
  r.key('Space');
  tick();
  assert.equal(sim.wakes.length, 1);
  assert.ok(!has(r.step().held, Btn.Crouch));
});

test('toggle sprint drops when you stop; auto-sprint needs a full push', () => {
  const r = rig();
  r.store.settings.controls.sprintMode = 'toggle';
  r.down('KeyW');
  r.key('ShiftLeft');
  assert.ok(has(r.step().held, Btn.Sprint));
  assert.ok(has(r.step().held, Btn.Sprint), 'stays on');
  r.key('ShiftLeft');
  assert.ok(!has(r.step().held, Btn.Sprint), 'second press turns it off');
  r.key('ShiftLeft');
  r.frame();
  r.up('KeyW');
  r.wait(0.4);
  assert.ok(!has(r.input.command().held, Btn.Sprint), 'stopped moving');

  r.store.settings.controls.sprintMode = 'hold';
  r.store.settings.controls.autoSprint = true;
  const p = r.pad();
  p.sticks(0, -0.6);
  assert.ok(!has(r.step().held, Btn.Sprint), 'walking');
  p.sticks(0, -1);
  assert.ok(has(r.step().held, Btn.Sprint));
  p.sticks(0, 1);
  assert.ok(!has(r.step().held, Btn.Sprint), 'backwards');
});

test('nothing held across a menu or latch() acts until released; movement carries on', () => {
  const r = rig();
  const sim = makeSim([{ pos: vec(5, 0.01, 45) }]);
  const a = sim.actors[0]!;
  const run = (s: number): void => {
    for (let i = 0; i < seconds(s); i++) sim.step(new Map([[0, r.step()]]));
  };
  const ammo = (): number => a.weapons[a.active]!.ammo;
  run(1);
  const full = ammo();
  r.down('KeyW');
  r.mouseDown(0);
  run(0.2);
  const fired = ammo();
  assert.ok(fired < full);

  r.menu(true);
  assert.equal(r.input.command().held, 0);
  r.menu(false);
  run(0.6);
  assert.equal(ammo(), fired, 'held mouse must not keep firing after the menu');
  assert.equal(r.input.command().moveY, 1, 'walking carries on');
  r.mouseUp(0);
  r.mouseDown(0);
  run(0.3);
  assert.ok(ammo() < fired);

  r.input.latch();
  assert.ok(!has(r.step().held, Btn.Fire));
  r.mouseUp(0);
  r.mouseDown(0);
  assert.ok(has(r.step().pressed, Btn.Fire));
});

test('the pad button that closes a menu does not also jump, and a queued press is not replayed', () => {
  const r = rig();
  const p = r.pad();
  r.menu(true);
  // Still mashing jump as the menu appears: nothing is clicked.
  p.set(0, true);
  assert.deepEqual(r.intents(), []);
  p.set(0, false);
  r.wait(0.5);
  p.set(0, true);
  assert.deepEqual(r.intents(), ['confirm']);
  r.menu(false);
  let c = r.step();
  assert.ok(!has(c.pressed, Btn.Jump) && !has(c.held, Btn.Jump));
  p.set(0, false);
  r.frame();
  p.set(0, true);
  assert.ok(has(r.step().pressed, Btn.Jump));
  p.set(0, false);
  r.frame();

  // A key pressed between the last gameplay frame and the menu frame is stale.
  r.down('Escape');
  r.down('Space');
  r.ctx.gameplay = false;
  r.frame();
  r.ctx.gameplay = true;
  c = r.step();
  assert.ok(!has(c.pressed, Btn.Jump));
});

test('trigger press and release points have hysteresis', () => {
  const r = rig();
  const p = r.pad();
  const pull = (v: number): boolean => {
    p.set(7, v > 0.1, v);
    return has(r.step().held, Btn.Fire);
  };
  assert.deepEqual([0.4, 0.55, 0.35, 0.25, 0.45, 0.5].map(pull), [false, true, true, false, false, true]);
});

test('drift never steals the mouse; deliberate input hot swaps both ways', () => {
  const r = rig();
  const p = r.pad();
  r.key('KeyK');
  r.frame();
  for (const drift of [[0.1, -0.05, 0.08, 0.06], [0.18, 0, 0, -0.19], [0.26, 0, 0, 0.27]] as const) {
    p.sticks(...drift);
    r.wait(0.2);
    const c = r.input.command();
    assert.equal(r.input.lastDevice(), 'kbm', `drift ${drift}`);
    assert.deepEqual([c.moveX, c.moveY, c.dYaw, c.dPitch], [0, 0, 0, 0], `drift ${drift}`);
  }
  p.sticks(0, -0.8);
  assert.ok(r.step().moveY > 0.7);
  assert.equal(r.input.lastDevice(), 'dualsense');
  p.sticks();
  r.frame();
  r.move(20, 0);
  assert.equal(r.input.lastDevice(), 'kbm');
  p.set(0, true);
  r.frame();
  assert.equal(r.input.lastDevice(), 'dualsense');
  r.key('KeyW');
  assert.equal(r.input.lastDevice(), 'kbm');
  const other = r.pad(XBOX);
  other.set(1, true);
  r.frame();
  assert.equal(r.input.lastDevice(), 'xbox');

  // A stick stuck off-centre from the moment it appears is ignored while the mouse is in use.
  const stuck = rig();
  const bad = new FakePad(0, DUALSENSE);
  bad.sticks(0, 0, 0.7, 0);
  stuck.pads.push(bad);
  stuck.wait(0.5);
  assert.equal(stuck.input.command().dYaw, 0);
  assert.equal(stuck.input.lastDevice(), 'kbm');
});

test('stick look: deadzone, response curve, turn boost, aim slowdown, ADS and invert', () => {
  const r = rig();
  const p = r.pad();
  const frameLook = (rx: number, ry = 0): Command => {
    p.sticks(0, 0, rx, ry);
    return r.step();
  };
  p.set(10, true); // Make the pad the device in use.
  r.frame();
  assert.equal(frameLook(0.085).dYaw, 0, 'inside the dead zone');
  const mag = (0.5 - 0.09) / (0.96 - 0.09);
  close(frameLook(0.5).dYaw, -(mag ** 1.8) * 3.6 * FRAME, 'curve');
  close(frameLook(1).dYaw, -3.6 * FRAME, 'no boost on a flick');
  r.wait(0.7);
  r.input.command();
  close(frameLook(1).dYaw, -3.6 * 1.35 * FRAME, 'boosted');
  r.ctx.aimSlow = 0.5;
  close(frameLook(1).dYaw, -3.6 * 1.35 * 0.5 * FRAME, 'slowed');
  r.ctx.aimSlow = 1;
  r.ctx.ads = 1;
  r.ctx.zoom = 0.8;
  close(frameLook(1).dYaw, -3.6 * 0.85 * 0.8 * FRAME, 'ads has no boost');
  r.ctx.ads = 0;
  r.ctx.zoom = 1;
  frameLook(0);
  assert.ok(frameLook(0, 0.7).dPitch < 0, 'pushing down looks down');
  r.store.settings.controls.padInvertY = true;
  assert.ok(frameLook(0, 0.7).dPitch > 0);
});

test('movement stick is analog and combines with keys without exceeding full speed', () => {
  const r = rig();
  const p = r.pad();
  p.sticks(0, -0.5);
  close(r.step().moveY, (0.5 - 0.14) / (0.92 - 0.14), 'analog');
  p.sticks(1, 0);
  r.down('KeyW');
  const c = r.step();
  close(Math.hypot(c.moveX, c.moveY), 1, 'bounded');
});

test('menus: d-pad and stick navigate with repeat, buttons confirm, back, tab and pause', () => {
  const r = rig();
  const p = r.pad();
  p.set(13, true); // Held as the menu opens: must be released first.
  r.frame();
  r.menu(true);
  r.wait(0.6);
  assert.deepEqual(r.input.takeUiIntents().filter((i) => i === 'navDown'), []);
  p.set(13, false);
  r.frame();
  p.set(13, true);
  r.wait(0.35);
  assert.deepEqual(r.input.takeUiIntents(), ['navDown']);
  r.wait(0.1);
  assert.deepEqual(r.input.takeUiIntents(), ['navDown'], 'repeat after the delay');
  r.wait(0.55);
  assert.ok(r.input.takeUiIntents().length >= 4);
  p.set(13, false);
  r.frame();
  p.sticks(-0.9, 0);
  assert.deepEqual(r.intents(), ['navLeft']);
  p.sticks();
  r.frame();

  for (const [button, intent] of [[0, 'confirm'], [1, 'back'], [3, 'restart'], [4, 'tabPrev'], [5, 'tabNext'], [9, 'pause']] as const) {
    p.set(button, true);
    assert.deepEqual(r.intents(), [intent]);
    p.set(button, false);
    r.frame();
  }
  const c = r.input.command();
  assert.deepEqual([c.held, c.pressed, c.actions.length, c.dYaw], [0, 0, 0, 0], 'menus send nothing to the sim');
});

test('menus: the left stick can steer a map cursor, unless it was already held', () => {
  const r = rig();
  const p = r.pad();
  p.sticks(0, -1); // Still walking forward as the menu opens.
  r.frame();
  r.menu(true);
  r.frame();
  assert.deepEqual(r.input.menuStick(), { x: 0, y: 0 });
  p.sticks();
  r.frame();
  p.sticks(0.8, 0.6);
  r.frame();
  const s = r.input.menuStick();
  assert.ok(s.x > 0.5 && s.y > 0.3, `right and down on screen: ${s.x}, ${s.y}`);
  r.menu(false);
  assert.deepEqual(r.input.menuStick(), { x: 0, y: 0 });
});

test('menus by keyboard: arrows, confirm, back and tabs in order, and text boxes keep their keys', () => {
  const r = rig();
  r.menu(true);
  const press = (code: string, target?: unknown): UiIntent[] => {
    r.down(code, target);
    r.up(code);
    return r.intents();
  };
  assert.deepEqual([...press('KeyR'), ...press('Escape')], [], 'too soon after play');
  r.wait(0.5);
  assert.deepEqual(press('ArrowDown'), ['navDown']);
  assert.deepEqual(press('ArrowLeft'), ['navLeft']);
  assert.deepEqual(press('Escape'), ['back']);
  assert.deepEqual(press('Backspace'), ['back']);
  assert.deepEqual(press('KeyQ'), ['tabPrev']);
  assert.deepEqual(press('KeyE'), ['tabNext']);
  assert.deepEqual(press('KeyM'), ['map']);
  assert.deepEqual(press('Tab'), ['inventory']);
  assert.deepEqual(press('Enter'), ['confirm']);
  assert.deepEqual(press('Space'), ['confirm']);
  r.key('ArrowDown');
  r.key('ArrowDown');
  r.key('Enter');
  assert.deepEqual(r.intents(), ['navDown', 'navDown', 'confirm'], 'keys arriving in one frame keep their order');
  r.send('keydown', { code: 'ArrowDown', repeat: true });
  assert.deepEqual(r.intents(), [], 'repeat of a key that is not held');
  r.down('ArrowDown');
  r.send('keydown', { code: 'ArrowDown', repeat: true });
  assert.deepEqual(r.intents(), ['navDown', 'navDown']);
  r.up('ArrowDown');

  const box = { tagName: 'INPUT', type: 'number' };
  assert.deepEqual(press('KeyM', box), []);
  assert.deepEqual(press('Enter', box), []);
  assert.deepEqual(press('Backspace', box), []);
  assert.deepEqual(press('ArrowLeft', box), []);
  assert.deepEqual(press('Escape', box), ['back']);
  const down = r.down('ArrowDown', box);
  assert.ok(down.defaultPrevented, 'the number must not change');
  assert.deepEqual(r.intents(), ['navDown']);
});

test('gameplay intents: pause, map, inventory, reset, dev overlay and spectate', () => {
  const r = rig();
  const press = (code: string): UiIntent[] => {
    r.down(code);
    r.up(code);
    return r.intents();
  };
  assert.deepEqual(press('Escape'), ['pause']);
  assert.deepEqual(press('KeyP'), ['pause']);
  assert.deepEqual(press('KeyM'), ['map']);
  assert.deepEqual(press('Tab'), ['inventory']);
  assert.deepEqual(press('Backspace'), ['resetRange']);
  assert.deepEqual(press('F3'), ['devOverlay']);
  assert.deepEqual(press('Backquote'), ['devOverlay']);
  r.mouseDown(0);
  assert.deepEqual(r.intents(), ['spectateNext']);
  r.mouseDown(2);
  assert.deepEqual(r.intents(), ['spectatePrev']);

  const p = r.pad();
  p.set(8, true);
  assert.deepEqual(r.intents(), [], 'View waits to see if it is held');
  p.set(8, false);
  assert.deepEqual(r.intents(), ['inventory']);
  p.set(8, true);
  r.wait(1);
  p.set(8, false);
  assert.deepEqual(r.intents(), ['resetRange']);
  p.set(9, true);
  assert.deepEqual(r.intents(), ['pause']);
  p.set(4, true);
  assert.deepEqual(r.intents(), ['spectatePrev']);
});

test('capture returns the next code without acting on it, and remaps apply at once', async () => {
  const r = rig();
  let next = r.input.captureBinding('kbm');
  r.down('KeyT');
  assert.equal(await next, 'KeyT');
  r.up('KeyT');
  next = r.input.captureBinding('kbm');
  r.down('Escape');
  assert.equal(await next, null);
  assert.deepEqual(r.intents(), [], 'the cancelling Escape does not also pause');
  next = r.input.captureBinding('kbm');
  r.mouseDown(3);
  assert.equal(await next, 'Mouse3');
  assert.ok(r.send('click').defaultPrevented, 'the click that follows is swallowed');
  next = r.input.captureBinding('kbm');
  r.scroll(100);
  assert.equal(await next, 'WheelDown');
  next = r.input.captureBinding('kbm');
  r.input.cancelCapture();
  assert.equal(await next, null);

  const p = r.pad();
  next = r.input.captureBinding('dualsense');
  p.set(4, true);
  r.frame();
  assert.equal(await next, 'B4');
  assert.ok(!has(r.step().held, Btn.Tactical), 'the captured press does not use the tactical');
  p.set(4, false);
  r.frame();

  r.store.settings.bindings.kbm.jump = ['KeyT'];
  r.down('Space');
  assert.ok(!has(r.step().pressed, Btn.Jump));
  r.down('KeyT');
  assert.ok(has(r.step().pressed, Btn.Jump));
  assert.equal(r.input.glyph('jump'), 'T');
});

test('glyphs follow the device in use', () => {
  const r = rig();
  const all = () => (['interact', 'jump', 'sprint', 'fire', 'swap', 'inventory', 'ping', 'reload', 'forward'] as const).map((a) => r.input.glyph(a));
  assert.deepEqual(all(), ['E', 'Space', 'Shift', 'LMB', 'Wheel', 'Tab', 'MMB', 'R', 'W']);
  const ps = r.pad();
  ps.set(0, true);
  r.frame();
  assert.deepEqual(all(), ['Square', 'Cross', 'L3', 'R2', 'Triangle', 'Touchpad', 'R1', '—', 'L Stick']);
  const xbox = r.pad(XBOX);
  xbox.set(0, true);
  r.frame();
  assert.deepEqual(all(), ['X', 'A', 'LS', 'RT', 'Y', 'View', 'RB', '—', 'L Stick']);
});

test('disconnect, reconnect, lost pointer lock and lost focus never leave a button stuck', () => {
  const r = rig();
  const p = r.pad();
  p.set(7, true);
  assert.ok(has(r.step().held, Btn.Fire));
  assert.equal(r.input.takeDisconnect(), false);
  r.pads[0] = null;
  let c = r.step();
  assert.ok(!has(c.held, Btn.Fire) && has(c.released, Btn.Fire));
  assert.equal(r.input.takeDisconnect(), true);
  assert.equal(r.input.takeDisconnect(), false);
  const again = new FakePad(0, DUALSENSE);
  again.set(7, true);
  r.pads[0] = again;
  assert.ok(!has(r.step().held, Btn.Fire), 'held as it reconnects');
  again.set(7, false);
  r.frame();
  again.set(7, true);
  assert.ok(has(r.step().pressed, Btn.Fire));

  r.down('KeyW');
  r.mouseDown(2);
  c = r.step();
  assert.ok(has(c.held, Btn.Ads));
  r.unlock();
  c = r.step();
  assert.ok(!has(c.held, Btn.Ads) && c.moveY === 1, 'lock loss drops the mouse, not the keyboard');
  assert.equal(r.input.takePointerLockLost(), true);
  assert.equal(r.input.takePointerLockLost(), false);
  r.send('blur');
  assert.equal(r.step().moveY, 0);
});

test('a click without pointer lock never shoots; game keys are only captured during play', () => {
  const r = rig();
  r.unlock();
  r.input.takePointerLockLost();
  r.mouseDown(0);
  assert.equal(r.step().pressed, 0);
  r.input.requestPointerLock();
  assert.ok(r.input.pointerLocked());

  assert.ok(r.down('Tab').defaultPrevented);
  assert.ok(r.down('KeyW').defaultPrevented);
  assert.ok(!r.down('F5').defaultPrevented);
  r.menu(true);
  assert.ok(!r.down('Tab').defaultPrevented);
  assert.ok(!r.down('Space').defaultPrevented);
});

test('raw mouse input is asked for only until the platform turns it down', async () => {
  const r = rig();
  const asked: boolean[] = [];
  r.env.requestPointerLock = (_canvas, options) => {
    asked.push(!!options?.unadjustedMovement);
    if (!options?.unadjustedMovement) return Promise.resolve();
    return Promise.reject(Object.assign(new Error('no raw input'), { name: 'NotSupportedError' }));
  };
  for (let i = 0; i < 2; i++) {
    r.unlock();
    r.input.requestPointerLock();
    await new Promise((done) => setImmediate(done));
  }
  assert.deepEqual(asked, [true, false, false], 'a refused raw request would spend the gesture-free re-lock');
});

test('a gadget preview turns ADS into cancel', () => {
  const r = rig();
  r.ctx.previewing = true;
  r.mouseDown(2);
  const c = r.step();
  assert.deepEqual(c.actions, [{ type: 'cancel' }]);
  assert.ok(!has(c.held, Btn.Ads) && !has(c.pressed, Btn.Ads));
  r.ctx.previewing = false;
  assert.ok(!has(r.step().held, Btn.Ads), 'the same press does not then aim');
});

test('dispose removes every listener', () => {
  const r = rig();
  assert.ok(r.window.listeners > 0 && r.document.listeners > 0);
  r.input.dispose();
  assert.equal(r.window.listeners, 0);
  assert.equal(r.document.listeners, 0);
});

test('toggle crouch: letting go of a cable latches nothing, and lands on your feet', () => {
  const r = rig();
  r.store.settings.controls.crouchMode = 'toggle';
  const sim = makeSim([{ pos: vec(CABLE.x0, 0.31, CABLE.z), yaw: -Math.PI / 2 }], {}, undefined, buildRangeMap());
  const a = sim.actors[0]!;
  const tick = (n = 1): void => {
    for (let i = 0; i < n; i++) {
      r.ctx.traversing = !!(a.move.cable || a.move.mantle); // as the app reports it
      sim.step(new Map([[a.id, r.step()]]));
    }
  };
  const tap = (code: string): void => {
    r.down(code);
    tick();
    r.up(code);
    tick();
  };
  tick(5);
  tap('KeyE');
  tick(seconds(0.5));
  assert.ok(a.move.cable, 'riding');
  tap('KeyC');
  assert.ok(!a.move.cable, 'dropped');
  tick(seconds(2));
  assert.ok(a.move.grounded && !a.move.crouched, 'standing after the drop');
  tap('KeyC');
  assert.ok(a.move.crouched, 'on the ground the same press still latches');
});

test('toggle stances: after a slide one sprint press stands up into a sprint', () => {
  const r = rig();
  r.store.settings.controls.crouchMode = 'toggle';
  const pad = r.pad();
  const sim = makeSim([{ pos: vec(5, 0.01, 48), yaw: 0 }]);
  const a = sim.actors[0]!;
  const tick = (n = 1): void => {
    for (let i = 0; i < n; i++) sim.step(new Map([[a.id, r.step()]]));
  };
  const tap = (button: number): void => {
    pad.set(button, true);
    tick(2);
    pad.set(button, false);
    tick();
  };
  pad.sticks(0, -1);
  tick();
  tap(10); // L3: sprint on
  tick(seconds(1));
  assert.ok(a.move.sprinting);
  tap(1); // Circle: toggled crouch, so a slide
  assert.ok(a.move.sliding);
  tick(seconds(2.5));
  assert.ok(!a.move.sliding && a.move.crouched && !a.move.sprinting, 'crouched after the slide');
  tap(10);
  tick(5);
  assert.ok(!a.move.crouched && a.move.sprinting, `crouched ${a.move.crouched}, sprinting ${a.move.sprinting}`);
});

test('a trigger held into the next round stays quiet, however many steps its first frame runs', () => {
  for (const perFrame of [1, 2, 4, 6]) {
    const r = rig();
    const session = new Session({
      mode: 'skirmish', seed: 5, specialist: 'skiff', difficulty: 'normal', wakes: true,
      thirdParty: false, squads: 2, human: true,
    });
    for (const a of session.sim.actors) if (a.squad !== 0) a.life = 'out';
    session.step(emptyCommand()); // round 1 is won: the intermission starts
    r.pad().set(7, true); // R2 goes down now and is never let go
    const events: GameEvent[] = [];
    let owed = 0;
    let after = 0;
    let shots = 0;
    for (let frame = 0; frame < 600 && after < 30; frame++) {
      r.input.poll(perFrame * DT, r.ctx);
      events.length = 0;
      owed = runSteps(session, owed + perFrame * DT, () => r.input.command(), () => r.input.latch(), events);
      shots += events.filter((e) => e.t === 'shot' && e.actor === session.playerId).length;
      if (session.round === 2) after++;
    }
    assert.equal(after, 30, 'round 2 is under way');
    assert.equal(shots, 0, `${perFrame} step(s) a frame`);
  }
});

test('the developer view keys reach the app in play and over a spectator bar', () => {
  const r = rig();
  r.key('BracketRight');
  assert.deepEqual(r.intents(), ['botNext']);
  r.key('BracketLeft');
  assert.deepEqual(r.intents(), ['botPrev']);
  r.menu(true);
  r.key('BracketRight');
  assert.deepEqual(r.intents(), ['botNext']);
});
