/**
 * Armoured arms. Each hand has a few rigid grip shapes built around a contact frame (the thing
 * being held sits at the origin); the forearm and upper arm follow the wrist with two-bone IK.
 */
import { Group, Matrix4, Quaternion, Vector3 } from 'three';
import type { SpecialistId } from '../../config/specialists';
import { SPECIALISTS } from '../../config/specialists';
import { Part } from './geo';
import type { LayerMaterials } from './geo';
import type { HandPoseId, V3 } from './guns';
import { COL } from './materials';

const UPPER = 0.31;
const FORE = 0.275;

/** Wrist position of each grip shape for the right hand, in its contact frame. */
export const WRIST: Record<HandPoseId, V3> = {
  grip: [0.036, -0.048, 0.066],
  wrap: [0.036, -0.048, 0.066],
  fore: [0.048, -0.056, 0.056],
  support: [0.05, -0.056, 0.058],
  open: [0, -0.002, 0.062],
  fist: [0, 0, 0.056],
  pinch: [0.042, -0.032, 0.07],
};

const POSES: HandPoseId[] = ['grip', 'wrap', 'fore', 'support', 'open', 'fist', 'pinch'];

type Joint = readonly [number, number, number];

/** A finger or thumb: rounded segments through its joints, thinning toward the tip. */
function digit(h: Part, joints: readonly Joint[], radius: number, tip: string = COL.gloveLight): void {
  for (let i = 1; i < joints.length; i++) {
    const last = i === joints.length - 1;
    h.capsule(joints[i - 1]!, joints[i]!, radius * (1 - (i - 1) * 0.07), last ? tip : COL.glove);
  }
}

/** Where the palm meets the wrist in each shape. */
const HEEL: Record<HandPoseId, Joint> = {
  grip: [0.026, -0.044, 0.036],
  wrap: [0.026, -0.044, 0.036],
  fore: [0.03, -0.047, 0.034],
  support: [0.038, -0.048, 0.03],
  open: [0, -0.001, 0.032],
  fist: [0, -0.001, 0.03],
  pinch: [0.032, -0.022, 0.044],
};

/** Right-hand geometry for one grip shape, modelled around the thing it holds. */
function handPart(pose: HandPoseId): Part {
  const h = new Part(true);
  const G = COL.glove;
  const L = COL.gloveLight;
  const C = COL.ceramic;
  const S = COL.saffron;
  const pad = (w: number, hh: number, d: number, x: number, y: number, z: number, color: string = G, radius = 0.011, rx = 0, ry = 0, rz = 0) =>
    h.rbox(w, hh, d, x, y, z, color, 'matte', radius, { rx, ry, rz });

  if (pose === 'grip' || pose === 'wrap') {
    // Grips are raked, so everything slides back as it goes down.
    const rake = -0.33;
    pad(0.023, 0.066, 0.046, 0.03, -0.022, 0.014, G, 0.011, rake);
    pad(0.009, 0.048, 0.034, 0.0425, -0.018, 0.012, C, 0.004, rake);
    pad(0.01, 0.007, 0.034, 0.042, 0.011, 0.002, S, 0.003, rake);
    const rows = pose === 'grip' ? [-0.012, -0.033, -0.054] : [0.009, -0.012, -0.033, -0.054];
    for (const y of rows) {
      const z = -y * 0.34;
      digit(h, [[0.025, y, z - 0.005], [0.015, y - 0.002, z - 0.028], [-0.011, y - 0.003, z - 0.027], [-0.022, y - 0.003, z - 0.007]], 0.0098);
      pad(0.007, 0.012, 0.016, 0.0245, y - 0.001, z - 0.019, C, 0.0025, 0, -0.45);
    }
    // Index finger reaching forward to the trigger.
    if (pose === 'grip') digit(h, [[0.025, 0.011, -0.002], [0.02, 0.006, -0.032], [0.008, 0.003, -0.045], [-0.004, 0.002, -0.043]], 0.0092);
    digit(h, [[0.022, 0.003, 0.033], [0.001, 0.016, 0.034], [-0.024, 0.017, 0.015], [-0.029, 0.013, -0.011]], 0.011);
    pad(0.028, 0.024, 0.03, 0.017, -0.001, 0.028, L, 0.012);
  } else if (pose === 'fore') {
    pad(0.054, 0.023, 0.076, 0.006, -0.046, 0.003, G, 0.011);
    pad(0.04, 0.008, 0.052, 0.008, -0.059, 0.005, C, 0.0035);
    for (let i = 0; i < 4; i++) {
      const z = -0.028 + i * 0.019;
      digit(h, [[-0.013, -0.046, z], [-0.035, -0.037, z], [-0.043, -0.016, z], [-0.04, 0.006, z]], 0.0093);
      pad(0.007, 0.015, 0.013, -0.05, -0.019, z, C, 0.0025, 0, 0, -0.35);
    }
    digit(h, [[0.028, -0.041, 0.03], [0.041, -0.022, 0.012], [0.04, -0.004, -0.012], [0.035, 0.004, -0.033]], 0.0108);
  } else if (pose === 'support') {
    // Wraps over the firing hand from the other side of a pistol.
    const rake = -0.33;
    pad(0.021, 0.068, 0.046, 0.042, -0.03, 0.01, G, 0.01, rake);
    pad(0.008, 0.05, 0.032, 0.0535, -0.026, 0.008, C, 0.0035, rake);
    for (let i = 0; i < 4; i++) {
      const y = -0.006 - i * 0.02;
      const z = -y * 0.34;
      digit(h, [[0.039, y, z - 0.008], [0.026, y - 0.002, z - 0.041], [0.001, y - 0.003, z - 0.05], [-0.022, y - 0.003, z - 0.039]], 0.0093);
    }
    digit(h, [[0.036, -0.002, 0.026], [0.03, 0.015, 0.004], [0.027, 0.018, -0.031]], 0.0105);
  } else if (pose === 'open') {
    pad(0.074, 0.025, 0.066, 0, 0, 0.008, G, 0.012);
    pad(0.054, 0.009, 0.044, 0, 0.0145, 0.012, C, 0.004);
    pad(0.066, 0.008, 0.012, 0, 0.012, -0.02, S, 0.0035);
    for (let i = 0; i < 4; i++) {
      const x = 0.027 - i * 0.018;
      const reach = i === 3 ? 0.012 : i === 0 ? 0.004 : 0;
      digit(h, [[x, 0, -0.022], [x * 1.08, -0.001, -0.052 + reach * 0.5], [x * 1.13, -0.006, -0.072 + reach], [x * 1.16, -0.013, -0.087 + reach]], 0.0089);
    }
    digit(h, [[-0.026, -0.003, 0.026], [-0.049, -0.006, 0.004], [-0.061, -0.01, -0.022]], 0.0108);
  } else if (pose === 'fist') {
    pad(0.072, 0.046, 0.052, 0, 0, 0.012, G, 0.016);
    pad(0.056, 0.01, 0.036, 0, 0.0245, 0.012, C, 0.0045);
    for (let i = 0; i < 4; i++) {
      const x = 0.027 - i * 0.018;
      digit(h, [[x, 0.012, -0.012], [x, 0.006, -0.035], [x, -0.015, -0.033], [x, -0.022, -0.012]], 0.0096);
      pad(0.014, 0.008, 0.013, x, 0.0175, -0.028, S, 0.003, -0.35);
    }
    digit(h, [[-0.035, -0.004, 0.022], [-0.034, -0.022, -0.004], [-0.011, -0.027, -0.024], [0.007, -0.025, -0.028]], 0.011);
  } else {
    // Pinch: thumb below, index along the side of a small object at the origin.
    pad(0.029, 0.046, 0.046, 0.033, -0.012, 0.031, G, 0.012);
    pad(0.008, 0.032, 0.034, 0.048, -0.008, 0.029, C, 0.0035);
    digit(h, [[0.034, 0.006, 0.014], [0.023, 0.012, -0.011], [0.007, 0.011, -0.022]], 0.0096);
    digit(h, [[0.025, -0.032, 0.022], [0.013, -0.024, 0.001], [0.001, -0.014, -0.006]], 0.011);
    for (let i = 0; i < 3; i++) {
      digit(h, [[0.035, -0.012 - i * 0.012, 0.016 + i * 0.012], [0.019, -0.024 - i * 0.012, 0.002 + i * 0.014], [0.007, -0.026 - i * 0.01, 0.016 + i * 0.012]], 0.0088, G);
    }
  }
  h.capsule(HEEL[pose], WRIST[pose], 0.021, G);
  return h;
}

/** Forearm from the elbow (origin) to the wrist at -Z. */
function forearm(side: number, mats: LayerMaterials): Group {
  const p = new Part(true);
  const len = FORE;
  p.cyl(0.026, 0.039, len, 0, 0, -len / 2, COL.navyDeep, 'matte', 'z', 12);
  // Ceramic bracer over the top and outside.
  p.arcShell(0.043, 0.165, 0, 0, -0.135, -1.85, 3.7, COL.ceramic, 'matte', 0.033, 14);
  p.rbox(0.038, 0.013, 0.12, 0, 0.0385, -0.135, COL.ceramic, 'matte', 0.005, { rx: -0.06 });
  p.rbox(0.008, 0.006, 0.1, side * 0.011, 0.046, -0.14, COL.saffron, 'matte', 0.002, { rx: -0.06 });
  p.box(0.011, 0.004, 0.022, -side * 0.009, 0.046, -0.115, COL.teal, 'glow', { rx: -0.06 });
  p.cyl(0.0315, 0.0325, 0.022, 0, 0, -len + 0.043, COL.saffron, 'matte', 'z', 14);
  p.cyl(0.0285, 0.0285, 0.026, 0, 0, -len + 0.012, COL.polymerLight, 'matte', 'z', 12);
  p.sphere(0.042, 0, 0, -0.004, COL.ceramicShade, 'matte', 10);
  return p.build(mats, 'forearm');
}

function upperArm(mats: LayerMaterials): Group {
  const p = new Part(true);
  p.cyl(0.04, 0.051, UPPER, 0, 0, -UPPER / 2, COL.navyDeep, 'matte', 'z', 10);
  p.arcShell(0.055, 0.17, 0, 0, -0.12, -1.7, 3.4, COL.ceramic, 'matte', 0.046, 10);
  p.cyl(0.048, 0.048, 0.018, 0, 0, -0.22, COL.saffron, 'matte', 'z', 12);
  return p.build(mats, 'upper');
}

/** The specialist's wrist kit, worn on the left forearm. */
function gadget(id: SpecialistId, mats: LayerMaterials): Group {
  const p = new Part(true);
  const accent = SPECIALISTS[id].accent;
  if (id === 'skiff') {
    // Swept sail fin.
    p.profile([[-0.088, 0.043], [-0.162, 0.046], [-0.082, 0.076]], 0.005, accent, 'matte', 0.001, -0.019);
    p.rbox(0.018, 0.011, 0.084, -0.02, 0.043, -0.118, COL.navy, 'matte', 0.003);
  } else if (id === 'spool') {
    // Cable drum.
    p.cyl(0.024, 0.024, 0.026, -0.038, 0.04, -0.13, COL.navyDeep, 'metal', 'x', 16);
    p.cyl(0.028, 0.028, 0.004, -0.053, 0.04, -0.13, accent, 'matte', 'x', 16);
    p.cyl(0.028, 0.028, 0.004, -0.023, 0.04, -0.13, accent, 'matte', 'x', 16);
    p.cyl(0.0035, 0.0035, 0.09, -0.038, 0.047, -0.19, COL.steelLight, 'metal', 'z', 6);
  } else {
    // Folding survey antenna.
    p.rbox(0.022, 0.016, 0.036, -0.026, 0.047, -0.1, COL.navy, 'matte', 0.003);
    p.cyl(0.0022, 0.0022, 0.11, -0.03, 0.062, -0.16, COL.steelLight, 'metal', 'z', 6);
    p.cyl(0.0022, 0.0022, 0.085, -0.02, 0.066, -0.148, COL.steelLight, 'metal', 'z', 6);
    p.box(0.008, 0.008, 0.008, -0.03, 0.062, -0.217, accent, 'glow');
    p.box(0.007, 0.007, 0.007, -0.02, 0.066, -0.192, accent, 'glow');
  }
  return p.build(mats, `gadget-${id}`);
}

const tmpDir = new Vector3();
const tmpPerp = new Vector3();
const tmpElbow = new Vector3();
const tmpShoulder = new Vector3();
const tmpWrist = new Vector3();
const tmpFwd = new Vector3();
const tmpRight = new Vector3();
const tmpUp = new Vector3();
const tmpHint = new Vector3();
const tmpBack = new Vector3();
const basis = new Matrix4();

/** Orient `node` so its -Z runs along `fwd`, with +Y as close as possible to `upHint`. */
function aim(node: Group, fwd: Vector3, upHint: Vector3): void {
  tmpRight.crossVectors(fwd, upHint);
  if (tmpRight.lengthSq() < 1e-6) tmpRight.set(1, 0, 0);
  tmpRight.normalize();
  tmpUp.crossVectors(tmpRight, fwd);
  basis.makeBasis(tmpRight, tmpUp, tmpBack.copy(fwd).negate());
  node.quaternion.setFromRotationMatrix(basis);
}

export class ArmRig {
  readonly root = new Group();
  readonly fore: Group;
  private readonly upper: Group;
  private readonly hand = new Group();
  private readonly shapes = {} as Record<HandPoseId, Group>;
  private readonly gadgets: Partial<Record<SpecialistId, Group>> = {};
  private specialist: SpecialistId | null = null;
  private current: HandPoseId = 'grip';

  /** side +1 is the right arm, -1 the left. */
  constructor(readonly side: 1 | -1, mats: LayerMaterials) {
    this.fore = forearm(side, mats);
    this.upper = upperArm(mats);
    for (const pose of POSES) {
      const part = handPart(pose);
      if (side < 0) part.mirrorX();
      const g = part.build(mats, pose);
      g.visible = pose === this.current;
      this.shapes[pose] = g;
      this.hand.add(g);
    }
    if (side < 0) {
      for (const id of Object.keys(SPECIALISTS) as SpecialistId[]) {
        const g = gadget(id, mats);
        g.visible = false;
        this.gadgets[id] = g;
        this.fore.add(g);
      }
    }
    this.root.add(this.upper, this.fore, this.hand);
  }

  setSpecialist(id: SpecialistId): void {
    if (this.specialist === id) return;
    this.specialist = id;
    for (const [k, g] of Object.entries(this.gadgets)) g.visible = k === id;
  }

  /** Where the wrist sits for a hand placed at `pos`/`quat` with the given shape. */
  wrist(out: Vector3, pos: Vector3, quat: Quaternion, pose: HandPoseId): Vector3 {
    const w = WRIST[pose];
    return out.set(w[0] * this.side, w[1], w[2]).applyQuaternion(quat).add(pos);
  }

  /**
   * Place the hand and solve elbow and upper arm from a shoulder that may slide to keep reach.
   * `raise` 0..1 swings the elbow up and out so the forearm lies across the view.
   */
  solve(shoulder: Vector3, pos: Vector3, quat: Quaternion, pose: HandPoseId, raise = 0): void {
    if (pose !== this.current) {
      this.shapes[this.current].visible = false;
      this.shapes[pose].visible = true;
      this.current = pose;
    }
    this.hand.position.copy(pos);
    this.hand.quaternion.copy(quat);

    this.wrist(tmpWrist, pos, quat, pose);
    tmpShoulder.copy(shoulder);
    tmpDir.subVectors(tmpWrist, tmpShoulder);
    let d = tmpDir.length();
    if (d < 1e-4) return;
    tmpDir.divideScalar(d);
    const max = UPPER + FORE - 0.004;
    const min = Math.abs(UPPER - FORE) + 0.03;
    if (d > max || d < min) {
      // The shoulder is off screen, so let it travel instead of stretching the arm.
      d = d > max ? max : min;
      tmpShoulder.copy(tmpWrist).addScaledVector(tmpDir, -d);
    }
    const along = (UPPER * UPPER - FORE * FORE + d * d) / (2 * d);
    const out = Math.sqrt(Math.max(0, UPPER * UPPER - along * along));
    // Elbows point down, outward and a little back.
    tmpPerp.set(this.side * (0.95 + 0.05 * raise), -0.85 + 0.6 * raise, 0.3 - 0.1 * raise).normalize();
    tmpPerp.addScaledVector(tmpDir, -tmpPerp.dot(tmpDir)).normalize();
    tmpElbow.copy(tmpShoulder).addScaledVector(tmpDir, along).addScaledVector(tmpPerp, out);

    // Bracer faces up and follows some of the wrist roll.
    tmpHint.set(0, 1, 0).applyQuaternion(quat).multiplyScalar(0.6);
    tmpHint.x += this.side * 0.45;
    tmpHint.y += 0.7;
    tmpFwd.subVectors(tmpWrist, tmpElbow).normalize();
    this.fore.position.copy(tmpElbow);
    aim(this.fore, tmpFwd, tmpHint);
    tmpFwd.subVectors(tmpElbow, tmpShoulder).normalize();
    this.upper.position.copy(tmpShoulder);
    aim(this.upper, tmpFwd, tmpHint.set(this.side * 0.5, 1, 0));
  }

  setVisible(v: boolean): void {
    this.root.visible = v;
  }
}
