/** Analog stick shaping and drift rejection. */

export interface StickSample {
  /** Unit direction (stick coordinates: right and down are positive). */
  x: number;
  y: number;
  /** Deflection after both deadzones, rescaled to 0..1. */
  mag: number;
}

/** Radial deadzone: nothing inside `inner`, full deflection from `outer`, direction preserved. */
export function shapeStick(x: number, y: number, inner: number, outer: number, out: StickSample): StickSample {
  const m = Math.hypot(x, y);
  if (!(m > inner) || m < 1e-6) {
    out.x = 0;
    out.y = 0;
    out.mag = 0;
    return out;
  }
  out.x = x / m;
  out.y = y / m;
  out.mag = Math.min(1, (m - inner) / Math.max(outer - inner, 0.01));
  return out;
}

/** Smallest deflection that counts as the player touching a stick. */
const TOUCH = 0.3;
/** A stick inside this radius is at rest. */
const REST = 0.2;
/** Change needed for an already deflected stick to count as fresh input. */
const CHANGE = 0.12;

/**
 * Tells deliberate movement apart from drift. A stick is "engaged" once it is pushed clearly out
 * of its rest area, and only after having been seen at rest, so a stick stuck off-centre never
 * takes over from the mouse.
 */
export class StickWatch {
  engaged = false;
  private rested = false;
  private lastX = 0;
  private lastY = 0;

  /** True when this sample is fresh, deliberate input. */
  sample(x: number, y: number, inner: number): boolean {
    const m = Math.hypot(x, y);
    const rest = Math.max(inner, REST);
    if (m <= rest) {
      this.rested = true;
      this.engaged = false;
      return false;
    }
    if (!this.rested) return false;
    if (!this.engaged) {
      if (m < Math.max(TOUCH, rest + 0.1)) return false;
      this.engaged = true;
    } else if (Math.abs(x - this.lastX) + Math.abs(y - this.lastY) < CHANGE) return false;
    this.lastX = x;
    this.lastY = y;
    return true;
  }
}
