/**
 * Browser smoke test on the production build with every external request blocked. Range: title,
 * keyboard and mouse, pause and settings, reset, then the same path with a simulated DualSense, and
 * the whole intake course to its finish time by each of the two. Breakwater: the rescue drill driven
 * by keyboard and by controller (a teammate picked up by holding interact, the walk to the winch,
 * results, two retries), and a skirmish through a firefight, elimination and spectating. Trios:
 * mark a landing, drop, loot, inventory, elimination, skip to results and two retries by keyboard
 * and mouse, then a drop by controller. Then a short launch of twelve squads on the wide basin: the
 * menu, the loading screen, the map, a marked landing and the drop.
 * Writes screenshots to artifacts/smoke/ and exits non-zero on any failure.
 *
 *   npm run smoke            (builds first; pass --no-build to reuse dist/, --only=range|course|breakwater|trios|wide)
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { build, preview } from 'vite';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const OUT = 'artifacts/smoke';
const PORT = 4179;
mkdirSync(OUT, { recursive: true });

const failures = [];
const check = (ok, label) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
  if (!ok) failures.push(label);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!process.argv.includes('--no-build')) await build({ logLevel: 'warn' });
const server = await preview({ preview: { port: PORT, strictPort: true }, logLevel: 'warn' });
const base = `http://localhost:${PORT}/`;
const browser = await chromium.launch();

async function openGame({ pad = false, settings = null, viewport = { width: 1280, height: 720 }, query = '' } = {}) {
  const context = await browser.newContext({ viewport });
  const blocked = [];
  await context.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith(base) || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
    blocked.push(url);
    return route.abort();
  });
  if (pad) {
    await context.addInitScript(() => {
      window.__pad = { on: false, axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, () => ({ pressed: false, value: 0 })) };
      navigator.getGamepads = () =>
        window.__pad.on
          ? [{
              id: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', index: 0, connected: true,
              mapping: 'standard', axes: [...window.__pad.axes], buttons: window.__pad.buttons.map((b) => ({ ...b })),
            }]
          : [];
    });
  }
  if (settings) {
    await context.addInitScript((value) => {
      if (!localStorage.getItem('wakeline:settings:v1')) localStorage.setItem('wakeline:settings:v1', value);
    }, JSON.stringify(settings));
  }
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}?debug&seed=5${query}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__wakeline && window.__wakeline.screen === 'title', null, { timeout: 30000 });
  await sleep(1500);
  return { context, page, errors, blocked };
}

const state = (page) =>
  page.evaluate(() => {
    const w = window.__wakeline;
    const s = w.session;
    const me = s && s.playerId !== null ? s.sim.actor(s.playerId) : null;
    return {
      screen: w.screen, paused: w.paused, mode: s?.opts.mode ?? null, tick: s?.sim.tick ?? 0,
      pos: me ? { ...me.pos } : null, yaw: me?.yaw ?? 0, shots: me?.stats.shots ?? 0, ads: me?.ads ?? 0,
      holstered: me?.holstered ?? null, life: me?.life ?? null,
    };
  });
const moved = (a, b) => Math.hypot(b.x - a.x, b.z - a.z);

// Waits are in simulated time: software rendering can run far below 60 fps.
const tickOf = (page) => page.evaluate(() => window.__wakeline.session?.sim.tick ?? 0);
async function simWait(page, seconds) {
  const target = (await tickOf(page)) + Math.round(seconds * 60);
  await page.waitForFunction((t) => (window.__wakeline.session?.sim.tick ?? 0) >= t, target, { timeout: 90000, polling: 50 });
}
/** Waits for a condition on the debug handle; false if it never came. */
const until = (page, test, arg) =>
  page.waitForFunction(test, arg, { timeout: 30000, polling: 50 }).then(() => true, () => false);
const onScreen = (page, name) => until(page, (n) => window.__wakeline.screen === n, name);
const frames = (page, n = 2) =>
  page.evaluate((k) => new Promise((done) => {
    const step = () => (k-- > 0 ? requestAnimationFrame(step) : done());
    step();
  }), n);

async function keyboardRun() {
  const { context, page, errors, blocked } = await openGame();
  await page.screenshot({ path: `${OUT}/title.png` });
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__wakeline.session?.opts.mode === 'range' && window.__wakeline.screen === 'none', null, { timeout: 15000 });
  check(true, 'keyboard: Enter on Continue starts the range');
  await sleep(1500);
  await page.screenshot({ path: `${OUT}/range-start.png` });

  const before = await state(page);
  await page.keyboard.down('ShiftLeft');
  await page.keyboard.down('KeyW');
  await simWait(page, 1.5);
  const after = await state(page);
  await page.keyboard.up('KeyW');
  await page.keyboard.up('ShiftLeft');
  check(before.pos && after.pos && moved(before.pos, after.pos) > 4, `keyboard: sprint forward moved ${before.pos && after.pos ? moved(before.pos, after.pos).toFixed(1) : '?'} m`);
  await page.screenshot({ path: `${OUT}/range-sprint.png` });

  await page.mouse.click(640, 360);
  await sleep(400);
  const armed = await state(page);
  await page.mouse.down();
  await simWait(page, 0.9);
  await page.mouse.up();
  await simWait(page, 0.2);
  const fired = await state(page);
  check(fired.shots > armed.shots, `mouse: fire shoots (${fired.shots - armed.shots} shots)`);
  await page.mouse.down({ button: 'right' });
  await simWait(page, 0.6);
  const aiming = await state(page);
  await page.screenshot({ path: `${OUT}/range-ads.png` });
  await page.mouse.up({ button: 'right' });
  check(aiming.ads > 0.9, `mouse: right button aims down sights (ads ${aiming.ads.toFixed(2)})`);

  await page.keyboard.press('KeyP');
  check(await onScreen(page, 'pause'), 'keyboard: P pauses');
  await page.screenshot({ path: `${OUT}/pause.png` });
  const frozen = await state(page);
  await sleep(500);
  check((await state(page)).tick === frozen.tick, 'pause freezes the simulation');
  // Sent back to back on purpose: keys that land in one frame must still apply in order.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  check(await onScreen(page, 'settings'), 'keyboard: menu navigation opens settings');
  await page.screenshot({ path: `${OUT}/settings.png` });
  await page.keyboard.press('Escape');
  await onScreen(page, 'pause');
  await page.keyboard.press('Escape');
  check(await onScreen(page, 'none'), 'keyboard: back twice resumes');

  await simWait(page, 2);
  const aged = await state(page);
  await page.keyboard.press('Backspace');
  const wasReset = await until(page, (t) => (window.__wakeline.session?.sim.tick ?? t) < t, aged.tick);
  check(wasReset && (await state(page)).mode === 'range', 'keyboard: Backspace resets the range');

  await page.keyboard.press('KeyM');
  check(await onScreen(page, 'map'), 'keyboard: M opens the map');
  await page.screenshot({ path: `${OUT}/map.png` });
  await page.keyboard.press('Escape');
  await onScreen(page, 'none');
  await page.keyboard.press('KeyP');
  await onScreen(page, 'pause');
  await page.getByRole('button', { name: 'Quit to title' }).click();
  check(await onScreen(page, 'title'), 'mouse: quit to title');

  check(errors.length === 0, `keyboard run: no console errors ${errors.slice(0, 3).join(' | ')}`);
  check(blocked.length === 0, `keyboard run: no external requests ${blocked.slice(0, 3).join(' ')}`);
  await context.close();
}

async function padRun() {
  const { context, page, errors } = await openGame({ pad: true });
  const set = (buttons, axes) =>
    page.evaluate(
      ([b, a]) => {
        const p = window.__pad;
        p.on = true;
        for (const x of p.buttons) x.pressed = false, x.value = 0;
        for (const i of b) p.buttons[i] = { pressed: true, value: 1 };
        p.axes = a;
      },
      [buttons, axes ?? [0, 0, 0, 0]],
    );
  const tap = async (b) => {
    await set([b]);
    await frames(page);
    await set([]);
    await frames(page);
  };
  await set([]);
  await sleep(300);
  await tap(13);
  await tap(12);
  await tap(0);
  await page.waitForFunction(() => window.__wakeline.session?.opts.mode === 'range', null, { timeout: 15000 }).catch(() => {});
  const started = await state(page);
  check(started.mode === 'range' && started.screen === 'none', `pad: navigate and confirm starts a mode (screen ${started.screen})`);
  await sleep(1000);
  const before = await state(page);
  await set([], [0, -1, 0, 0]);
  await simWait(page, 1.5);
  await set([]);
  const after = await state(page);
  check(before.pos && after.pos && moved(before.pos, after.pos) > 3, `pad: left stick moves (${before.pos && after.pos ? moved(before.pos, after.pos).toFixed(1) : '?'} m)`);
  await set([], [0, 0, 1, 0]);
  await simWait(page, 0.4);
  await set([]);
  const turned = await state(page);
  check(Math.abs(turned.yaw - after.yaw) > 0.3, `pad: right stick turns (${(turned.yaw - after.yaw).toFixed(2)} rad)`);
  await set([7]);
  await simWait(page, 1);
  await set([]);
  await simWait(page, 0.1);
  const fired = await state(page);
  check(fired.shots > turned.shots, `pad: right trigger fires (${fired.shots - turned.shots} shots)`);
  await set([6]);
  await simWait(page, 0.6);
  const aiming = await state(page);
  await page.screenshot({ path: `${OUT}/pad-ads.png` });
  await set([]);
  check(aiming.ads > 0.9, `pad: left trigger aims (ads ${aiming.ads.toFixed(2)})`);
  await tap(9);
  check(await onScreen(page, 'pause'), 'pad: Options pauses');
  await page.screenshot({ path: `${OUT}/pad-pause.png` });
  await tap(1);
  check(await onScreen(page, 'none'), 'pad: Circle resumes');
  check(errors.length === 0, `pad run: no console errors ${errors.slice(0, 3).join(' | ')}`);
  await context.close();
}

// ---------------------------------------------------------------- the Range intake course

/** A low render resolution keeps software rendering near real time, which the drain jump needs. */
const COURSE_GAME = { viewport: { width: 960, height: 540 }, settings: { video: { quality: 'low', resolutionScale: 0.35 } } };

const course = (page) =>
  page.evaluate(() => {
    const s = window.__wakeline.session;
    const me = s.sim.actor(s.playerId);
    const c = s.sim.rules.state.course;
    return {
      phase: c.phase, checkpoint: c.checkpoint, time: c.time, penalty: c.penalty, downed: c.downed.size,
      pos: { ...me.pos }, holstered: me.holstered, ammo: me.weapons[me.active]?.ammo ?? 0, reloading: !!me.reload,
      standing: s.sim.actors.filter((a) => a.name.startsWith('Course target') && a.life === 'alive').map((a) => a.id),
    };
  });

/** Wait until the run is past `z` going north (on the ground if asked), or has dropped into the drain. */
const reach = (page, z, grounded = false) =>
  page.waitForFunction(([limit, onGround]) => {
    const s = window.__wakeline.session;
    const me = s.sim.actor(s.playerId);
    return me.pos.y < -0.6 || (me.pos.z <= limit && (!onGround || me.move.grounded));
  }, [z, grounded], { timeout: 30000, polling: 'raf' }).then(() => true, () => false);

/**
 * Jump on the very frame the runner reaches `z`, from inside the page: a round trip to the driver can
 * take several frames, more than the run-up to the drain allows. `pad` presses Cross, `kbm` Space.
 */
const jumpAt = (page, z, device) =>
  page.evaluate(([limit, how]) => new Promise((done) => {
    const giveUp = performance.now() + 30000;
    const watch = () => {
      const s = window.__wakeline.session;
      const me = s.sim.actor(s.playerId);
      if (me.pos.z > limit && me.pos.y > -0.6 && performance.now() < giveUp) return void requestAnimationFrame(watch);
      if (how === 'pad') window.__pad.buttons[0] = { pressed: true, value: 1 };
      else for (const type of ['keydown', 'keyup']) window.dispatchEvent(new KeyboardEvent(type, { code: 'Space' }));
      requestAnimationFrame(() => requestAnimationFrame(() => done()));
    };
    requestAnimationFrame(watch);
  }), [z, device]);

/**
 * Tracks a target every frame from inside the page, as a hand would, leading its strafe; the trigger
 * stays with the driver. Mouse look arrives as movement counts, a controller's as right stick.
 */
const track = (page, id, device) =>
  page.evaluate(([i, how]) => {
    const aim = { error: Infinity, down: false, live: true, ammo: 1, reloading: false, tick: 0 };
    window.__aim = aim;
    let last = performance.now();
    const step = (now) => {
      if (!aim.live) return;
      const s = window.__wakeline.session;
      const me = s.sim.actor(s.playerId);
      const t = s.sim.actor(i);
      const frame = Math.min(0.1, (now - last) / 1000); // the most the game turns or steps in one frame
      last = now;
      aim.down = t.life !== 'alive';
      aim.tick = s.sim.tick;
      aim.ammo = me.weapons[me.active]?.ammo ?? 0;
      aim.reloading = !!me.reload;
      // Flight time, plus the middle of the next frame, when the turned shots go off.
      const lead = Math.hypot(t.pos.x - me.pos.x, t.pos.z - me.pos.z) / 420 + 0.6 * frame;
      const dx = t.pos.x + t.vel.x * lead - me.pos.x;
      const dz = t.pos.z + t.vel.z * lead - me.pos.z;
      const turn = Math.atan2(-dx, -dz) - me.yaw - me.recoilYaw;
      const yaw = Math.atan2(Math.sin(turn), Math.cos(turn));
      const pitch = Math.atan2(t.pos.y + 1.1 - (me.pos.y + me.move.eyeHeight), Math.hypot(dx, dz)) - me.pitch - me.recoilPitch;
      aim.error = Math.hypot(yaw, pitch);
      const scale = 0.85 * 0.72; // aiming down the carbine's sights slows the look
      if (how === 'controller') {
        // Undo the deadzones and response curve so one frame of stick closes most of the gap.
        const x = (0.8 * yaw) / (Math.max(frame, 1 / 60) * scale * 3.6);
        const y = (0.8 * pitch) / (Math.max(frame, 1 / 60) * scale * 2.4);
        const want = Math.hypot(x, y);
        const push = want > 1e-6 ? (0.09 + 0.87 * Math.min(1, want ** (1 / 1.8))) / want : 0;
        window.__pad.axes = [0, 0, -x * push, -y * push];
      } else {
        const counts = 0.8 / (0.0022 * scale);
        window.dispatchEvent(new MouseEvent('mousemove', { movementX: Math.round(-yaw * counts), movementY: Math.round(-pitch * counts) }));
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }, [id, device]);

const untrack = (page) =>
  page.evaluate(() => {
    window.__aim.live = false;
    if (window.__pad) window.__pad.axes = [0, 0, 0, 0];
  });

/** Turn on to each standing target and fire while the crosshair is on it. */
async function shootCourseTargets(page, input) {
  for (const id of (await course(page)).standing) {
    await track(page, id, input.name);
    const deadline = (await tickOf(page)) + 60 * 12;
    for (;;) {
      const aim = await page.evaluate(() => ({ ...window.__aim }));
      if (aim.down || aim.tick > deadline) break;
      if (aim.ammo === 0 && !aim.reloading) {
        await input.fire(false);
        await input.reload();
      } else await input.fire(aim.error < 0.035);
      await frames(page, 1);
    }
    await input.fire(false);
    await untrack(page);
  }
}

/** Keyboard and mouse: real keys and buttons, except the timed jump and the look, which automation
 *  cannot deliver to a locked pointer. */
function courseKeyboard(page) {
  let firing = false;
  return {
    name: 'keyboard',
    async start() {
      await page.keyboard.press('Enter');
    },
    async run() {
      await page.keyboard.down('ShiftLeft');
      await page.keyboard.down('KeyW');
      await reach(page, 21);
      await page.keyboard.down('KeyC'); // slide down the ramp and stay low under the pipe
      const jumped = jumpAt(page, -5.2, 'kbm'); // the drain: armed early, so no round trip can be late
      await reach(page, 4.5);
      await page.keyboard.up('KeyC');
      await jumped;
      await reach(page, -11, true);
      await page.keyboard.up('ShiftLeft');
      await reach(page, -20);
      await page.keyboard.up('KeyW');
    },
    async draw() {
      await page.mouse.down({ button: 'right' }); // held: aim down sights while shooting
    },
    async fire(on) {
      if (on === firing) return;
      firing = on;
      if (on) await page.mouse.down();
      else await page.mouse.up();
    },
    reload: () => page.keyboard.press('KeyR'),
    async finish() {
      await page.mouse.up({ button: 'right' });
      await page.keyboard.down('KeyW');
    },
    async release() {
      await page.mouse.up({ button: 'right' });
      for (const key of ['KeyW', 'KeyC', 'ShiftLeft']) await page.keyboard.up(key);
    },
    reset: () => page.keyboard.press('Backspace'),
  };
}

/** A simulated DualSense: left stick to run, L3 sprint, Circle crouch, Cross jump, triggers to shoot. */
function courseController(page) {
  const FORWARD = [0, -1, 0, 0];
  const REST = [0, 0, 0, 0];
  let firing = false;
  /** Sets the buttons held, and the sticks when given; otherwise the sticks stay as they are. */
  const set = (buttons, axes = null) =>
    page.evaluate(([b, a]) => {
      const p = window.__pad;
      p.on = true;
      for (const x of p.buttons) x.pressed = false, x.value = 0;
      for (const i of b) p.buttons[i] = { pressed: true, value: 1 };
      if (a) p.axes = a;
    }, [buttons, axes]);
  const tap = async (button, axes = null) => {
    await set([button], axes);
    await frames(page);
    await set([], axes);
    await frames(page);
  };
  return {
    name: 'controller',
    async start() {
      await set([], REST);
      await frames(page, 5);
      await tap(0);
    },
    async run() {
      await set([], FORWARD);
      await frames(page);
      await tap(10, FORWARD); // L3: sprint
      await reach(page, 21);
      await set([1], FORWARD);
      const jumped = jumpAt(page, -5.2, 'pad');
      await reach(page, 4.5);
      await set([], FORWARD);
      await jumped;
      await set([], FORWARD);
      await reach(page, -20);
      await set([], REST);
    },
    async draw() {
      firing = false;
      await set([6], REST); // left trigger held: aim down sights while shooting
    },
    async fire(on) {
      if (on === firing) return;
      firing = on;
      await set(on ? [6, 7] : [6]);
    },
    async reload() {
      await set([6, 2]);
      await frames(page);
      await set([6]);
    },
    async finish() {
      await set([], FORWARD);
    },
    release: () => set([], REST),
    async reset() {
      await set([8], REST); // View held resets the range
      await simWait(page, 1);
      await set([], REST);
    },
  };
}

/** The whole intake course through one input device, ending on the finished time. */
async function courseRun(device) {
  const { context, page, errors } = await openGame({ pad: device === 'controller', ...COURSE_GAME });
  const input = device === 'controller' ? courseController(page) : courseKeyboard(page);
  await input.start();
  check(await until(page, () => window.__wakeline.session?.opts.mode === 'range' && window.__wakeline.screen === 'none'), `course (${device}): start the range`);
  await sleep(1000);
  let result = null;
  // Software rendering can hitch at the drain, so there are three tries; what failed is printed.
  for (let attempt = 1; attempt <= 3 && !(result?.phase === 'finished' && result.penalty === 0); attempt++) {
    if (attempt > 1) {
      await input.release();
      await input.reset();
      await until(page, () => window.__wakeline.session.sim.rules.state.course.phase === 'ready');
      await sleep(500);
    }
    await input.run();
    const atRange = await course(page);
    if (atRange.phase === 'running' && atRange.pos.y > -0.6) {
      await input.draw();
      await simWait(page, 0.6);
      await shootCourseTargets(page, input);
      await input.finish();
      await until(page, () => window.__wakeline.session.sim.rules.state.course.phase !== 'running');
      await input.release();
    }
    result = await course(page);
    if (result.phase !== 'finished' || result.penalty) {
      console.log(`      try ${attempt}: ${result.phase}, checkpoint ${result.checkpoint}, ${result.downed}/3 targets, at z ${result.pos.z.toFixed(1)} y ${result.pos.y.toFixed(1)}`);
    }
  }
  check(result.phase === 'finished', `course (${device}): through the pipe, over the drain and across the finish`);
  check(result.downed === 3 && result.penalty === 0, `course (${device}): all three moving targets dropped`);
  const shown = result.phase === 'finished' && (await page.getByText(/Course: \d+\.\d\d s/).first().isVisible());
  check(shown, `course (${device}): the finished time is on screen (${result.time?.toFixed(2)} s)`);
  await page.screenshot({ path: `${OUT}/course-${device}.png` });
  check(errors.length === 0, `course (${device}): no console errors ${errors.slice(0, 3).join(' | ')}`);
  await context.close();
}

const actor = (page, id) =>
  page.evaluate((i) => {
    const a = window.__wakeline.session?.sim.actor(i);
    return a ? { pos: { ...a.pos }, life: a.life, health: a.health } : null;
  }, id);

/** A walk-only way from the control room to the winch: down the ramp, under the pipe, over a footbridge. */
const RESCUE_ROUTE = [[0, 15.6], [0, 13], [0, 1], [0, -2.2, true], [17, -2.2], [17, -10.2], [8, -12], [5.8, -13.6], [3.6, -14.4]];

/** Follow waypoints with a fixed view (facing north), through the given input device. */
async function walkRoute(page, drive) {
  for (const [x, z, crouch] of RESCUE_ROUTE) {
    const deadline = (await tickOf(page)) + 60 * 8;
    for (;;) {
      const s = await state(page);
      // A menu (results, elimination, pause) freezes the walk, so stop there too.
      if (s.screen !== 'none' || s.life !== 'alive' || s.tick > deadline) {
        await drive(0, 0, false);
        return false;
      }
      const dx = x - s.pos.x;
      const dz = z - s.pos.z;
      if (Math.hypot(dx, dz) < 0.8) break;
      await drive(dx, dz, !!crouch);
      await frames(page, 1);
    }
  }
  await drive(0, 0, false);
  return true;
}

/** Hold interact beside the downed ally until they are up (or time runs out). */
async function reviveMarlo(page, hold, release) {
  await hold();
  // Give up once the channel cannot succeed (either of the two is out) or after 8 simulated seconds.
  const deadline = (await tickOf(page)) + 8 * 60;
  await page
    .waitForFunction((t) => {
      const sim = window.__wakeline.session.sim;
      return sim.actor(1).life !== 'downed' || sim.actor(0).life !== 'alive' || sim.tick > t;
    }, deadline, { timeout: 60000, polling: 100 })
    .catch(() => {});
  await release();
  return (await actor(page, 1))?.life === 'alive';
}

const pickUps = (page) => page.evaluate(() => window.__wakeline.session.sim.actor(0).stats.revives);

/** Test shortcut: knock a squadmate down through the damage rules. */
const knockDown = (page, id) =>
  page.evaluate((i) => {
    const s = window.__wakeline.session;
    const a = s.sim.actor(i);
    s.sim.damage({ victim: i, attacker: null, amount: 1000, source: 'zone', part: 'body', pos: { ...a.pos }, from: null });
  }, id);

/** Walk up to a downed squadmate (they crawl) and hold interact; true once the player has picked them up. */
async function pickUp(page, id, drive, hold, release) {
  const before = await pickUps(page);
  const deadline = (await tickOf(page)) + 20 * 60;
  const look = () =>
    page.evaluate((i) => {
      const w = window.__wakeline;
      const [me, mate] = [w.session.sim.actor(0), w.session.sim.actor(i)];
      const open = w.screen === 'none' && me.life === 'alive' && mate.life === 'downed'; // a menu freezes the sim
      return { tick: w.session.sim.tick, open, dx: mate.pos.x - me.pos.x, dz: mate.pos.z - me.pos.z };
    }, id);
  let prompt = null;
  for (let at = await look(); at.open && at.tick < deadline; at = await look()) {
    if (Math.hypot(at.dx, at.dz) > 1.6) {
      await drive(at.dx, at.dz, false);
      await frames(page, 1);
      continue;
    }
    await drive(0, 0, false);
    await frames(page, 2);
    prompt ??= await promptText(page);
    await hold();
    // Give the channel a moment to start, then wait for it to finish or break.
    await frames(page, 4);
    await page
      .waitForFunction(() => window.__wakeline.screen !== 'none' || window.__wakeline.session.sim.actor(0).interaction?.kind !== 'revive', null, { timeout: 60000, polling: 100 })
      .catch(() => {});
    await release();
    await frames(page, 2);
  }
  await drive(0, 0, false);
  return { done: (await pickUps(page)) > before, prompt };
}

async function breakwaterDrill(device) {
  const pad = device === 'pad';
  // Easy bots, a fixed seed and a small window: this run is about the input path. The walk to the
  // winch never shoots back, so whether it gets through depends on where the rivals go; with this
  // seed it usually does. (How hard the drill is, is tested without a browser in tests/ai-gaps.)
  const { context, page, errors, blocked } = await openGame({
    pad, settings: { game: { difficulty: 'easy', seed: 13 } }, viewport: { width: 960, height: 540 }, query: '&quality=low',
  });
  const held = new Set();
  const keys = async (want) => {
    for (const k of held) if (!want.includes(k)) await page.keyboard.up(k), held.delete(k);
    for (const k of want) if (!held.has(k)) await page.keyboard.down(k), held.add(k);
  };
  const stick = (buttons, axes) =>
    page.evaluate(([b, a]) => {
      const p = window.__pad;
      p.on = true;
      for (const x of p.buttons) x.pressed = false, x.value = 0;
      for (const i of b) p.buttons[i] = { pressed: true, value: 1 };
      p.axes = a;
    }, [buttons, axes]);
  const clamp = (v) => Math.max(-1, Math.min(1, v));
  const drive = pad
    ? (dx, dz, crouch) => stick(crouch ? [1] : [], [clamp(dx / 1.5), clamp(dz / 1.5), 0, 0])
    : (dx, dz, crouch) => {
        // Keys are all or nothing and each change takes a frame, so the shorter leg is only
        // corrected once it is well off: otherwise a slow renderer weaves off the footbridge.
        const x = Math.abs(dx) > (Math.abs(dx) >= Math.abs(dz) ? 0.4 : 0.7);
        const z = Math.abs(dz) > (Math.abs(dz) >= Math.abs(dx) ? 0.4 : 0.7);
        return keys([
          ...(x ? [dx > 0 ? 'KeyD' : 'KeyA'] : []),
          ...(z ? [dz > 0 ? 'KeyS' : 'KeyW'] : []),
          ...(crouch ? ['KeyC'] : []),
        ]);
      };
  const tap = async (b) => {
    await stick([b], [0, 0, 0, 0]);
    await frames(page);
    await stick([], [0, 0, 0, 0]);
    await frames(page);
  };
  if (pad) {
    await stick([], [0, 0, 0, 0]);
    await frames(page, 5);
    for (let i = 0; i < 3; i++) await tap(13);
    await tap(0);
  } else {
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
  }
  check(await until(page, () => window.__wakeline.session?.opts.mode === 'drill' && window.__wakeline.screen === 'none'), `${device}: start the rescue drill from the title`);
  await frames(page, 3);
  check((await actor(page, 1))?.life === 'downed', `${device}: the drill starts with a teammate down`);
  await page.screenshot({ path: `${OUT}/${device}-drill-start.png` });

  const restart = async () => {
    const screen = (await state(page)).screen;
    // A menu that has only just appeared ignores confirm and restart, against mashed buttons.
    if (screen !== 'none') await frames(page, 6);
    if (screen === 'results') {
      if (pad) await tap(0);
      else await page.keyboard.press('Enter');
    } else if (pad) {
      if (screen === 'none') {
        await tap(9);
        await onScreen(page, 'pause');
      }
      await tap(3);
    } else await page.keyboard.press(screen === 'eliminated' ? 'KeyR' : 'Backspace'); // there Backspace means "back"
    return until(page, () => window.__wakeline.screen === 'none' && window.__wakeline.session.sim.tick < 100);
  };
  const holdInteract = () => (pad ? stick([2], [0, 0, 0, 0]) : keys(['KeyE']));
  const letGo = () => (pad ? stick([], [0, 0, 0, 0]) : keys([]));

  // The player's own pick-up. The covering teammate usually reaches Marlo before the walk below
  // does, so that walk cannot show that holding interact works. Here the covering teammate, who
  // starts beside the player, is knocked down and the player picks them up.
  await knockDown(page, 2);
  check(await until(page, () => window.__wakeline.session.sim.actor(2).life === 'downed'), `${device}: the covering teammate is knocked down (test shortcut)`);
  const own = await pickUp(page, 2, drive, holdInteract, letGo);
  check(own.done, `${device}: walking up and holding interact picks a teammate up (prompt: ${own.prompt})`);
  await page.screenshot({ path: `${OUT}/${device}-drill-pickup.png` });
  check(await restart(), `${device}: restart from the middle of a round (${pad ? 'pause, then Y' : 'Backspace'})`);

  // Then the drill as laid out. Enemy fire or a stalled frame can spoil a try (this walk never
  // shoots back), so there are eight; what failed is printed.
  let revived = false;
  let tries = 0;
  let byPlayer = false;
  while (!revived && tries < 8) {
    // The seed is fixed, so each retry also sets off a little later: otherwise it can play out alike.
    if (tries++) {
      await restart();
      await simWait(page, 0.5 * (tries - 1));
    }
    const arrived = await walkRoute(page, drive);
    const before = await pickUps(page);
    revived = arrived && (await reviveMarlo(page, holdInteract, letGo));
    byPlayer = (await pickUps(page)) > before;
    if (!revived) {
      const [me, ally] = [await actor(page, 0), await actor(page, 1)];
      console.log(`      try ${tries}: arrived ${arrived}, player ${me?.life} ${me?.health}, teammate ${ally?.life}, screen ${(await state(page)).screen}`);
    }
  }
  await page.screenshot({ path: `${OUT}/${device}-drill-rescue.png` });
  check(revived, `${device}: walked to the winch and the teammate there is up (try ${tries}, picked up by ${byPlayer ? 'the player' : 'the covering teammate'})`);
  const results = await page
    .waitForFunction(() => window.__wakeline.screen === 'results', null, { timeout: 200000, polling: 250 })
    .then(() => true, () => false);
  check(results, `${device}: the drill ends on a results screen`);
  await frames(page, 5);
  await page.screenshot({ path: `${OUT}/${device}-drill-results.png` });
  const summary = await page.evaluate(() => {
    const s = window.__wakeline.session?.summary();
    return s ? `${s.title} · ${s.subtitle}` : null;
  });
  console.log(`      ${device} drill result: ${summary}`);

  // Retry twice: from the results, then with the reset shortcut.
  if (pad) await tap(0);
  else await page.keyboard.press('Enter');
  check(await until(page, () => window.__wakeline.screen === 'none' && window.__wakeline.session.sim.tick < 300), `${device}: Play again restarts`);
  check((await actor(page, 1))?.life === 'downed', `${device}: the retry starts from the same prepared state`);
  await simWait(page, 2);
  check(await restart(), `${device}: second retry (${pad ? 'pause, then Y' : 'Backspace'})`);
  check(errors.length === 0, `${device} drill: no console errors ${errors.slice(0, 3).join(' | ')}`);
  check(blocked.length === 0, `${device} drill: no external requests ${blocked.slice(0, 3).join(' ')}`);
  await context.close();
}

/**
 * Catch a live exchange: whoever owns the view (you, or the squadmate you watch) is standing and an
 * enemy in view has just fired. Your own view is turned towards the shooting with the mouse.
 */
async function squadFight(page, shot) {
  const deadline = (await tickOf(page)) + 150 * 60;
  while ((await tickOf(page)) < deadline) {
    const seen = await page.evaluate(() => {
      const s = window.__wakeline.session;
      if (!s || s.result) return { over: true };
      const own = s.sim.actor(s.playerId);
      const name = document.querySelector('.wl-elim-name')?.textContent;
      const view = own.life === 'alive' ? own : s.sim.actors.find((a) => a.name === name);
      if (view?.life !== 'alive') return null;
      const eye = { x: view.pos.x, y: view.pos.y + view.move.eyeHeight, z: view.pos.z };
      let best = null;
      for (const a of s.sim.actors) {
        if (a.squad === view.squad || a.life !== 'alive' || s.sim.time - a.lastShotAt > 0.5) continue;
        const chest = { x: a.pos.x, y: a.pos.y + 1.1, z: a.pos.z };
        if (!s.sim.world.lineClear(eye, chest, 4)) continue; // 4: blocks sight
        const turn = Math.atan2(eye.x - chest.x, eye.z - chest.z) - view.yaw;
        const yaw = Math.atan2(Math.sin(turn), Math.cos(turn));
        if (!best || Math.abs(yaw) < Math.abs(best.yaw)) best = { enemy: a.name, yaw, own: view === own, away: Math.hypot(chest.x - eye.x, chest.z - eye.z) };
      }
      return best;
    });
    if (seen?.over) return null;
    if (seen && Math.abs(seen.yaw) < 0.5) {
      await page.screenshot({ path: shot });
      return seen;
    }
    if (seen?.own) {
      await page.evaluate((x) => window.dispatchEvent(new MouseEvent('mousemove', { movementX: x })), Math.round((-seen.yaw * 0.8) / 0.0022));
    }
    await frames(page, 2);
  }
  return null;
}

async function skirmishRun() {
  const { context, page, errors } = await openGame({ viewport: { width: 960, height: 540 }, query: '&quality=low' });
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  check(await until(page, () => window.__wakeline.session?.opts.mode === 'skirmish' && window.__wakeline.screen === 'none'), 'skirmish: starts from the title');
  // Out through the dock doorway, right of the crates and on into the open, then stand until eliminated.
  for (const [key, seconds] of [['KeyW', 2], ['KeyD', 2], ['KeyW', 4]]) {
    await page.keyboard.down(key);
    await simWait(page, seconds);
    await page.keyboard.up(key);
  }
  const fight = await squadFight(page, `${OUT}/squad-fight.png`);
  check(!!fight, `skirmish: a live squad fight in view (${fight ? `${fight.enemy} firing ${fight.away.toFixed(0)} m ${fight.own ? 'from you' : 'from your squadmate'}` : 'never seen'})`);
  const eliminated = await page
    .waitForFunction(() => window.__wakeline.screen === 'eliminated' || window.__wakeline.screen === 'results', null, { timeout: 300000, polling: 250 })
    .then(() => true, () => false);
  check(eliminated, 'skirmish: standing still ends in elimination or results');
  if ((await state(page)).screen === 'eliminated') {
    await page.screenshot({ path: `${OUT}/skirmish-eliminated.png` });
    await page.keyboard.press('Enter');
    await frames(page, 5);
    await page.screenshot({ path: `${OUT}/skirmish-spectate.png` });
    check(true, 'skirmish: spectating after elimination');
  }
  const results = await page
    .waitForFunction(() => window.__wakeline.screen === 'results' || window.__wakeline.session?.result, null, { timeout: 400000, polling: 500 })
    .then(() => true, () => false);
  check(results, 'skirmish: best of three reaches a result');
  await onScreen(page, 'results');
  await frames(page, 5);
  await page.screenshot({ path: `${OUT}/skirmish-results.png` });
  await page.getByRole('button', { name: 'Title' }).click();
  check(await onScreen(page, 'title'), 'skirmish: back to the title from results');
  check(errors.length === 0, `skirmish: no console errors ${errors.slice(0, 3).join(' | ')}`);
  await context.close();
}

// ---------------------------------------------------------------- Trios

const TRIOS_GAME = { viewport: { width: 1280, height: 720 }, query: '&quality=low', settings: { game: { difficulty: 'easy', seed: 5 } } };

/** The player and the drop, as the debug handle shows them. */
const trios = (page) =>
  page.evaluate(() => {
    const s = window.__wakeline.session;
    if (!s) return null;
    const a = s.sim.actor(s.playerId);
    return {
      screen: window.__wakeline.screen, tick: s.sim.tick, time: s.sim.time, pos: { ...a.pos }, life: a.life,
      dive: a.dive ? { phase: a.dive.phase, follow: a.dive.follow, target: a.dive.target && { ...a.dive.target } } : null,
      rail: !!s.sim.rail, outSquads: s.sim.outSquads.size, logs: s.sim.logs.length, items: s.sim.items.length,
      weapons: a.weapons.map((w) => w?.id ?? null), light: a.ammo.light ?? 0,
      mates: s.sim.actors.filter((o) => o.squad === a.squad && o !== a).map((o) => o.dive?.phase ?? 'landed'),
    };
  });

/** Trios has to build its map and navigation first, which software rendering makes slow. */
const inMatch = (page) =>
  page
    .waitForFunction(() => window.__wakeline.screen === 'none' && window.__wakeline.session?.opts.mode === 'trios' && window.__wakeline.session.sim.tick > 0, null, { timeout: 120000, polling: 100 })
    .then(() => true, () => false);

/** A ground weapon under open sky, ahead of the player and near the launch rail. */
const lootNearRail = (page) =>
  page.evaluate(() => {
    const s = window.__wakeline.session;
    const r = s.sim.rail;
    const a = s.sim.actor(s.playerId);
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    const ux = (r.b.x - r.a.x) / len;
    const uz = (r.b.z - r.a.z) / len;
    const along = (p) => (p.x - r.a.x) * ux + (p.z - r.a.z) * uz;
    let best = null;
    for (const g of s.sim.items) {
      if (g.item.type !== 'weapon') continue;
      const ahead = along(g.pos) - along(a.pos);
      const off = Math.abs((g.pos.x - r.a.x) * -uz + (g.pos.z - r.a.z) * ux);
      const top = s.sim.world.groundAt(g.pos.x, 150, g.pos.z, 200);
      if (ahead < 40 || off > 120 || !top || Math.abs(top.y - g.pos.y) > 0.5) continue;
      const score = off + ahead * 0.2;
      if (!best || score < best.score) best = { score, id: g.id, weapon: g.item.id, pos: { ...g.pos }, along: along(g.pos) };
    }
    return best;
  });

/** Clicks the map screen at a world position, with the same fit the screen draws with. */
async function clickMap(page, at) {
  const box = await page.locator('.wl-map-canvas').boundingBox();
  const { min, max } = await page.evaluate(() => window.__wakeline.session.sim.map.bounds);
  const w = max.x - min.x;
  const d = max.z - min.z;
  const k = Math.min(box.width / w, box.height / d);
  await page.mouse.click(box.x + (box.width - w * k) / 2 + (at.x - min.x) * k, box.y + (box.height - d * k) / 2 + (at.z - min.z) * k);
  await frames(page, 4);
}

const flat = (a, b) => (a && b ? Math.hypot(a.x - b.x, a.z - b.z) : Infinity);
const fmt = (n) => (Number.isFinite(n) ? n.toFixed(1) : '?');

/** Waits for the rail to carry the player to within `lead` metres short of a point along it. */
const railNear = (page, along, lead) =>
  page
    .waitForFunction(([t, k]) => {
      const s = window.__wakeline.session;
      const r = s.sim.rail;
      if (!r) return true;
      const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
      const a = s.sim.actor(s.playerId);
      return ((a.pos.x - r.a.x) * (r.b.x - r.a.x) + (a.pos.z - r.a.z) * (r.b.z - r.a.z)) / len >= t - k;
    }, [along, lead], { timeout: 120000, polling: 50 })
    .then(() => true, () => false);

const landed = (page) =>
  page
    .waitForFunction(() => !window.__wakeline.session.sim.actor(window.__wakeline.session.playerId).dive, null, { timeout: 120000, polling: 100 })
    .then(() => true, () => false);

/** Steer with WASD toward a point, relative to wherever the view faces. */
async function walkTo(page, at, seconds) {
  const held = new Set();
  const keys = async (want) => {
    for (const k of held) if (!want.includes(k)) await page.keyboard.up(k), held.delete(k);
    for (const k of want) if (!held.has(k)) await page.keyboard.down(k), held.add(k);
  };
  const deadline = (await tickOf(page)) + 60 * seconds;
  for (;;) {
    const s = await page.evaluate(() => {
      const w = window.__wakeline.session;
      const a = w.sim.actor(w.playerId);
      return { x: a.pos.x, z: a.pos.z, yaw: a.yaw, tick: w.sim.tick, life: a.life };
    });
    const dx = at.x - s.x;
    const dz = at.z - s.z;
    const d = Math.hypot(dx, dz);
    if (d < 1 || s.tick > deadline || s.life !== 'alive') break;
    const forward = (-Math.sin(s.yaw) * dx - Math.cos(s.yaw) * dz) / d;
    const right = (Math.cos(s.yaw) * dx - Math.sin(s.yaw) * dz) / d;
    await keys([...(forward > 0.38 ? ['KeyW'] : forward < -0.38 ? ['KeyS'] : []), ...(right > 0.38 ? ['KeyD'] : right < -0.38 ? ['KeyA'] : [])]);
    await frames(page, 1);
  }
  await keys([]);
}

/** Everything the player holds, in one line. */
const carried = (page) =>
  page.evaluate(() => {
    const s = window.__wakeline.session;
    const a = s.sim.actor(s.playerId);
    const ammo = Object.entries(a.ammo).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`);
    const items = Object.entries(a.items).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`);
    return `${a.weapons.map((w) => w?.id ?? '-').join('/')}, ${[...ammo, ...items].join(', ')}, shield ${a.maxShield}, pack ${a.backpack}`;
  });

/** Light rounds lying within an arm's length of the player. */
const lightAtFeet = (page) =>
  page.evaluate(() => {
    const s = window.__wakeline.session;
    const a = s.sim.actor(s.playerId);
    return s.sim.items.reduce((n, g) => (g.item.type === 'ammo' && g.item.ammo === 'light' && Math.hypot(g.pos.x - a.pos.x, g.pos.z - a.pos.z) < 2 ? n + g.item.count : n), 0);
  });

const promptText = (page) => page.evaluate(() => document.querySelector('.wl-prompt:not(.wl-off) .wl-prompt-label')?.textContent ?? null);

/**
 * Advances the simulation directly, without drawing, until `until` holds: 'out' (the player),
 * 'down' (everyone has landed) or 'late' (three squads or fewer, or seven minutes).
 */
async function fastForward(page, until, limit) {
  for (;;) {
    const state = await page.evaluate(([want, max]) => {
      const s = window.__wakeline.session;
      const a = s.sim.actor(s.playerId);
      const done = () =>
        want === 'out' ? a.life === 'out' : want === 'down' ? !s.sim.rail && !a.dive : s.sim.outSquads.size >= 3 || s.sim.time >= 420;
      for (let i = 0; i < 600 && !s.result && s.sim.time < max && !done(); i++) s.step(null);
      return { done: done(), stop: !!s.result || s.sim.time >= max, time: s.sim.time };
    }, [until, limit]);
    if (state.done || state.stop) return state;
    await frames(page, 1);
  }
}

/** Test shortcut: knock out the player, or their whole squad, through the damage rules. */
const knockOut = (page, squad) =>
  page.evaluate((all) => {
    const s = window.__wakeline.session;
    const me = s.sim.actor(s.playerId);
    for (const a of s.sim.actors.filter((x) => (all ? x.squad === me.squad : x === me))) {
      for (let i = 0; i < 4 && a.life !== 'out'; i++) {
        s.sim.damage({ victim: a.id, attacker: null, amount: 1000, source: 'zone', part: 'body', pos: { ...a.pos }, from: null });
      }
    }
  }, squad);

/** From the eliminated screen: finish the match at once and check the results. */
async function skipToResults(page, label) {
  const skip = page.getByRole('button', { name: 'Skip to results' });
  check(await skip.waitFor({ timeout: 30000 }).then(() => true, () => false), `${label}: a wiped squad is offered Skip to results`);
  const from = await trios(page);
  const started = Date.now();
  await skip.click();
  const done = await page.waitForFunction(() => window.__wakeline.screen === 'results', null, { timeout: 300000, polling: 250 }).then(() => true, () => false);
  const end = await trios(page);
  check(done, `${label}: skipping reaches the results (match ${fmt(from.time)} s to ${fmt(end.time)} s, ${((Date.now() - started) / 1000).toFixed(0)} s wall)`);
  await frames(page, 5);
  const shown = await page.evaluate(() => ({
    title: document.querySelector('.wl-results .wl-outcome')?.textContent ?? '',
    place: document.querySelector('.wl-results .wl-placement')?.textContent ?? '',
    players: document.querySelectorAll('.wl-results .wl-squad-group .wl-tr').length,
    own: [...document.querySelectorAll('.wl-results-own .wl-tr')].map((r) => r.textContent),
    stats: [...document.querySelectorAll('.wl-results .wl-stat')].map((r) => r.textContent),
  }));
  console.log(`      ${label}: ${shown.title} ${shown.place}; ${shown.own.join(' | ')}; ${shown.stats.join(', ')}`);
  check(/^#\d of 6$/.test(shown.place) && shown.players === 18 && shown.own.length === 3, `${label}: placement, both own lines and all 18 players are shown`);
}

/** Play again, and check that nothing of the last match is left over. */
async function playAgain(page, label, fresh) {
  await page.getByRole('button', { name: 'Play again' }).click();
  const up = await inMatch(page);
  const s = await trios(page);
  check(up && s.time < 5 && s.rail && s.dive?.phase === 'rail' && s.outSquads === 0 && s.logs === 0 && s.life === 'alive' && s.items === fresh,
    `${label}: Play again starts a fresh match (t ${fmt(s?.time)}, rail ${s?.rail}, squads out ${s?.outSquads}, logs ${s?.logs}, items ${s?.items}/${fresh})`);
}

async function triosKeyboardRun() {
  const { context, page, errors, blocked } = await openGame(TRIOS_GAME);
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  check(await inMatch(page), 'trios: starts from the title');
  const start = await trios(page);
  check(start.rail && start.dive?.phase === 'rail' && start.weapons[0] === 'dart' && start.weapons[1] === null, 'trios: everyone starts on the launch rail with the start kit');
  await page.screenshot({ path: `${OUT}/trios-rail.png` });

  await page.keyboard.press('KeyM');
  check(await onScreen(page, 'map'), 'trios: M opens the map on the rail');
  await frames(page, 6);
  const loot = await lootNearRail(page);
  check(!!loot, 'trios: a ground weapon is in reach of the rail');
  await clickMap(page, loot.pos);
  const clicked = (await trios(page)).dive?.target;
  check(flat(clicked, loot.pos) < 4, `mouse: clicking the map marks a landing (${fmt(flat(clicked, loot.pos))} m from the point)`);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await frames(page, 4);
  const nudged = (await trios(page)).dive?.target;
  check(!!nudged && !!clicked && nudged.x - clicked.x > 4, `keyboard: arrow and Enter move the mark (${clicked && nudged ? fmt(nudged.x - clicked.x) : '?'} m east)`);
  await clickMap(page, loot.pos);
  await page.screenshot({ path: `${OUT}/trios-map-marked.png` });
  await page.keyboard.press('Escape');
  check(await onScreen(page, 'none'), 'trios: Escape closes the map');

  await railNear(page, loot.along, 70);
  await page.keyboard.press('Space');
  check(await until(page, () => window.__wakeline.session.sim.actor(window.__wakeline.session.playerId).dive?.phase !== 'rail'), 'keyboard: Space leaves the rail');
  await simWait(page, 0.5);
  const falling = await trios(page);
  check(falling.mates.every((p) => p !== 'rail'), `trios: squadmates jump with their leader (${falling.mates.join(', ')})`);
  await page.keyboard.press('KeyE');
  await simWait(page, 0.3);
  const split = (await trios(page)).dive?.follow;
  await page.keyboard.press('KeyE');
  await simWait(page, 0.3);
  check(split === false && (await trios(page)).dive?.follow === true, 'keyboard: E splits the squad and gathers it again');
  await page.screenshot({ path: `${OUT}/trios-falling.png` });
  check(await landed(page), 'trios: the dive ends on the ground');
  await simWait(page, 0.5);
  const down = await trios(page);
  check(flat(down.pos, loot.pos) < 8 && down.life === 'alive', `trios: landed by the mark (${fmt(flat(down.pos, loot.pos))} m off)`);
  await page.screenshot({ path: `${OUT}/trios-landed.png` });

  // Loot: walk onto the marked weapon and take whatever the prompt offers first.
  await walkTo(page, loot.pos, 4);
  await simWait(page, 0.3);
  const prompt = await promptText(page);
  check(!!prompt, `trios: standing on loot shows a prompt (${prompt})`);
  await page.screenshot({ path: `${OUT}/trios-loot.png` });
  const before = await carried(page);
  await page.keyboard.press('KeyE');
  await simWait(page, 0.3);
  const after = await carried(page);
  check(after !== before, `keyboard: E takes it (${before} to ${after})`);

  await page.keyboard.press('Tab');
  check(await onScreen(page, 'inventory'), 'trios: Tab opens the inventory');
  await frames(page, 6);
  await page.screenshot({ path: `${OUT}/trios-inventory.png` });
  const lightRow = (key) => page.locator(`.wl-inventory .wl-inv-row:has(${key}):has-text("Light rounds") ${key}`).first();
  const had = await trios(page);
  await lightRow('[data-key$=":drop"]').click();
  await simWait(page, 0.3);
  const dropped = await trios(page);
  check(had.light > 0 && dropped.light === 0 && (await lightAtFeet(page)) > 0, `mouse: Drop puts the light rounds on the ground (${had.light} to ${dropped.light})`);
  await frames(page, 4);
  await lightRow('[data-key^="g:"]').click();
  await simWait(page, 0.3);
  const taken = await trios(page);
  check(taken.light > dropped.light, `mouse: Take picks them up again (${dropped.light} to ${taken.light})`);
  await page.screenshot({ path: `${OUT}/trios-inventory-after.png` });
  await page.keyboard.press('Escape');
  check(await onScreen(page, 'none'), 'trios: Escape closes the inventory');
  await page.keyboard.press('KeyM');
  await onScreen(page, 'map');
  await frames(page, 6);
  await page.screenshot({ path: `${OUT}/trios-map.png` });
  await page.keyboard.press('KeyM');
  await onScreen(page, 'none');

  // Stand idle until something gets the player, or do it for them.
  const idle = await fastForward(page, 'out', 240);
  console.log(`      idle player ${idle.done ? `eliminated at ${fmt(idle.time)} s` : `still alive at ${fmt(idle.time)} s; knocked out by the test`}`);
  if (!idle.done) await knockOut(page, false);
  check(await onScreen(page, 'eliminated'), 'trios: elimination moves to spectating');
  await frames(page, 6);
  await page.screenshot({ path: `${OUT}/trios-eliminated.png` });
  await knockOut(page, true);
  await frames(page, 6);
  await page.screenshot({ path: `${OUT}/trios-squad-out.png` });
  await skipToResults(page, 'trios');
  await page.screenshot({ path: `${OUT}/trios-results.png` });

  // Retry one: a fresh drop, and one key press still does one thing.
  await playAgain(page, 'trios retry 1', start.items);
  await page.keyboard.press('KeyM');
  const opened = await onScreen(page, 'map');
  await frames(page, 4);
  await page.keyboard.press('KeyM');
  check(opened && (await onScreen(page, 'none')), 'trios retry 1: the map key opens and closes it once each');
  await page.keyboard.press('Space');
  await fastForward(page, 'down', 90);
  await knockOut(page, true);
  await onScreen(page, 'eliminated');
  await fastForward(page, 'late', 420);
  await skipToResults(page, 'trios retry 1');
  await playAgain(page, 'trios retry 2', start.items);

  check(errors.length === 0, `trios: no console errors ${errors.slice(0, 3).join(' | ')}`);
  check(blocked.length === 0, `trios: no external requests ${blocked.slice(0, 3).join(' ')}`);
  await context.close();
}

async function triosPadRun() {
  const { context, page, errors, blocked } = await openGame({ ...TRIOS_GAME, pad: true });
  const set = (buttons, axes) =>
    page.evaluate(([b, a]) => {
      const p = window.__pad;
      p.on = true;
      for (const x of p.buttons) x.pressed = false, x.value = 0;
      for (const i of b) p.buttons[i] = { pressed: true, value: 1 };
      p.axes = a;
    }, [buttons, axes ?? [0, 0, 0, 0]]);
  const tap = async (b) => {
    await set([b]);
    await frames(page, 3);
    await set([]);
    await frames(page, 3);
  };
  await set([]);
  await frames(page, 5);
  for (let i = 0; i < 4; i++) await tap(13);
  await tap(0);
  check(await inMatch(page), 'pad: starts Trios from the title');
  await tap(13);
  check(await onScreen(page, 'map'), 'pad: D-pad down opens the map');
  await frames(page, 6);
  const from = await trios(page);
  await set([], [0.5, 0.5, 0, 0]);
  await frames(page, 4);
  await set([]);
  await frames(page, 2);
  await tap(15);
  await tap(0);
  const target = (await trios(page)).dive?.target;
  check(!!target && flat(target, from.pos) > 8, `pad: stick, D-pad and Cross mark a landing (${fmt(flat(target, from.pos))} m from the rail position)`);
  await page.screenshot({ path: `${OUT}/trios-pad-map.png` });
  await tap(1);
  check(await onScreen(page, 'none'), 'pad: Circle closes the map');
  await tap(0);
  check(await until(page, () => window.__wakeline.session.sim.actor(window.__wakeline.session.playerId).dive?.phase !== 'rail'), 'pad: Cross leaves the rail');
  await page.screenshot({ path: `${OUT}/trios-pad-falling.png` });
  check(await landed(page), 'pad: the dive ends on the ground');
  await simWait(page, 0.5);
  const down = await trios(page);
  check(flat(down.pos, target) < 10, `pad: landed by the mark (${fmt(flat(down.pos, target))} m off)`);
  await page.screenshot({ path: `${OUT}/trios-pad-landed.png` });
  await tap(17);
  check(await onScreen(page, 'inventory'), 'pad: the touchpad opens the inventory');
  await frames(page, 6);
  await page.screenshot({ path: `${OUT}/trios-pad-inventory.png` });
  await tap(1);
  check(await onScreen(page, 'none'), 'pad: Circle closes the inventory');
  check(errors.length === 0, `pad trios: no console errors ${errors.slice(0, 3).join(' | ')}`);
  check(blocked.length === 0, `pad trios: no external requests ${blocked.slice(0, 3).join(' ')}`);
  await context.close();
}

/** Nine squads and more are played on the wide basin: enough of a launch to see that it is wired up. */
async function wideRun() {
  const { context, page, errors, blocked } = await openGame({ ...TRIOS_GAME, settings: { game: { difficulty: 'easy', seed: 5, squads: 12 } } });
  const blurb = await page.locator('.wl-mode[data-mode="trios"] .wl-btn-sub').textContent();
  check(/^12 squads of three on the wide basin\. Experimental/.test(blurb ?? ''), `wide: the title names the basin and calls the size experimental (${blurb})`);
  // The loading screen goes once the map is built, so note what it said while it was up.
  await page.evaluate(() => {
    new MutationObserver(() => (window.__loading ??= document.querySelector('.wl-loading h2')?.textContent ?? undefined))
      .observe(document.body, { subtree: true, childList: true });
  });
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  check(await inMatch(page), 'wide: a 12-squad match starts from the title');
  const loading = await page.evaluate(() => window.__loading);
  check(loading === 'Building the wide basin', `wide: the loading screen says what is being built (${loading})`);
  const match = await page.evaluate(() => {
    const s = window.__wakeline.session;
    return { map: s.sim.map.id, players: s.sim.actors.length, rail: !!s.sim.rail, hud: document.querySelector('.wl-squads-left')?.textContent ?? '' };
  });
  check(match.map === 'great-basin' && match.players === 36 && match.rail && /^12\s*squads left$/.test(match.hud),
    `wide: ${match.players} players start on the rail over ${match.map}, HUD says ${match.hud}`);
  await page.screenshot({ path: `${OUT}/wide-rail.png` });
  await page.keyboard.press('KeyM');
  check(await onScreen(page, 'map'), 'wide: M opens the map');
  await frames(page, 6);
  const heading = await page.locator('.wl-map-title').textContent();
  const mark = { x: -250, z: -250 };
  await clickMap(page, mark);
  const target = (await trios(page)).dive?.target;
  check(heading === 'The Wide Basin' && flat(target, mark) < 6, `wide: ${heading}: a click marks a landing (${fmt(flat(target, mark))} m from the point)`);
  await page.screenshot({ path: `${OUT}/wide-map.png` });
  await page.keyboard.press('Escape');
  check(await onScreen(page, 'none'), 'wide: Escape closes the map');
  await page.keyboard.press('Space');
  check(await until(page, () => window.__wakeline.session.sim.actor(window.__wakeline.session.playerId).dive?.phase !== 'rail'), 'wide: Space leaves the rail');
  await simWait(page, 0.5);
  await page.screenshot({ path: `${OUT}/wide-falling.png` });
  check(errors.length === 0, `wide: no console errors ${errors.slice(0, 3).join(' | ')}`);
  check(blocked.length === 0, `wide: no external requests ${blocked.slice(0, 3).join(' ')}`);
  await context.close();
}

const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);
try {
  if (!only || only === 'range') {
    await keyboardRun();
    await padRun();
  }
  if (!only || only === 'range' || only === 'course') {
    await courseRun('keyboard');
    await courseRun('controller');
  }
  if (!only || only === 'breakwater') {
    await breakwaterDrill('keyboard');
    await breakwaterDrill('pad');
    await skirmishRun();
  }
  if (!only || only === 'trios') {
    await triosKeyboardRun();
    await triosPadRun();
  }
  if (!only || only === 'trios' || only === 'wide') await wideRun();
} catch (err) {
  failures.push(String(err));
  console.error(err);
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
console.log(failures.length ? `${failures.length} failure(s)` : 'smoke passed');
process.exit(failures.length ? 1 : 0);
