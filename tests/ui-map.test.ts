/** The full map, drawn headlessly: flight log names keep off the station icons. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { vec } from '../src/core/math';
import type { MapImage } from '../src/ui/mapdraw';
import { drawFullMap } from '../src/ui/screens/map';
import { makeSim } from './helpers';

interface Text {
  text: string;
  x: number;
  y: number;
}

/** A 2D context that records where names are written; every other call does nothing. */
function recorder(texts: Text[]): CanvasRenderingContext2D {
  const state: Record<string | symbol, unknown> = {
    measureText: (s: string) => ({ width: s.length * 6 }),
    fillText: (text: string, x: number, y: number) => texts.push({ text, x, y }),
  };
  return new Proxy(state, {
    get: (t, k) => (k in t ? t[k] : () => {}),
    set: (t, k, v) => ((t[k] = v), true),
  }) as unknown as CanvasRenderingContext2D;
}

/** Five pixels a metre on a 500 px canvas, with a station at the middle. */
const image = { canvas: {}, scale: 1, minX: -50, minZ: -50, width: 100, depth: 100 } as unknown as MapImage;
const STATION = { x: 250, y: 250 };
const PX = 5;

function draw(logAt: ReturnType<typeof vec>, carried: boolean): Text {
  const sim = makeSim([
    { squad: 0, human: true, pos: vec(-30, 0.01, 30) },
    { squad: 0, pos: carried ? logAt : vec(30, 0.01, 30) },
    { squad: 0, pos: vec(30, 0.01, -30) },
  ]);
  sim.map.stations.push({ id: 0, pos: vec(0, 0, 0) } as (typeof sim.map.stations)[number]);
  sim.logs.push({ id: 1, actor: 2, squad: 0, pos: logAt, expiresAt: 60, holder: carried ? 1 : null });
  sim.actors[2]!.life = 'out';
  const texts: Text[] = [];
  drawFullMap(recorder(texts), image, sim, sim.actors[0]!, 500, 500, 1);
  const name = texts.find((t) => t.text.startsWith(`${sim.actors[2]!.name} ·`));
  assert.ok(name, 'the log is named');
  return name;
}

/** Whether a name (11 px tall, 6 px a letter) runs into the station icon (18 by 19 px). */
function covers(t: Text): boolean {
  const half = (t.text.length * 6) / 2;
  return t.x - half < STATION.x + 9 && t.x + half > STATION.x - 9 && t.y - 5.5 < STATION.y + 9 && t.y + 5.5 > STATION.y - 10;
}

test('a log beside a station is named clear of its icon, wherever the log lies', () => {
  // Every offset that used to put the name on the icon: a little above it, or to either side.
  for (const [dx, dy] of [[0, -15], [0, -20], [12, -12], [-14, -16], [0, 0], [30, -15]] as const) {
    const name = draw(vec(dx / PX, 0, dy / PX), false);
    assert.ok(!covers(name), `log ${dx},${dy} px from the station is named at ${name.x},${name.y}`);
  }
});

test('a carried log is named clear of the station it is carried past', () => {
  for (const dy of [26, 20, 30] as const) {
    const name = draw(vec(0, 0.01, dy / PX), true);
    assert.ok(!covers(name), `carrier ${dy} px below the station is named at ${name.x},${name.y}`);
  }
});

test('with nothing in the way a log is named just below its diamond, as before', () => {
  const name = draw(vec(20, 0, 10), false);
  assert.equal(name.x, STATION.x + 100);
  assert.equal(name.y, STATION.y + 50 + 15);
});

test('squadmates standing together are both named, one above the other', () => {
  const sim = makeSim([
    { squad: 0, human: true, pos: vec(-30, 0.01, 30) },
    { squad: 0, pos: vec(10, 0.01, 10) },
    { squad: 0, pos: vec(10.5, 0.01, 10) },
  ]);
  const texts: Text[] = [];
  drawFullMap(recorder(texts), image, sim, sim.actors[0]!, 500, 500, 1);
  const [a, b] = [1, 2].map((i) => texts.find((t) => t.text === sim.actors[i]!.name)!);
  assert.ok(a && b, 'both mates are named');
  assert.ok(Math.abs(a.y - b.y) >= 12, `the names are ${Math.abs(a.y - b.y)} px apart`);
  assert.ok(Math.max(a.y, b.y) - 300 < 40, 'and stay by their arrows');
});
