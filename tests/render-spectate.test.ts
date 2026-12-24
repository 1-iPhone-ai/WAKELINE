/** Watching another squad must not repaint it, or your own, in the world. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PerspectiveCamera } from 'three';
import { DT } from '../src/config/game';
import { defaultSettings } from '../src/config/settings';
import { ALLY_STYLE, squadStyle } from '../src/config/teams';
import { vec } from '../src/core/math';
import { QUALITY } from '../src/render/context';
import type { FrameContext } from '../src/render/context';
import { lin } from '../src/render/geometry';
import type { ParticlePool } from '../src/render/particles';
import type { RibbonStyle, Ribbons } from '../src/render/ribbons';
import { Wakes } from '../src/render/wakes';

test('a watched squad keeps its own colour on its wake, and yours keeps yours', () => {
  const painted: string[] = [];
  const ribbons = { resample: () => 10, add: (s: RibbonStyle) => painted.push(s.color.getHexString()) } as unknown as Ribbons;
  const wake = (squad: number) => ({ squad, born: 0, until: 10, growing: false, creator: 0, points: [vec(0, 0, 0), vec(4, 0, 0)] });
  const settings = defaultSettings();
  // Your squad (0) is out and you are watching squad 1.
  const ctx: FrameContext = {
    sim: { wakes: [wake(1), wake(0)] } as unknown as FrameContext['sim'], viewer: null, hiddenId: -1, viewerSquad: 1, homeSquad: 0,
    spectating: true, camera: new PerspectiveCamera(), alpha: 1, dt: DT, time: 0, simTime: 1, settings, quality: QUALITY.low,
  };
  new Wakes(ribbons, {} as ParticlePool).update(ctx);
  const hex = (color: string) => lin(color).getHexString();
  const watched = hex(squadStyle(1, 0).color);
  const own = hex(ALLY_STYLE.color);
  assert.notEqual(watched, own);
  assert.deepEqual(painted, [watched, watched, own, own]);
});
