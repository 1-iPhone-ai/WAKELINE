/**
 * Cost of the same crowded fight at 6, 18, 36 and 60 contestants, so the sizes can be compared.
 *
 *   npm run profile                       simulation and bot cost, headless (node)
 *   npm run profile -- --match 90         also the first 90 s of an ordinary all-bot match
 *   npm run profile -- --render           also frame times and draw calls in headless Chromium
 *   npm run profile -- --sizes 6,18 --seconds 20 --seed 1 --quality medium --no-build
 *
 * The encounter: a Trios match of `size / 3` squads, everyone already on the ground, armed and in
 * one patch of open ground south of the wreck. Health and ammunition are refilled every step, so
 * the number of contestants holds for the whole window. Each size plays on the map the game would
 * give it (the wide basin from 27 contestants up; its middle is the basin's), and the tables say
 * which. Headless Chromium draws in software: its frame times compare the sizes and say nothing
 * about frame rate on a real GPU.
 */
import { cpus } from 'node:os';
import { buildNav } from '../src/ai/nav';
import { Session } from '../src/app/session';
import { DT } from '../src/config/game';
import { vec } from '../src/core/math';
import type { Vec3 } from '../src/core/math';
import { newMoveState, newWeapon } from '../src/sim/actor';
import type { Command } from '../src/sim/commands';
import { roomToStand } from '../src/sim/dive';
import type { Sim } from '../src/sim/sim';
import type { WeaponState } from '../src/sim/types';

const args = new Map<string, string>();
const flags = new Set<string>();
for (let i = 2; i < process.argv.length; i++) {
  const name = process.argv[i]!.replace(/^--/, '');
  const value = process.argv[i + 1];
  if (value === undefined || value.startsWith('--')) flags.add(name);
  else {
    args.set(name, value);
    i++;
  }
}

const sizes = (args.get('sizes') ?? '6,18,36,60').split(',').map(Number);
const seconds = Number(args.get('seconds') ?? 20);
const seed = Number(args.get('seed') ?? 1);
const matchSeconds = Number(args.get('match') ?? 0);
const quality = args.get('quality') ?? 'medium';
const CENTRE = vec(0, 0, 44);
const SPACING = 2.4;

/** Seconds the first navigation bake of each map took. */
const bakes = new Map<string, number>();

/** A match of this size on its own map, with the navigation baked before anything is timed. */
function session(size: number): Session {
  const s = new Session({
    mode: 'trios', seed, specialist: 'skiff', difficulty: 'normal', wakes: true, thirdParty: false,
    squads: Math.round(size / 3), human: false,
  });
  const start = performance.now();
  buildNav(s.sim.map);
  if (!bakes.has(s.sim.map.name)) bakes.set(s.sim.map.name, (performance.now() - start) / 1000);
  return s;
}

/** Free standing spots spiralling out from the middle, so squads sit beside their rivals. */
function spots(sim: Sim, count: number): Vec3[] {
  const found: Vec3[] = [];
  for (let ring = 0; found.length < count && ring < 40; ring++) {
    for (let x = -ring; x <= ring; x++) {
      for (let z = -ring; z <= ring; z++) {
        if (Math.max(Math.abs(x), Math.abs(z)) !== ring || found.length >= count) continue;
        const p = vec(CENTRE.x + x * SPACING, CENTRE.y, CENTRE.z + z * SPACING);
        if (roomToStand(sim, p)) found.push(p);
      }
    }
  }
  if (found.length < count) throw new Error(`only ${found.length} open spots for ${count}`);
  return found;
}

const loadout = (i: number): [WeaponState, WeaponState] => [newWeapon('latch'), newWeapon(i % 2 ? 'bristle' : 'sounder')];

function gather(sim: Sim): void {
  const places = spots(sim, sim.actors.length);
  sim.rail = null;
  for (const a of sim.actors) {
    const p = places[a.id]!;
    a.dive = null;
    a.pos = { ...p };
    a.prevPos = { ...p };
    a.vel = vec();
    a.move = newMoveState(p);
    a.yaw = a.prevYaw = Math.atan2(p.x - CENTRE.x, p.z - CENTRE.z);
    a.pitch = a.prevPitch = 0;
    a.weapons = loadout(a.id);
    a.maxShield = a.shield = 75;
  }
}

/** Nobody goes down and nobody runs dry, so the load stays the same. */
function refill(sim: Sim): void {
  for (const a of sim.actors) {
    a.health = 100_000;
    a.shield = a.maxShield;
    a.ammo.light = a.ammo.heavy = a.ammo.shells = 999;
  }
}

interface Timing {
  think: number[];
  step: number[];
  total: number[];
  shots: number;
}

function timed(s: Session, ticks: number, each?: () => void): Timing {
  const out: Timing = { think: [], step: [], total: [], shots: 0 };
  for (let i = 0; i < ticks && !s.result; i++) {
    each?.();
    const cmds = new Map<number, Command>();
    const t0 = performance.now();
    s.bots.think(s.sim, cmds);
    const t1 = performance.now();
    s.sim.step(cmds);
    const t2 = performance.now();
    out.think.push(t1 - t0);
    out.step.push(t2 - t1);
    out.total.push(t2 - t0);
    out.shots += s.sim.events.filter((e) => e.t === 'shot').length;
  }
  return out;
}

const at = (values: readonly number[], p: number): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? NaN;
};
const ms = (v: number): string => v.toFixed(v < 10 ? 2 : 1);
const spread = (v: readonly number[]): string => `${ms(at(v, 0.5))} / ${ms(at(v, 0.95))} / ${ms(at(v, 0.99))}`;

function row(size: number, s: Session, t: Timing): string {
  const budget = (at(t.total, 0.95) / (DT * 1000)) * 100;
  return `| ${size} | ${s.sim.map.name} | ${spread(t.think)} | ${spread(t.step)} | ${spread(t.total)} | ${budget.toFixed(0)}% | ${(t.shots / (t.total.length * DT)).toFixed(0)} |`;
}

const HEAD = [
  '| Contestants | Map | Bots ms (median / p95 / p99) | Simulation ms | Total ms per tick | p95 share of a 60 Hz tick | Shots per second |',
  '| --- | --- | --- | --- | --- | --- | --- |',
];

const cpu = cpus();
console.log(`${cpu[0]?.model.trim() ?? 'unknown CPU'} x ${cpu.length}, Node ${process.versions.node}, seed ${seed}`);

console.log(`\nCrowded encounter, ${seconds} s after 2 s of warm-up (headless node):\n`);
console.log(HEAD.join('\n'));
for (const size of sizes) {
  const s = session(size);
  gather(s.sim);
  timed(s, 120, () => refill(s.sim));
  console.log(row(size, s, timed(s, Math.round(seconds / DT), () => refill(s.sim))));
}
console.log(`\nNavigation bake: ${[...bakes].map(([name, took]) => `${name} ${took.toFixed(1)} s`).join(', ')}`);

if (matchSeconds > 0) {
  console.log(`\nFirst ${matchSeconds} s of an all-bot match, drop and looting included (headless node):\n`);
  console.log(HEAD.join('\n'));
  for (const size of sizes) {
    const s = session(size);
    console.log(row(size, s, timed(s, Math.round(matchSeconds / DT))));
  }
}

if (flags.has('render')) await render();

/** The same encounter in the built game, watched by the player standing in the middle of it. */
async function render(): Promise<void> {
  const { build, preview } = await import('vite');
  const { chromium } = await import('playwright');
  if (!flags.has('no-build')) await build({ logLevel: 'warn' });
  const port = 4180;
  const server = await preview({ preview: { port, strictPort: true }, logLevel: 'warn' });
  const browser = await chromium.launch();
  console.log(`\nSame encounter drawn at 1920x1080, ${quality} preset, Chromium ${browser.version()}, software WebGL (headless):\n`);
  console.log('| Contestants | Map | Frame ms (median / p95) | Draw calls (max) | Triangles (max) | Sim seconds per wall second |');
  console.log('| --- | --- | --- | --- | --- | --- |');
  try {
    for (const size of sizes) {
      const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
      // tsx names functions with a helper that the page does not have.
      await context.addInitScript('globalThis.__name = (fn) => fn;');
      await context.addInitScript(
        (value) => localStorage.setItem('wakeline:settings:v1', value),
        JSON.stringify({ game: { squads: Math.round(size / 3), seed } }),
      );
      const page = await context.newPage();
      page.on('pageerror', (e) => console.log(`page error at ${size}: ${e}`));
      await page.goto(`http://localhost:${port}/?debug&mode=trios&seed=${seed}&quality=${quality}`);
      await page.waitForFunction('window.__wakeline?.screen === "none" && window.__wakeline.session', null, { timeout: 120_000 });
      const probe = session(size);
      const places = spots(probe.sim, size);
      const measured = await page.evaluate(measure, { places, weapons: places.map((_, i) => loadout(i)), centre: CENTRE, warmup: 4000, window: 15_000 });
      console.log(
        `| ${size} | ${probe.sim.map.name} | ${ms(at(measured.frames, 0.5))} / ${ms(at(measured.frames, 0.95))} | ${measured.drawCalls} | ${measured.triangles} | ${measured.simRate.toFixed(2)} |`,
      );
      await context.close();
    }
  } finally {
    await browser.close();
    await server.close();
  }
}

interface Hooked {
  __wakeline: {
    screen: string;
    session: { sim: Sim };
    rendererStats(): { drawCalls: number; triangles: number };
  };
}

/** Runs in the page: gather everyone, keep them standing and time the frames. */
function measure(o: { places: Vec3[]; weapons: WeaponState[][]; centre: Vec3; warmup: number; window: number }) {
  const hooks = (window as unknown as Hooked).__wakeline;
  const sim = hooks.session.sim;
  sim.rail = null;
  for (const a of sim.actors) {
    const p = o.places[a.id]!;
    a.dive = null;
    a.pos = { ...p };
    a.prevPos = { ...p };
    a.vel = { x: 0, y: 0, z: 0 };
    a.move = { ...a.move, grounded: true, launchY: p.y, forced: null, boost: null, airTime: 0 };
    a.yaw = a.prevYaw = Math.atan2(p.x - o.centre.x, p.z - o.centre.z);
    a.pitch = a.prevPitch = 0;
    a.weapons = o.weapons[a.id] as [WeaponState, WeaponState];
    a.maxShield = a.shield = 75;
  }
  return new Promise<{ frames: number[]; drawCalls: number; triangles: number; simRate: number }>((resolve) => {
    const frames: number[] = [];
    let drawCalls = 0;
    let triangles = 0;
    let last = performance.now();
    const began = last;
    let measuring: { at: number; tick: number } | null = null;
    const loop = (now: number): void => {
      for (const a of sim.actors) {
        a.health = 100_000;
        a.shield = a.maxShield;
        a.ammo.light = a.ammo.heavy = a.ammo.shells = 999;
      }
      if (measuring) {
        frames.push(now - last);
        const s = hooks.rendererStats();
        drawCalls = Math.max(drawCalls, s.drawCalls);
        triangles = Math.max(triangles, s.triangles);
        if (now - measuring.at >= o.window) {
          resolve({ frames, drawCalls, triangles, simRate: (sim.tick - measuring.tick) / 60 / ((now - measuring.at) / 1000) });
          return;
        }
      } else if (now - began >= o.warmup) measuring = { at: now, tick: sim.tick };
      last = now;
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
}
