/** The DOM-free parts of the frame loop. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFrameGate, runSteps } from '../src/app/frame';
import { DT, MAX_CATCHUP_STEPS } from '../src/config/game';

/** Frames drawn per second on a display refreshing at `hz`, its callbacks up to `jitter` ms off. */
function rate(cap: number, hz: number, jitter = 0): number {
  const due = createFrameGate();
  let drawn = 0;
  for (let i = 1; i <= hz * 10; i++) if (due((i * 1000) / hz + jitter * Math.sin(i * 2.4), cap)) drawn++;
  return drawn / 10;
}

test('the frame rate cap is met on displays whose refresh rate is not a multiple of it', () => {
  for (const [cap, hz] of [[60, 75], [60, 90], [60, 144], [60, 165], [120, 144], [30, 144]] as const) {
    assert.ok(Math.abs(rate(cap, hz) - cap) <= 1, `cap ${cap} at ${hz} Hz: ${rate(cap, hz)} fps`);
  }
});

test('a cap at or above the refresh rate draws every frame, jitter and all', () => {
  assert.equal(rate(60, 60, 0.8), 60);
  assert.equal(rate(120, 60), 60);
  assert.equal(rate(0, 144), 144);
});

test('the fixed steps of one frame are bounded, and only a remainder is carried over', () => {
  let steps = 0;
  const match = {
    step: () => {
      steps++;
      return [];
    },
  };
  const left = runSteps(match, 2.5 * DT, () => null, () => assert.fail('no round started'), []);
  assert.equal(steps, 2);
  assert.ok(Math.abs(left - 0.5 * DT) < 1e-12);
  assert.equal(runSteps(match, 1, () => null, () => {}, []), 0, 'a long stall is dropped, not caught up');
  assert.equal(steps, 2 + MAX_CATCHUP_STEPS);
});
