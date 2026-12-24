/** Squad wake ribbons from the simulation, with drifting motes along live ones. */
import { WAKE } from '../config/tuning';
import { squadStyle } from '../config/teams';
import type { FrameContext } from './context';
import { lin } from './geometry';
import { Shape } from './particles';
import type { ParticlePool } from './particles';
import { PATTERN } from './ribbons';
import type { RibbonStyle, Ribbons } from './ribbons';

const MAX_POINTS = 48;

export class Wakes {
  private readonly points = new Float32Array(MAX_POINTS * 3);
  private readonly style: RibbonStyle = {
    color: lin('#ffffff'), pattern: 0, alpha: 1, tailCut: 0, halfWidth: 0.8, lift: 0.06, air: false,
  };
  private moteClock = 0;

  constructor(private readonly ribbons: Ribbons, private readonly motes: ParticlePool) {}

  update(ctx: FrameContext): void {
    const { sim, simTime } = ctx;
    const extra = ctx.settings.access.extraEffects;
    this.moteClock += ctx.dt;
    const emit = this.moteClock > 0.05;
    if (emit) this.moteClock = 0;
    for (const w of sim.wakes) {
      if (simTime >= w.until || w.points.length < 2) continue;
      const age = Math.max(0, simTime - w.born);
      const life = age / Math.max(0.1, w.until - w.born);
      let count = 0;
      const first = Math.max(0, w.points.length - (MAX_POINTS - 1));
      for (let i = first; i < w.points.length; i++) {
        const p = w.points[i]!;
        this.points[count * 3] = p.x;
        this.points[count * 3 + 1] = p.y;
        this.points[count * 3 + 2] = p.z;
        count++;
      }
      // While it is still being drawn, run the head right up to its creator's feet.
      if (w.growing) {
        const c = sim.actor(w.creator);
        if (c) {
          const x = c.prevPos.x + (c.pos.x - c.prevPos.x) * ctx.alpha;
          const z = c.prevPos.z + (c.pos.z - c.prevPos.z) * ctx.alpha;
          const last = w.points[w.points.length - 1]!;
          if (Math.hypot(x - last.x, z - last.z) < 1.5 && count < MAX_POINTS) {
            this.points[count * 3] = x;
            this.points[count * 3 + 1] = c.prevPos.y + (c.pos.y - c.prevPos.y) * ctx.alpha;
            this.points[count * 3 + 2] = z;
            count++;
          }
        }
      }
      const length = this.ribbons.resample(this.points, count);
      if (length < 0.4) continue;
      const squad = squadStyle(w.squad, ctx.viewerSquad);
      const style = this.style;
      style.color = lin(squad.color);
      style.pattern = PATTERN[squad.pattern];
      // The tail burns away over the second half of the ribbon's life.
      const burn = Math.max(0, (life - 0.3) / 0.7);
      style.tailCut = -1.8 + burn * (length + 1.2);
      const fade = Math.min(1, (w.until - simTime) / 0.7) * Math.min(1, 0.35 + age * 6);
      style.alpha = fade;
      style.halfWidth = WAKE.entryRadius * 0.8;
      style.lift = 0.06;
      style.air = false;
      this.ribbons.add(style);
      style.halfWidth = 0.55;
      style.lift = 0.62;
      style.air = true;
      this.ribbons.add(style);

      if (emit && extra && ctx.quality.motes > 0 && ctx.dt > 0) {
        const i = first + Math.floor(Math.random() * Math.max(1, w.points.length - 1 - first));
        const a = w.points[i]!;
        const b = w.points[Math.min(w.points.length - 1, i + 1)]!;
        const t = Math.random();
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const l = Math.hypot(dx, dz) || 1;
        this.motes.spawn({
          x: a.x + dx * t + (Math.random() - 0.5) * 0.9, y: a.y + 0.15 + Math.random() * 0.8, z: a.z + dz * t + (Math.random() - 0.5) * 0.9,
          vx: (dx / l) * 3.2, vy: 0.2, vz: (dz / l) * 3.2, color: style.color, alpha: 0.8 * fade, life: 0.45,
          size: 0.075, size1: 0.01, drag: 1.5, shape: Shape.Glow,
        });
      }
    }
  }
}
