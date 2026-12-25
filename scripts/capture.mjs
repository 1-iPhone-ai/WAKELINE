/**
 * Takes the pictures in docs/captures/: the built game in headless Chromium, with no outside
 * requests. The player is moved by held keys or by commands given in the page; through the
 * `?debug` hooks the view is turned to the subject and, for the wake picture, the player is placed
 * beside the lane. Software rendering: the pictures show what the game draws, not how fast.
 *
 *   node scripts/capture.mjs                      (builds first)
 *   node scripts/capture.mjs --no-build           (reuse the last build)
 *   node scripts/capture.mjs --only=range,rescue,fight,wake
 *   node scripts/capture.mjs --dist=/tmp/dist     (build into, and serve from, another folder)
 *
 * Each picture is taken on the first simulation step where its caption is true. From then on every
 * frame gets the same timestamp, so no game time passes while the picture is drawn at full size.
 * Look at the pictures after a run: a change to a map or to the bots can move what is in them.
 */
import { mkdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { build, preview } from 'vite';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const OUT = 'docs/captures';
const PORT = 4187;
const SIZE = { width: 1280, height: 720 };
/** Play happens in a small window, which software rendering can keep near real time. */
const SMALL = { width: 640, height: 360 };

const option = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const only = option('only')?.split(',');
const dist = option('dist') ?? 'dist';

mkdirSync(OUT, { recursive: true });
if (!process.argv.includes('--no-build')) await build({ logLevel: 'warn', build: { outDir: dist, emptyOutDir: true } });
const server = await preview({ build: { outDir: dist }, preview: { port: PORT, strictPort: true }, logLevel: 'warn' });
const base = `http://localhost:${PORT}/`;
const browser = await chromium.launch();

async function open(query, settings = {}) {
  const context = await browser.newContext({ viewport: SMALL });
  await context.route('**/*', (route) => {
    const url = route.request().url();
    return url.startsWith(base) || url.startsWith('data:') || url.startsWith('blob:') ? route.continue() : route.abort();
  });
  await context.addInitScript((value) => localStorage.setItem('wakeline:settings:v1', value), JSON.stringify(settings));
  await context.addInitScript(() => {
    const raf = window.requestAnimationFrame.bind(window);
    let last = 0;
    window.__freeze = false;
    window.requestAnimationFrame = (callback) => raf((t) => {
      if (!window.__freeze) last = t;
      callback(last);
    });
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(`${base}?debug${query}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__wakeline && window.__wakeline.screen, null, { timeout: 60000 });
  return { context, page, errors };
}

const frames = (page, n = 2) =>
  page.evaluate((k) => new Promise((done) => {
    const step = () => (k-- > 0 ? requestAnimationFrame(step) : done());
    step();
  }), n);

const playing = (page, mode) =>
  page.waitForFunction((m) => window.__wakeline.screen === 'none' && window.__wakeline.session?.opts.mode === m && window.__wakeline.session.sim.tick > 0,
    mode, { timeout: 120000, polling: 100 });

/** Simulated, not wall, seconds. */
async function simWait(page, seconds) {
  const target = (await page.evaluate(() => window.__wakeline.session.sim.tick)) + Math.round(seconds * 60);
  await page.waitForFunction((t) => window.__freeze || window.__wakeline.session.sim.tick >= t, target, { timeout: 180000, polling: 50 });
}

/**
 * Freeze on the first simulation step after which `window.__when(session)` holds. A picture that
 * needs a long walk sets `window.__drive`, which replaces the player's command each step.
 */
const freezeOn = (page, when) =>
  page.evaluate((source) => {
    window.__when = new Function(`return (${source})`)();
    const s = window.__wakeline.session;
    if (s.__wrapped) return;
    s.__wrapped = true;
    const step = s.step.bind(s);
    s.step = (command) => {
      if (window.__freeze) return [];
      const events = step(command && window.__drive ? window.__drive(s, command) : command);
      if (window.__when?.(s)) window.__freeze = true;
      return events;
    };
  }, when.toString());

const frozen = (page, seconds = 180) =>
  page.waitForFunction(() => window.__freeze, null, { timeout: seconds * 1000, polling: 100 }).then(() => true, () => false);

async function save(page, name) {
  await page.setViewportSize(SIZE);
  await frames(page, 4);
  const path = `${OUT}/${name}.jpg`;
  await page.screenshot({ path, type: 'jpeg', quality: 78 });
  console.log(`saved ${path} (${Math.round(statSync(path).size / 1024)} KB)`);
}

/** Take pointer lock, so the "Click to aim" hint is not in the picture. A locking click never fires. */
async function lock(page) {
  const view = await page.evaluate(() => {
    const s = window.__wakeline.session;
    const me = s.sim.actor(s.playerId);
    return { yaw: me.yaw, pitch: me.pitch };
  });
  await page.mouse.click(SMALL.width / 2, SMALL.height / 2);
  await simWait(page, 0.3);
  if (!(await page.evaluate(() => !!document.pointerLockElement))) console.log('note: no pointer lock');
  // Taking the lock can report a jump of the mouse, which turns the view: put it back.
  await page.evaluate((v) => {
    const s = window.__wakeline.session;
    const me = s.sim.actor(s.playerId);
    me.yaw = me.prevYaw = v.yaw;
    me.pitch = me.prevPitch = v.pitch;
  }, view);
}

// ---------------------------------------------------------------- the pictures

/** The intake course: sliding down the ramp at speed, the pipe ahead. */
async function range() {
  const { context, page, errors } = await open('&seed=5', { game: { seed: 5 } });
  await page.keyboard.press('Enter'); // Continue: the range
  await playing(page, 'range');
  await lock(page);
  await simWait(page, 0.5);
  await freezeOn(page, (s) => {
    const me = s.sim.actor(s.playerId);
    return me.move.sliding && me.pos.z <= 14;
  });
  await page.keyboard.down('ShiftLeft');
  await page.keyboard.down('KeyW');
  await page.waitForFunction(() => window.__wakeline.session.sim.actor(window.__wakeline.session.playerId).pos.z <= 21, null, { timeout: 60000, polling: 'raf' });
  await page.keyboard.down('KeyC');
  if (!(await frozen(page, 60))) throw new Error('range: never slid down the ramp');
  console.log(await page.evaluate(() => {
    const s = window.__wakeline.session;
    const me = s.sim.actor(s.playerId);
    return `range: sliding ${Math.hypot(me.vel.x, me.vel.z).toFixed(1)} m/s at z ${me.pos.z.toFixed(1)}, pipe at z 7.5`;
  }));
  await save(page, 'range-slide');
  if (errors.length) console.log(`range errors: ${errors.join(' | ')}`);
  await context.close();
}

/** A walk-only way from the control room to the winch (as scripts/smoke.mjs walks it). */
const ROUTE = [[0, 15.6], [0, 13], [0, 1], [0, -2.2, true], [17, -2.2], [17, -10.2], [8, -12], [5.8, -13.6], [3.6, -14.4]];

/**
 * The rescue drill, played: walk to the winch and hold interact beside the downed teammate. The
 * walk is commanded in the page, a step at a time, as held keys would. The covering teammate often
 * gets there first, and the picture is then of their revive with you beside it. The walk never
 * shoots back, so enemy fire can spoil it: seeds that worked are tried in turn.
 */
async function rescue() {
  let taken = null;
  for (const seed of [37, 4, 26]) {
    const { context, page, errors } = await open(`&mode=drill&seed=${seed}`, { game: { seed } });
    await playing(page, 'drill');
    // Freeze well into a revive, with the player close enough to see it and no sight cloud near.
    await freezeOn(page, (s) => {
      const me = s.sim.actor(s.playerId);
      const down = s.sim.actor(1);
      const eye = { x: me.pos.x, y: me.pos.y + me.move.eyeHeight, z: me.pos.z };
      const away = Math.hypot(down.pos.x - me.pos.x, down.pos.z - me.pos.z);
      return down.life === 'downed' && me.life === 'alive' && away > 1.5 && away < 4.5 &&
        s.sim.clouds.every((c) => [down.pos, me.pos].every((p) => Math.hypot(c.pos.x - p.x, c.pos.z - p.z) > c.radius + 2)) &&
        s.sim.world.lineClear(eye, { x: down.pos.x, y: down.pos.y + 0.4, z: down.pos.z }, 4) &&
        // Nobody nearby was just hit: with time held, a hit flash would stay on them.
        s.sim.actors.every((a) => a === me || Math.hypot(a.pos.x - me.pos.x, a.pos.z - me.pos.z) > 8 || s.sim.time - a.lastHurtAt > 0.4) &&
        s.sim.actors.some((a) => a.interaction?.kind === 'revive' && a.interaction.targetId === 1 && a.interaction.progress >= 1.6);
    });
    await page.evaluate((route) => {
      const CROUCH = 2; // Btn.Crouch and Btn.Interact of src/sim/commands.ts
      const INTERACT = 32;
      let leg = 0;
      let was = 0;
      window.__drive = (s, command) => {
        // From a fixed step, so that a seed plays out the same way every run.
        if (s.sim.tick < 90) return command;
        const me = s.sim.actor(s.playerId);
        const down = s.sim.actor(1);
        if (leg < route.length && Math.hypot(route[leg][0] - me.pos.x, route[leg][1] - me.pos.z) < 0.8) leg++;
        const [x, z, crouch] = route[leg] ?? [down.pos.x, down.pos.z];
        const away = Math.hypot(x - me.pos.x, z - me.pos.z) || 1;
        const arrived = leg >= route.length && away < 1.6;
        const dx = (x - me.pos.x) / away;
        const dz = (z - me.pos.z) / away;
        // From the world to the player's own forward and right.
        const moveY = arrived ? 0 : -dx * Math.sin(me.yaw) - dz * Math.cos(me.yaw);
        const moveX = arrived ? 0 : dx * Math.cos(me.yaw) - dz * Math.sin(me.yaw);
        const held = arrived ? INTERACT : crouch ? CROUCH : 0;
        const pressed = held & ~was;
        was = held;
        return { ...command, moveX, moveY, held, pressed, released: 0, actions: [] };
      };
    }, ROUTE);
    await lock(page);
    // Until the picture is there, or neither of them can make it so.
    await page.waitForFunction(() => {
      const s = window.__wakeline.session;
      return window.__freeze || s.sim.actor(s.playerId).life !== 'alive' || s.sim.actor(1).life !== 'downed';
    }, null, { timeout: 180000, polling: 100 });
    const end = await page.evaluate(() => {
      const s = window.__wakeline.session;
      return { frozen: window.__freeze, life: s.sim.actor(s.playerId).life, mate: s.sim.actor(1).life };
    });
    if (end.frozen) {
      taken = { context, page, errors };
      break;
    }
    console.log(`      rescue, seed ${seed}: no picture (player ${end.life}, teammate ${end.mate})`);
    await context.close();
  }
  if (!taken) throw new Error('rescue: no revive to show with any of the seeds');
  const { context, page, errors } = taken;
  // Look at the teammate on the floor.
  console.log(await page.evaluate(() => {
    const s = window.__wakeline.session;
    const me = s.sim.actor(s.playerId);
    const down = s.sim.actor(1);
    const by = s.sim.actors.find((a) => a.interaction?.kind === 'revive' && a.interaction.targetId === 1);
    const dx = down.pos.x - me.pos.x;
    const dz = down.pos.z - me.pos.z;
    me.yaw = me.prevYaw = Math.atan2(-dx, -dz);
    me.pitch = me.prevPitch = Math.atan2(down.pos.y + 0.35 - (me.pos.y + me.move.eyeHeight), Math.hypot(dx, dz));
    return `rescue: seed ${s.opts.seed}: ${down.name} downed ${Math.hypot(dx, dz).toFixed(1)} m away, ${by.name === 'You' ? 'you are' : `${by.name} is`} reviving (${Math.round((by.interaction.progress / by.interaction.duration) * 100)}%)`;
  }));
  await save(page, 'rescue');
  if (errors.length) console.log(`rescue errors: ${errors.join(' | ')}`);
  await context.close();
}

/**
 * A skirmish: the player runs with the teammate nearest the enemy (commanded in the page, a step at
 * a time) until an enemy close by is firing in plain view with someone else in the picture.
 */
async function fight() {
  let taken = null;
  for (const seed of [97, 74, 166]) {
    const { context, page, errors } = await open(`&mode=skirmish&seed=${seed}`, { game: { seed } });
    await playing(page, 'skirmish');
    await freezeOn(page, (s) => {
      const me = s.sim.actor(s.playerId);
      if (me.life !== 'alive') return false;
      const eye = { x: me.pos.x, y: me.pos.y + me.move.eyeHeight, z: me.pos.z };
      const away = (a) => Math.hypot(a.pos.x - me.pos.x, a.pos.z - me.pos.z);
      // In plain view: head, chest and knees.
      const clear = (a) => [1.55, 1.1, 0.5].every((h) =>
        s.sim.world.lineClear(eye, { x: a.pos.x, y: a.pos.y + (a.life === 'downed' ? Math.min(h, 0.5) : h), z: a.pos.z }, 4));
      const seen = s.sim.actors.filter((a) => a !== me && a.life !== 'out' && away(a) > 4 && away(a) < 17 && clear(a));
      const firing = seen.filter((a) => a.squad !== me.squad && a.life === 'alive' && s.sim.time - a.lastShotAt < 0.02 && away(a) < 14);
      if (!firing.length || seen.length < 2) return false;
      if (s.sim.clouds.some((c) => Math.hypot(c.pos.x - me.pos.x, c.pos.z - me.pos.z) < c.radius + 6)) return false;
      const yawTo = (a) => Math.atan2(me.pos.x - a.pos.x, me.pos.z - a.pos.z);
      const wrap = (v) => Math.atan2(Math.sin(v), Math.cos(v));
      const lead = firing[0];
      const group = seen.filter((a) => Math.abs(wrap(yawTo(a) - yawTo(lead))) < 0.9);
      if (group.length < 2) return false;
      const offsets = group.map((a) => wrap(yawTo(a) - yawTo(lead)));
      if (Math.max(...offsets) - Math.min(...offsets) < 0.15) return false;
      // Look at the shooter, a little to their right, so that the gun does not cover them.
      me.yaw = me.prevYaw = yawTo(lead) - 0.08;
      me.pitch = me.prevPitch = Math.atan2(lead.pos.y + 1 - eye.y, away(lead));
      window.__fight = group.map((a) => `${a.name} (${a.squad === me.squad ? 'ally' : 'enemy'}, ${away(a).toFixed(0)} m${a.life === 'downed' ? ', downed' : ''}${s.sim.time - a.lastShotAt < 0.2 ? ', firing' : ''})`);
      return true;
    });
    await page.evaluate(() => {
      window.__drive = (s, command) => {
        if (s.sim.tick < 90) return command;
        const me = s.sim.actor(s.playerId);
        const allies = s.sim.actors.filter((a) => a !== me && a.squad === me.squad && a.life === 'alive');
        const foes = s.sim.actors.filter((a) => a.squad !== me.squad && a.life === 'alive');
        if (!allies.length || !foes.length) return command;
        const toFoe = (a) => Math.min(...foes.map((f) => Math.hypot(f.pos.x - a.pos.x, f.pos.z - a.pos.z)));
        const lead = allies.sort((a, b) => toFoe(a) - toFoe(b))[0];
        const dx = lead.pos.x - me.pos.x;
        const dz = lead.pos.z - me.pos.z;
        const away = Math.hypot(dx, dz);
        if (away < 3) return command;
        const moveY = (-dx * Math.sin(me.yaw) - dz * Math.cos(me.yaw)) / away;
        const moveX = (dx * Math.cos(me.yaw) - dz * Math.sin(me.yaw)) / away;
        return { ...command, moveX, moveY, held: 0, pressed: 0, released: 0, actions: [] };
      };
    });
    await lock(page);
    await page.waitForFunction(() => {
      const s = window.__wakeline.session;
      return window.__freeze || s.sim.actor(s.playerId).life !== 'alive' || s.sim.time > 75;
    }, null, { timeout: 300000, polling: 100 });
    if (await page.evaluate(() => window.__freeze)) {
      taken = { context, page, errors, seed };
      break;
    }
    console.log(`      fight, seed ${seed}: no picture`);
    await context.close();
  }
  if (!taken) throw new Error('fight: no fight came into view with any of the seeds');
  const { context, page, errors, seed } = taken;
  console.log(`fight: seed ${seed}: in view ${(await page.evaluate(() => window.__fight)).join(', ')}`);
  await save(page, 'squad-fight');
  if (errors.length) console.log(`fight errors: ${errors.join(' | ')}`);
  await context.close();
}

/** The range's wake lane: the demonstrator has slide-jumped and left a ribbon to follow. */
async function wake() {
  const { context, page, errors } = await open('&seed=5', { game: { seed: 5 } });
  await page.keyboard.press('Enter');
  await playing(page, 'range');
  await lock(page);
  // Shortcut: put the player beside the lane instead of walking there.
  await page.evaluate(() => {
    const s = window.__wakeline.session;
    const me = s.sim.actor(s.playerId);
    me.pos = { x: -13.6, y: 0.01, z: -20.5 };
    me.prevPos = { ...me.pos };
    me.vel = { x: 0, y: 0, z: 0 };
    me.yaw = me.prevYaw = Math.atan2(-13.6 - -17, -20.5 - -10.5);
    me.pitch = me.prevPitch = -0.14;
  });
  await freezeOn(page, (s) => s.sim.wakes.some((w) => w.creator === 1 && s.sim.time - w.born >= 0.9));
  if (!(await frozen(page, 120))) throw new Error('wake: the demonstrator left no wake');
  console.log(await page.evaluate(() => {
    const w = window.__wakeline.session.sim.wakes.find((x) => x.creator === 1);
    return `wake: Rill's ribbon, ${w.points.length} points, ${w.length.toFixed(1)} m traced after launch`;
  }));
  await save(page, 'wake-lane');
  if (errors.length) console.log(`wake errors: ${errors.join(' | ')}`);
  await context.close();
}

try {
  for (const [name, take] of Object.entries({ range, rescue, fight, wake })) {
    if (!only || only.includes(name)) await take();
  }
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
