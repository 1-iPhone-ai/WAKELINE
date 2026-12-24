/** The parts of the frame loop that need no browser, so tests can run them. */
import { DT, MAX_CATCHUP_STEPS } from '../config/game';
import type { Command } from '../sim/commands';
import type { GameEvent } from '../sim/events';

/** A callback this early (ms) still counts for the frame that is due: timestamps jitter. */
const EARLY = 2;

/**
 * Frame rate cap for a requestAnimationFrame loop: call it with each callback's timestamp, and
 * render when it says true. The deadline advances by the chosen interval, not from the last frame
 * rendered, so the average matches the cap on displays whose refresh rate is not a multiple of it.
 */
export function createFrameGate(): (now: number, cap: number) => boolean {
  let due = 0;
  return (now, cap) => {
    if (!cap) return true;
    if (now < due - EARLY) return false;
    due = Math.max(due + 1000 / cap, now);
    return true;
  };
}

/**
 * Run the fixed steps one frame owes, up to the catch-up bound, collecting their events. Returns
 * the time carried over to the next frame.
 *
 * A round can start part way through a frame, and the frame's remaining steps already belong to
 * it: `onRoundStart` runs before the next command is taken.
 */
export function runSteps(
  match: { step(human: Command | null): GameEvent[] },
  owed: number,
  command: () => Command | null,
  onRoundStart: () => void,
  events: GameEvent[],
): number {
  let left = owed;
  for (let steps = 0; left >= DT && steps < MAX_CATCHUP_STEPS; steps++) {
    const out = match.step(command());
    events.push(...out);
    if (out.some((e) => e.t === 'round' && e.phase === 'start')) onRoundStart();
    left -= DT;
  }
  return left >= DT ? 0 : left;
}
