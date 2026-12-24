/**
 * Browser smoke test on the production build with every external request blocked: title, range
 * with keyboard and mouse, pause and settings, reset, then the same path with a simulated
 * DualSense. Writes screenshots to artifacts/smoke/ and exits non-zero on any failure.
 *
 *   npm run smoke            (builds first; pass --no-build to reuse dist/)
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

async function openGame({ pad = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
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
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}?debug&seed=5`, { waitUntil: 'load' });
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

try {
  await keyboardRun();
  await padRun();
} catch (err) {
  failures.push(String(err));
  console.error(err);
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
console.log(failures.length ? `${failures.length} failure(s)` : 'smoke passed');
process.exit(failures.length ? 1 : 0);
