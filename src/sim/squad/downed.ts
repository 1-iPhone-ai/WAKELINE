/** Downed crawl state: visible bleed timer and a front-facing guard. */
import { DT } from '../../config/game';
import { clone } from '../../core/math';
import { Btn } from '../commands';
import type { Command } from '../commands';
import type { Sim } from '../sim';
import type { Actor } from '../types';

export function updateDowned(sim: Sim, list: readonly [Actor, Command][]): void {
  for (const [a, c] of list) {
    if (a.life !== 'downed' || !a.down) continue;
    a.down.guardUp = (c.held & Btn.Ads) !== 0 && a.down.guard > 0;
    a.down.bleed -= DT;
    if (a.down.bleed <= 0) {
      sim.damage({ victim: a.id, attacker: a.down.downedBy, amount: 10000, source: 'bleed', part: 'body', pos: clone(a.pos), from: null });
    }
  }
}
