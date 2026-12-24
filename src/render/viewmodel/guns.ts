/**
 * The six weapons, built from code. Weapon space: barrel along -Z, +Y up, +X right, grip at the
 * origin, meters. `aim` is the point of each sight picture that sits on the screen centre when
 * aiming; the sight line runs from the eye through it, parallel to the barrel.
 */
import { BoxGeometry, CircleGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry } from 'three';
import type { WeaponId } from '../../config/weapons';
import { Part } from './geo';
import type { LayerMaterials, ProfilePoint } from './geo';
import { COL, firstPersonMaterials, lensMaterial, thirdPersonMaterials } from './materials';

export type HandPoseId = 'grip' | 'wrap' | 'fore' | 'support' | 'open' | 'fist' | 'pinch';
export type V3 = readonly [number, number, number];

/** Where a hand holds something: contact point, XYZ rotation of the contact frame and grip shape. */
export interface HandAnchor {
  p: V3;
  r: V3;
  pose: HandPoseId;
}

export interface GunAnchors {
  aim: V3;
  /** Eye to aim point distance when aiming. */
  aimDistance: number;
  muzzle: V3;
  eject: V3;
  /** Trigger hand. */
  grip: HandAnchor;
  /** Support hand (on the pump of the scattergun). */
  support: HandAnchor;
  /** Support hand holding the magazine, cell drum or (scattergun) a shell at the loading port. */
  magHold: HandAnchor;
  /** Charging handle, bolt knob or release touched to finish an empty reload. */
  charge: HandAnchor;
}

export interface GunParts {
  /** Magazine or drum; offsets move it out of the well. */
  mag: Group | null;
  /** Second copy, used when the old magazine falls free while the new one is in hand. */
  magSpare: Group | null;
  /** Charging handle or bolt: +Z travel. */
  bolt: Group | null;
  pump: Group | null;
  slide: Group | null;
  /** Segmented rounds-left strip. */
  ammo: InstancedMesh | null;
  ammoMaterial: MeshBasicMaterial | null;
  /** Glows with sustained fire. */
  heat: MeshBasicMaterial | null;
  sight: Group;
}

export interface Gun {
  id: WeaponId;
  root: Group;
  parts: GunParts;
  anchors: GunAnchors;
}

export const AMMO_SEGMENTS = 6;

const Z: V3 = [0, 0, 0];
const at = (p: V3, pose: HandPoseId, r: V3 = Z): HandAnchor => ({ p, r, pose });

export const GUN_ANCHORS: Record<WeaponId, GunAnchors> = {
  latch: {
    aim: [0, 0.135, -0.046], aimDistance: 0.235, muzzle: [0, 0.057, -0.532], eject: [0.03, 0.07, -0.06],
    grip: at([0, 0, 0], 'grip'), support: at([0, 0.052, -0.272], 'fore'),
    magHold: at([0, -0.05, -0.107], 'wrap', [-0.18, 0, 0]), charge: at([-0.03, 0.048, -0.045], 'open', [0, 0, -1.35]),
  },
  bristle: {
    aim: [0, 0.14, -0.022], aimDistance: 0.215, muzzle: [0, 0.055, -0.312], eject: [0.03, 0.075, -0.03],
    grip: at([0, 0.002, 0], 'grip'), support: at([0, -0.008, -0.176], 'wrap', [0.26, 0, 0]),
    magHold: at([-0.098, 0.052, -0.074], 'wrap', [0, 0, -1.5]), charge: at([-0.029, 0.097, -0.056], 'pinch', [0.35, 0.1, 0.55]),
  },
  bellows: {
    aim: [0, 0.125, -0.58], aimDistance: 0.775, muzzle: [0, 0.068, -0.635], eject: [0.032, 0.056, -0.08],
    grip: at([0, -0.004, 0.006], 'grip'), support: at([0, 0.03, -0.325], 'fore'),
    magHold: at([0, -0.008, -0.085], 'pinch', [0.3, 0, -1.3]), charge: at([0, 0.03, -0.325], 'fore'),
  },
  sounder: {
    aim: [0, 0.14, 0], aimDistance: 0.11, muzzle: [0, 0.062, -0.737], eject: [0.028, 0.075, -0.04],
    grip: at([0, -0.008, 0.004], 'grip'), support: at([0, 0.05, -0.29], 'fore'),
    magHold: at([0, -0.045, -0.103], 'wrap'), charge: at([0.056, 0.066, 0.025], 'pinch', [0, 0, 0.4]),
  },
  kiln: {
    aim: [0, 0.155, -0.055], aimDistance: 0.265, muzzle: [0, 0.055, -0.582], eject: [0.04, 0.075, -0.05],
    grip: at([0, -0.004, 0.004], 'grip'), support: at([0, 0.036, -0.325], 'fore'),
    magHold: at([-0.022, -0.085, -0.085], 'wrap', [0, 0, -0.75]), charge: at([-0.046, 0.05, -0.13], 'pinch', [0, 0, -0.5]),
  },
  dart: {
    aim: [0, 0.0795, -0.137], aimDistance: 0.47, muzzle: [0, 0.052, -0.175], eject: [0.018, 0.066, -0.02],
    grip: at([0, 0, 0], 'grip'), support: at([0, 0, 0], 'support'),
    magHold: at([0, -0.082, 0.032], 'wrap', [-0.26, 0, 0]), charge: at([-0.02, 0.058, -0.01], 'pinch', [0, 0, -1.2]),
  },
};

/** Per-build scratch: static body, sights and the parts that move in first person. */
class Kit {
  readonly body: Part;
  readonly sight: Part;
  readonly mag: Part;
  readonly bolt: Part;
  readonly pump: Part;
  readonly slide: Part;
  readonly heat: Part;
  readonly lenses: Mesh[] = [];
  ammoStrip: { x: number; y: number; z: number; step: number } | null = null;

  constructor(readonly first: boolean) {
    this.body = new Part(first);
    const moving = () => (first ? new Part(true) : this.body);
    this.sight = moving();
    this.mag = moving();
    this.bolt = moving();
    this.pump = moving();
    this.slide = moving();
    this.heat = moving();
  }

  /** Transparent pane in the sight (first person only). */
  lens(w: number, h: number, x: number, y: number, z: number, round = false): void {
    if (!this.first) return;
    const geo = round ? new CircleGeometry(w / 2, 20) : new PlaneGeometry(w, h);
    const m = new Mesh(geo, lensMaterial());
    m.position.set(x, y, z);
    m.renderOrder = 2;
    this.lenses.push(m);
  }

  trigger(z: number, y: number, len = 0.05): void {
    const b = this.body;
    b.box(0.007, 0.004, len, 0, y - 0.012, z, COL.steel, 'metal');
    b.box(0.007, 0.03, 0.004, 0, y + 0.002, z - len / 2, COL.steel, 'metal');
    b.box(0.005, 0.022, 0.005, 0, y, z + 0.002, COL.steelLight, 'metal', { rx: -0.3 });
  }
}

const PTS = (...p: ProfilePoint[]): ProfilePoint[] => p;

/** Steady carbine: straight top line, ceramic handguard, curved magazine, skeletal stock, the latch lever. */
function latch(k: Kit): void {
  const b = k.body;
  b.profile(PTS([0.072, 0.03], [0.072, 0.088], [-0.155, 0.088], [-0.172, 0.076], [-0.172, 0.022], [-0.12, 0.012], [-0.035, 0.012], [0.022, 0.024]), 0.046, COL.navy, 'metal', 0.004);
  b.rbox(0.05, 0.03, 0.092, 0, 0.06, -0.085, COL.ceramic, 'matte', 0.006);
  b.box(0.052, 0.007, 0.092, 0, 0.04, -0.085, COL.saffron);
  b.box(0.022, 0.008, 0.212, 0, 0.0915, -0.06, COL.navyDeep, 'metal');
  if (k.first) for (let i = 0; i < 10; i++) b.box(0.025, 0.003, 0.007, 0, 0.0958, 0.028 - i * 0.02, COL.navyDeep, 'metal');
  // Grip and trigger group.
  b.profile(PTS([-0.022, 0.018], [0.022, 0.018], [0.05, -0.066], [0.038, -0.078], [0.006, -0.074]), 0.03, COL.polymer, 'matte', 0.006);
  b.rbox(0.032, 0.008, 0.036, 0, -0.075, 0.028, COL.saffron, 'matte', 0.003, { rx: 0.25 });
  k.trigger(-0.044, 0.002);
  // Magazine well and curved magazine.
  b.box(0.035, 0.022, 0.054, 0, 0.012, -0.099, COL.navyDeep, 'metal');
  k.mag.profile(PTS([-0.123, 0.016], [-0.074, 0.016], [-0.081, -0.045], [-0.096, -0.095], [-0.14, -0.084], [-0.127, -0.045]), 0.026, COL.navy, 'metal', 0.004);
  k.mag.rbox(0.031, 0.012, 0.052, 0, -0.093, -0.118, COL.saffron, 'matte', 0.003, { rx: 0.25 });
  if (k.first) for (let i = 0; i < 3; i++) k.mag.box(0.0275, 0.006, 0.014, 0, -0.012 - i * 0.022, -0.098 - i * 0.006, COL.brass, 'metal', { rx: 0.12 * i });
  // Handguard with side vents, stripe and hand rail.
  b.profile(PTS([-0.168, 0.03], [-0.168, 0.086], [-0.2, 0.091], [-0.362, 0.081], [-0.376, 0.068], [-0.376, 0.04], [-0.354, 0.028]), 0.05, COL.ceramic, 'matte', 0.01);
  for (let i = 0; i < 3; i++) b.box(0.0515, 0.01, 0.026, 0, 0.061, -0.214 - i * 0.047, COL.navyDeep);
  b.box(0.0525, 0.007, 0.17, 0, 0.04, -0.272, COL.saffron);
  b.box(0.03, 0.009, 0.13, 0, 0.026, -0.272, COL.polymer);
  b.cyl(0.0105, 0.0105, 0.12, 0, 0.057, -0.432, COL.steel, 'metal', 'z', 12);
  b.box(0.022, 0.024, 0.022, 0, 0.061, -0.392, COL.navyDeep, 'metal');
  b.cyl(0.0165, 0.0165, 0.046, 0, 0.057, -0.506, COL.navyDeep, 'metal', 'z', 10);
  b.cyl(0.0182, 0.0182, 0.007, 0, 0.057, -0.49, COL.saffron, 'matte', 'z', 10);
  b.box(0.035, 0.0045, 0.008, 0, 0.057, -0.515, COL.reticleInk);
  // Skeletal stock and saffron butt.
  b.box(0.028, 0.016, 0.16, 0, 0.074, 0.148, COL.navy, 'metal');
  b.box(0.018, 0.013, 0.17, 0, 0.022, 0.146, COL.navy, 'metal', { rx: 0.27 });
  b.profile(PTS([0.224, -0.042], [0.248, -0.036], [0.248, 0.088], [0.228, 0.094], [0.212, 0.074], [0.212, -0.02]), 0.036, COL.saffron, 'matte', 0.006);
  b.box(0.034, 0.12, 0.008, 0, 0.024, 0.253, COL.polymer);
  // Charging handle (right) and the signature latch lever (left).
  k.bolt.box(0.02, 0.012, 0.016, 0.031, 0.075, -0.028, COL.steelLight, 'metal');
  k.bolt.box(0.007, 0.02, 0.022, 0.044, 0.075, -0.028, COL.steel, 'metal');
  b.box(0.006, 0.015, 0.052, -0.0265, 0.047, -0.048, COL.saffron, 'matte', { rx: -0.35 });
  b.cyl(0.0075, 0.0075, 0.009, -0.0265, 0.052, -0.027, COL.steelLight, 'metal', 'x', 10);
  for (const z of [-0.05, -0.122]) b.cyl(0.0042, 0.0042, 0.0525, 0, 0.069, z, COL.steel, 'metal', 'x', 8);
  k.ammoStrip = { x: -0.0262, y: 0.0745, z: -0.058, step: -0.011 };

  // Open reflex sight: chamfered window, teal dot with side ticks.
  const s = k.sight;
  const sy = 0.135;
  const sz = -0.046;
  b.box(0.032, 0.012, 0.056, 0, 0.101, sz, COL.navyDeep, 'metal');
  s.rbox(0.022, 0.01, 0.018, 0, 0.11, -0.022, COL.polymer, 'matte', 0.003);
  for (const x of [-0.0245, 0.0245]) s.rbox(0.0065, 0.018, 0.012, x, 0.112, sz, COL.navyDeep, 'metal', 0.002);
  s.box(0.044, 0.005, 0.01, 0, sy + 0.0215, sz, COL.navyDeep, 'metal');
  s.box(0.044, 0.0045, 0.01, 0, sy - 0.021, sz, COL.navyDeep, 'metal');
  for (const x of [-1, 1]) {
    s.box(0.0048, 0.031, 0.01, x * 0.0275, sy, sz, COL.navyDeep, 'metal');
    s.box(0.0105, 0.0048, 0.01, x * 0.0246, sy + 0.0184, sz, COL.navyDeep, 'metal', { rz: -x * 0.82 });
    s.box(0.0105, 0.0048, 0.01, x * 0.0246, sy - 0.018, sz, COL.navyDeep, 'metal', { rz: x * 0.82 });
  }
  s.rbox(0.028, 0.004, 0.016, 0, sy + 0.0255, sz, COL.saffron, 'matte', 0.0015);
  if (k.first) {
    s.disc(0.00115, 0, sy, sz, COL.teal);
    s.halo(0.0009, 0.0017, 0, sy, sz - 0.0001, COL.tealDim);
    for (const x of [-1, 1]) s.box(0.0042, 0.00055, 0.0002, x * 0.0068, sy, sz, COL.teal, 'glow');
    s.box(0.00055, 0.0035, 0.0002, 0, sy - 0.0055, sz, COL.teal, 'glow');
  }
  k.lens(0.051, 0.037, 0, sy, sz - 0.004);
}

/** Close-range automatic: stubby, finned muzzle with bristles, side magazine, vertical foregrip, ring sight. */
function bristle(k: Kit): void {
  const b = k.body;
  b.rbox(0.054, 0.068, 0.19, 0, 0.055, -0.045, COL.navy, 'metal', 0.01);
  b.rbox(0.058, 0.025, 0.15, 0, 0.088, -0.05, COL.ceramic, 'matte', 0.009);
  b.box(0.06, 0.007, 0.15, 0, 0.0725, -0.05, COL.saffron);
  if (k.first) for (let i = 0; i < 5; i++) b.box(0.032, 0.0022, 0.006, 0, 0.1008, -0.045 - i * 0.017, COL.navyDeep);
  b.profile(PTS([-0.02, 0.024], [0.022, 0.024], [0.046, -0.064], [0.034, -0.076], [0.004, -0.072]), 0.03, COL.polymer, 'matte', 0.006);
  k.trigger(-0.042, 0.006);
  // Side magazine on the left.
  b.rbox(0.014, 0.042, 0.046, -0.032, 0.056, -0.074, COL.navyDeep, 'metal', 0.003);
  k.mag.rbox(0.092, 0.028, 0.034, -0.076, 0.056, -0.074, COL.navy, 'metal', 0.005);
  k.mag.rbox(0.012, 0.036, 0.042, -0.127, 0.056, -0.074, COL.saffron, 'matte', 0.003);
  for (let i = 0; i < 4; i++) k.mag.box(0.009, 0.004, 0.014, -0.05 - i * 0.016, 0.071, -0.074, COL.brass, 'metal');
  // Shroud, heat fins and the bristle prongs.
  b.cyl(0.023, 0.023, 0.11, 0, 0.055, -0.196, COL.navyDeep, 'metal', 'z', 10);
  for (let i = 0; i < 4; i++) b.cyl(0.031, 0.031, 0.006, 0, 0.055, -0.158 - i * 0.022, COL.steel, 'metal', 'z', 14);
  b.cyl(0.027, 0.027, 0.012, 0, 0.055, -0.246, COL.saffron, 'matte', 'z', 14);
  b.cyl(0.0125, 0.0125, 0.045, 0, 0.055, -0.274, COL.steel, 'metal', 'z', 10);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    const x = Math.cos(a) * 0.019;
    const y = 0.055 + Math.sin(a) * 0.019;
    b.box(0.0038, 0.0038, 0.04, x, y, -0.283, COL.steelLight, 'metal');
    b.box(0.0044, 0.0044, 0.007, x, y, -0.305, COL.saffron);
  }
  // Vertical foregrip.
  b.rbox(0.03, 0.012, 0.032, 0, 0.028, -0.176, COL.navyDeep, 'metal', 0.003);
  b.cyl(0.0145, 0.0125, 0.074, 0, -0.012, -0.176, COL.polymer, 'matte', 'y', 12);
  b.cyl(0.0165, 0.0165, 0.008, 0, -0.052, -0.176, COL.saffron, 'matte', 'y', 12);
  // Wire stock.
  const wire = k.first ? 0.0056 : 0.0038;
  b.cyl(wire, wire, 0.11, 0, 0.079, 0.102, COL.navyDeep, 'metal', 'z', 6);
  b.cyl(wire, wire, 0.11, 0, 0.031, 0.102, COL.navyDeep, 'metal', 'z', 6);
  b.rbox(0.022, 0.066, 0.01, 0, 0.055, 0.158, COL.saffron, 'matte', 0.003);
  k.bolt.rbox(0.016, 0.014, 0.018, -0.024, 0.098, -0.056, COL.steelLight, 'metal', 0.003);
  k.ammoStrip = { x: -0.0282, y: 0.042, z: 0.012, step: -0.0105 };

  // Ring sight: thin circular frame, amber ring and dot.
  const s = k.sight;
  const sy = 0.14;
  const sz = -0.022;
  s.box(0.011, 0.018, 0.012, 0, 0.109, sz, COL.navyDeep, 'metal');
  s.torus(0.0222, 0.0031, 0, sy, sz, COL.navyDeep, 'metal', 'z', 32);
  s.rbox(0.008, 0.007, 0.01, 0, sy + 0.0262, sz, COL.saffron, 'matte', 0.002);
  if (k.first) {
    s.halo(0.0077, 0.0086, 0, sy, sz, COL.amber);
    s.disc(0.0011, 0, sy, sz, COL.amber);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, -1]] as const) {
      s.box(dx ? 0.004 : 0.00065, dx ? 0.00065 : 0.004, 0.0002, dx * 0.0104, sy + dy * 0.0104, sz, COL.amber, 'glow');
    }
  }
  k.lens(0.041, 0.041, 0, sy, sz - 0.003, true);
}

/** Pump scattergun: big bore, tube magazine, ribbed accordion pump, solid stock, ghost ring and bead. */
function bellows(k: Kit): void {
  const b = k.body;
  b.rbox(0.052, 0.068, 0.17, 0, 0.048, -0.065, COL.navy, 'metal', 0.012);
  b.rbox(0.058, 0.03, 0.1, 0, 0.058, -0.056, COL.ceramic, 'matte', 0.007);
  b.box(0.004, 0.024, 0.05, 0.0285, 0.056, -0.085, COL.reticleInk);
  b.box(0.03, 0.004, 0.07, 0, 0.013, -0.084, COL.reticleInk);
  for (const z of [-0.022, -0.09]) b.cyl(0.0045, 0.0045, 0.061, 0, 0.058, z, COL.steel, 'metal', 'x', 8);
  b.cyl(0.0175, 0.0175, 0.47, 0, 0.068, -0.385, COL.steel, 'metal', 'z', 14);
  b.cyl(0.022, 0.022, 0.022, 0, 0.068, -0.61, COL.navyDeep, 'metal', 'z', 14);
  b.cyl(0.0155, 0.0155, 0.4, 0, 0.03, -0.35, COL.navy, 'metal', 'z', 12);
  b.cyl(0.019, 0.019, 0.026, 0, 0.03, -0.562, COL.saffron, 'matte', 'z', 12);
  b.rbox(0.03, 0.07, 0.014, 0, 0.049, -0.52, COL.navyDeep, 'metal', 0.004);
  b.arcShell(0.0215, 0.27, 0, 0.068, -0.305, -1.35, 2.7, COL.ceramic);
  if (k.first) for (let i = 0; i < 5; i++) b.box(0.012, 0.002, 0.018, 0, 0.0896, -0.205 - i * 0.047, COL.reticleInk);
  // The bellows pump: alternating ribs.
  const p = k.pump;
  for (let i = 0; i < 9; i++) {
    const r = i % 2 ? 0.0318 : 0.0245;
    p.cyl(r, r, 0.0132, 0, 0.03, -0.274 - i * 0.0128, i % 2 ? COL.saffronDeep : COL.polymer, 'matte', 'z', 16);
  }
  p.cyl(0.028, 0.028, 0.011, 0, 0.03, -0.262, COL.ceramic, 'matte', 'z', 16);
  p.cyl(0.028, 0.028, 0.011, 0, 0.03, -0.389, COL.ceramic, 'matte', 'z', 16);
  p.box(0.006, 0.007, 0.1, 0.025, 0.028, -0.21, COL.steel, 'metal');
  // Grip and solid stock.
  b.profile(PTS([-0.018, 0.025], [0.024, 0.025], [0.052, -0.066], [0.032, -0.075], [0.004, -0.062]), 0.032, COL.polymer, 'matte', 0.006);
  k.trigger(-0.046, 0.008, 0.052);
  // Darker under the eye in first person; the saffron stock is what reads at range.
  b.profile(PTS([0.016, 0.072], [0.12, 0.07], [0.305, 0.064], [0.31, -0.045], [0.276, -0.052], [0.162, 0.0], [0.05, 0.012], [0.018, 0.022]), 0.034, k.first ? COL.navy : COL.saffron, 'matte', 0.009);
  b.rbox(0.038, 0.118, 0.016, 0, 0.008, 0.316, COL.polymer, 'matte', 0.005);
  b.box(0.0355, 0.006, 0.12, 0, 0.038, 0.18, k.first ? COL.saffron : COL.navy);
  // Spare shells clipped to the left side.
  for (let i = 0; i < 4; i++) {
    const z = -0.022 - i * 0.022;
    b.cyl(0.0092, 0.0092, 0.042, -0.036, 0.044, z, COL.shell, 'matte', 'y', 10);
    b.cyl(0.0098, 0.0098, 0.011, -0.036, 0.0175, z, COL.brass, 'metal', 'y', 10);
  }
  b.box(0.008, 0.012, 0.094, -0.029, 0.033, -0.055, COL.polymer);
  k.ammoStrip = { x: -0.0295, y: 0.0765, z: -0.02, step: -0.0135 };

  // Ghost ring rear sight and a big bright bead up front.
  const s = k.sight;
  const sy = 0.125;
  s.box(0.028, 0.012, 0.018, 0, 0.088, 0, COL.navyDeep, 'metal');
  s.box(0.0055, 0.016, 0.008, 0, 0.101, 0, COL.navyDeep, 'metal');
  s.torus(0.0165, 0.0035, 0, sy, 0, COL.navyDeep, 'metal', 'z', 30);
  for (const x of [-0.027, 0.027]) s.rbox(0.005, 0.042, 0.016, x, 0.108, 0, COL.navy, 'metal', 0.002);
  s.box(0.05, 0.006, 0.016, 0, 0.0855, 0, COL.navy, 'metal');
  s.box(0.012, 0.008, 0.03, 0, 0.0885, -0.576, COL.navyDeep, 'metal');
  s.box(0.0042, 0.03, 0.005, 0, 0.105, -0.58, COL.steel, 'metal');
  s.sphere(0.0049, 0, sy, -0.58, COL.amber, 'glow', 10);
}

/** Semi-auto marksman: long slim barrel with sounding rings, thumbhole stock, tube scope. */
function sounder(k: Kit): void {
  const b = k.body;
  b.profile(PTS([0.06, 0.028], [0.06, 0.084], [-0.2, 0.084], [-0.2, 0.03], [-0.145, 0.016], [0.002, 0.016]), 0.042, COL.navy, 'metal', 0.005);
  b.rbox(0.047, 0.022, 0.1, 0, 0.055, -0.1, COL.ceramic, 'matte', 0.005);
  b.profile(PTS([-0.198, 0.03], [-0.198, 0.076], [-0.396, 0.07], [-0.41, 0.056], [-0.392, 0.036], [-0.26, 0.028]), 0.044, COL.ceramic, 'matte', 0.01);
  b.box(0.046, 0.006, 0.16, 0, 0.046, -0.29, COL.saffron);
  b.cyl(0.0095, 0.0095, 0.46, 0, 0.062, -0.45, COL.steel, 'metal', 'z', 12);
  for (let i = 0; i < 5; i++) b.torus(0.0165, 0.0036, 0, 0.062, -0.475 - i * 0.025, i % 2 ? COL.ceramic : COL.saffron, 'matte', 'z', 18);
  b.cyl(0.022, 0.022, 0.016, 0, 0.062, -0.692, COL.navyDeep, 'metal', 'z', 14);
  b.cyl(0.0125, 0.0125, 0.04, 0, 0.062, -0.718, COL.steel, 'metal', 'z', 10);
  b.profile(
    PTS([0.058, 0.084], [0.15, 0.084], [0.176, 0.098], [0.29, 0.098], [0.312, 0.082], [0.312, -0.052], [0.282, -0.062], [0.19, -0.01], [0.075, 0.006], [0.056, -0.07], [0.02, -0.078], [-0.018, 0.02]),
    0.036, COL.ceramic, 'matte', 0.007, 0, [PTS([0.072, 0.03], [0.165, 0.036], [0.2, 0.066], [0.09, 0.066])],
  );
  b.rbox(0.042, 0.018, 0.11, 0, 0.105, 0.23, COL.navy, 'matte', 0.006);
  b.rbox(0.04, 0.14, 0.014, 0, 0.014, 0.319, COL.saffron, 'matte', 0.004);
  b.box(0.0385, 0.044, 0.022, 0, -0.044, 0.026, COL.polymer, 'matte', { rx: -0.3 });
  k.trigger(-0.044, 0.004);
  k.mag.profile(PTS([-0.128, 0.018], [-0.074, 0.018], [-0.078, -0.056], [-0.13, -0.058]), 0.028, COL.navy, 'metal', 0.004);
  k.mag.rbox(0.033, 0.011, 0.062, 0, -0.06, -0.104, COL.saffron, 'matte', 0.003);
  k.bolt.cyl(0.0045, 0.0045, 0.032, 0.036, 0.066, 0.025, COL.steel, 'metal', 'x', 8);
  k.bolt.sphere(0.0105, 0.056, 0.066, 0.025, COL.steelLight, 'metal', 10);
  k.ammoStrip = { x: -0.0242, y: 0.0725, z: -0.052, step: -0.0112 };

  // Tube scope: open bells so it reads as glass from the side; the eye view is drawn separately.
  const s = k.sight;
  const sy = 0.14;
  for (const z of [-0.022, -0.15]) {
    b.box(0.018, 0.038, 0.02, 0, 0.1, z, COL.navyDeep, 'metal');
    s.torus(0.0228, 0.004, 0, sy, z, COL.navyDeep, 'metal', 'z', 24);
  }
  s.cyl(0.0205, 0.0205, 0.19, 0, sy, -0.102, COL.navy, 'metal', 'z', 20, true);
  s.cyl(0.0205, 0.0282, 0.05, 0, sy, 0.018, COL.navyDeep, 'metal', 'z', 22, true);
  s.torus(0.0284, 0.0028, 0, sy, 0.043, COL.polymer, 'matte', 'z', 28);
  s.cyl(0.033, 0.0205, 0.06, 0, sy, -0.226, COL.navyDeep, 'metal', 'z', 22, true);
  s.torus(0.0332, 0.0028, 0, sy, -0.256, COL.polymer, 'matte', 'z', 28);
  s.cyl(0.0214, 0.0214, 0.009, 0, sy, -0.176, COL.saffron, 'matte', 'z', 20, true);
  s.cyl(0.0115, 0.0115, 0.026, 0, sy + 0.032, -0.085, COL.polymer, 'matte', 'y', 12);
  s.cyl(0.0115, 0.0115, 0.026, -0.032, sy, -0.085, COL.polymer, 'matte', 'x', 12);
  s.cyl(0.012, 0.012, 0.004, -0.0455, sy, -0.085, COL.saffron, 'matte', 'x', 12);
  if (k.first) {
    s.box(0.04, 0.00045, 0.0002, 0, sy, 0, COL.reticleInk, 'glow');
    s.box(0.00045, 0.04, 0.0002, 0, sy, 0, COL.reticleInk, 'glow');
    s.disc(0.00075, 0, sy, 0.0003, COL.red);
  }
  k.lens(0.064, 0.064, 0, sy, -0.25, true);
  k.lens(0.04, 0.04, 0, sy, -0.004, true);
}

/** Sustained support: heavy receiver, finned jacket that glows with heat, drum, carry handle, box sight. */
function kiln(k: Kit): void {
  const b = k.body;
  b.rbox(0.068, 0.096, 0.23, 0, 0.055, -0.07, COL.navy, 'metal', 0.014);
  b.rbox(0.076, 0.045, 0.14, 0, 0.072, -0.08, COL.ceramic, 'matte', 0.008);
  for (const x of [-0.0352, 0.0352]) for (let i = 0; i < 4; i++) b.box(0.002, 0.03, 0.012, x, 0.028, -0.01 - i * 0.032, COL.saffron, 'matte', { rx: 0.55 });
  b.box(0.03, 0.008, 0.18, 0, 0.106, -0.07, COL.navyDeep, 'metal');
  b.cyl(0.034, 0.034, 0.27, 0, 0.055, -0.33, COL.navyDeep, 'metal', 'z', 8);
  for (const z of [-0.205, -0.462]) b.cyl(0.041, 0.041, 0.026, 0, 0.055, z, COL.ceramic, 'matte', 'z', 8);
  // Heat slots around the jacket (their own material in first person so they can glow).
  const slot = k.first ? '#ffffff' : '#8a3a1c';
  for (const th of [-1.45, -0.65, 0.15, 0.95]) {
    for (let i = 0; i < 3; i++) {
      k.heat.box(0.0095, 0.004, 0.036, Math.sin(th) * 0.0335, 0.055 + Math.cos(th) * 0.0335, -0.262 - i * 0.063, slot, 'glow', { rz: -th });
    }
  }
  b.cyl(0.029, 0.029, 0.072, 0, 0.055, -0.512, COL.navy, 'metal', 'z', 12);
  for (let i = 0; i < 3; i++) b.box(0.062, 0.008, 0.007, 0, 0.055, -0.492 - i * 0.019, COL.reticleInk);
  b.cyl(0.031, 0.031, 0.008, 0, 0.055, -0.548, COL.saffron, 'matte', 'z', 12);
  b.cyl(0.0145, 0.0145, 0.03, 0, 0.055, -0.563, COL.steel, 'metal', 'z', 10);
  // Folded bipod.
  for (const x of [-0.022, 0.022]) {
    b.cyl(0.0048, 0.0048, 0.21, x, 0.012, -0.36, COL.steel, 'metal', 'z', 6);
    b.rbox(0.013, 0.011, 0.024, x, 0.012, -0.252, COL.saffron, 'matte', 0.003);
  }
  b.box(0.06, 0.014, 0.022, 0, 0.018, -0.465, COL.navyDeep, 'metal');
  // Carry handle on the left, clear of the sight.
  for (const z of [-0.12, -0.2]) b.box(0.009, 0.046, 0.012, -0.046, 0.108, z, COL.navyDeep, 'metal');
  b.cyl(0.0085, 0.0085, 0.11, -0.046, 0.134, -0.16, COL.polymer, 'matte', 'z', 10);
  // Drum.
  const m = k.mag;
  m.rbox(0.04, 0.034, 0.048, 0, 0.002, -0.085, COL.navyDeep, 'metal', 0.004);
  m.cyl(0.062, 0.062, 0.058, -0.008, -0.052, -0.085, COL.navy, 'metal', 'x', 22);
  m.torus(0.048, 0.0042, -0.0378, -0.052, -0.085, COL.saffron, 'matte', 'x', 28);
  m.cyl(0.017, 0.017, 0.005, -0.0388, -0.052, -0.085, COL.teal, 'glow', 'x', 16);
  m.cyl(0.011, 0.011, 0.007, -0.0405, -0.052, -0.085, COL.navyDeep, 'metal', 'x', 12);
  for (let i = 0; i < 3; i++) m.box(0.004, 0.007, 0.092, -0.0385, -0.052, -0.085, COL.navyDeep, 'metal', { rx: (i * Math.PI) / 3 });
  // Grip, stock, butt.
  b.profile(PTS([-0.02, 0.022], [0.024, 0.022], [0.054, -0.07], [0.04, -0.08], [0.004, -0.076]), 0.034, COL.polymer, 'matte', 0.006);
  k.trigger(-0.046, 0.004, 0.054);
  b.profile(PTS([0.045, 0.098], [0.2, 0.09], [0.285, 0.1], [0.3, 0.085], [0.3, -0.045], [0.272, -0.052], [0.245, 0.02], [0.06, 0.018]), 0.048, COL.navy, 'metal', 0.008);
  b.rbox(0.053, 0.155, 0.018, 0, 0.022, 0.31, COL.saffron, 'matte', 0.006);
  b.box(0.02, 0.008, 0.044, 0, 0.104, 0.3, COL.polymer);
  b.box(0.05, 0.012, 0.1, 0, 0.09, 0.16, COL.ceramic);
  k.bolt.box(0.018, 0.012, 0.02, -0.042, 0.05, -0.13, COL.steelLight, 'metal');
  k.ammoStrip = { x: -0.0395, y: 0.0725, z: -0.04, step: -0.014 };

  // Box holographic sight with a chevron and side bars.
  const s = k.sight;
  const sy = 0.155;
  const sz = -0.055;
  b.box(0.052, 0.016, 0.07, 0, 0.114, -0.05, COL.navyDeep, 'metal');
  for (const x of [-0.041, 0.041]) s.rbox(0.008, 0.06, 0.03, x, 0.153, -0.05, COL.navyDeep, 'metal', 0.003);
  s.rbox(0.09, 0.0095, 0.034, 0, 0.186, -0.05, COL.navyDeep, 'metal', 0.004);
  s.box(0.052, 0.0032, 0.02, 0, 0.1918, -0.05, COL.saffron);
  s.box(0.08, 0.0065, 0.02, 0, 0.1235, -0.05, COL.navyDeep, 'metal');
  if (k.first) {
    for (const x of [-1, 1]) {
      s.box(0.0085, 0.00115, 0.0002, x * 0.0027, sy - 0.0033, sz, COL.amber, 'glow', { rz: -x * 0.89 });
      s.box(0.0075, 0.00085, 0.0002, x * 0.0158, sy, sz, COL.amber, 'glow');
    }
    s.disc(0.0009, 0, sy - 0.0105, sz, COL.amber);
    s.disc(0.0007, 0, sy - 0.0155, sz, COL.amber);
  }
  k.lens(0.074, 0.058, 0, 0.154, sz - 0.004);
}

/** Backup pistol: dart-nosed slide with swept tail fins, three-dot irons. */
function dart(k: Kit): void {
  const b = k.body;
  b.profile(PTS([0.038, 0.022], [0.038, 0.037], [-0.118, 0.037], [-0.118, 0.022], [-0.055, 0.016], [-0.02, 0.019]), 0.028, COL.polymerLight, 'matte', 0.004);
  b.profile(PTS([-0.018, 0.022], [0.028, 0.022], [0.048, -0.064], [0.038, -0.072], [0.006, -0.07]), 0.029, COL.polymer, 'matte', 0.005);
  b.box(0.031, 0.05, 0.022, 0, -0.022, 0.019, COL.saffron, 'matte', { rx: -0.25 });
  k.trigger(-0.036, 0.006, 0.042);
  b.cyl(0.0072, 0.0072, 0.19, 0, 0.052, -0.072, COL.steel, 'metal', 'z', 10);
  const s = k.slide;
  s.profile(PTS([0.046, 0.037], [0.046, 0.068], [0.03, 0.072], [-0.108, 0.07], [-0.158, 0.059], [-0.172, 0.049], [-0.152, 0.037]), 0.03, COL.ceramic, 'matte', 0.004);
  for (let i = 0; i < 4; i++) s.box(0.0312, 0.022, 0.0028, 0, 0.054, 0.03 - i * 0.0075, COL.navy);
  s.box(0.0314, 0.0048, 0.11, 0, 0.0455, -0.066, COL.saffron);
  for (const x of [-0.0162, 0.0162]) s.profile(PTS([0.004, 0.059], [0.056, 0.078], [0.046, 0.054]), 0.0035, COL.saffron, 'matte', 0.0008, x);
  s.box(0.002, 0.008, 0.036, -0.0153, 0.058, -0.035, COL.teal, 'glow');
  // Three-dot sights.
  for (const x of [-0.0098, 0.0098]) {
    s.box(0.0058, 0.0105, 0.007, x, 0.0762, 0.032, COL.navyDeep, 'metal');
    if (k.first) s.disc(0.0022, x, 0.0795, 0.0357, COL.teal);
  }
  s.box(0.0046, 0.018, 0.005, 0, 0.0725, -0.14, COL.navyDeep, 'metal');
  if (k.first) s.disc(0.0022, 0, 0.0795, -0.1373, COL.amber);
  k.mag.box(0.022, 0.086, 0.028, 0, -0.03, 0.019, COL.navyDeep, 'metal', { rx: -0.26 });
  k.mag.rbox(0.032, 0.012, 0.045, 0, -0.075, 0.031, COL.saffron, 'matte', 0.003, { rx: -0.1 });
  k.ammoStrip = { x: -0.0148, y: 0.03, z: -0.058, step: -0.0095 };
}

const BUILDERS: Record<WeaponId, (k: Kit) => void> = { latch, bristle, bellows, sounder, kiln, dart };

function ammoStrip(spec: NonNullable<Kit['ammoStrip']>): { mesh: InstancedMesh; material: MeshBasicMaterial } {
  const material = new MeshBasicMaterial({ color: COL.teal, toneMapped: false });
  const mesh = new InstancedMesh(new BoxGeometry(0.0018, 0.0052, 0.0072), material, AMMO_SEGMENTS);
  const m = new Matrix4();
  for (let i = 0; i < AMMO_SEGMENTS; i++) mesh.setMatrixAt(i, m.makeTranslation(spec.x, spec.y, spec.z + spec.step * i));
  mesh.instanceMatrix.needsUpdate = true;
  mesh.frustumCulled = false;
  return { mesh, material };
}

/** First-person build with separate moving parts. */
export function buildGun(id: WeaponId): Gun {
  const k = new Kit(true);
  BUILDERS[id](k);
  k.body.droop(0.07, 0.55);
  const mats = firstPersonMaterials();
  const root = new Group();
  root.name = id;
  const add = (part: Part, name: string, m: LayerMaterials = mats): Group | null => {
    if (part.empty) return null;
    const g = part.build(m, name);
    root.add(g);
    return g;
  };
  add(k.body, 'body');
  const sight = add(k.sight, 'sight') ?? new Group();
  if (!sight.parent) root.add(sight);
  for (const l of k.lenses) sight.add(l);
  const mag = add(k.mag, 'mag');
  let magSpare: Group | null = null;
  if (mag) {
    magSpare = mag.clone(true);
    magSpare.visible = false;
    root.add(magSpare);
  }
  const bolt = add(k.bolt, 'bolt');
  const pump = add(k.pump, 'pump');
  const slide = add(k.slide, 'slide');
  let heat: MeshBasicMaterial | null = null;
  if (!k.heat.empty) {
    heat = new MeshBasicMaterial({ color: '#2a1a1a', toneMapped: false });
    add(k.heat, 'heat', { ...mats, glow: heat });
  }
  let ammo: InstancedMesh | null = null;
  let ammoMaterial: MeshBasicMaterial | null = null;
  if (k.ammoStrip) {
    const a = ammoStrip(k.ammoStrip);
    ammo = a.mesh;
    ammoMaterial = a.material;
    root.add(ammo);
  }
  return {
    id, root, anchors: GUN_ANCHORS[id],
    parts: { mag, magSpare, bolt, pump, slide, ammo, ammoMaterial, heat, sight },
  };
}

const thirdCache = new Map<WeaponId, Group>();

/** Merged, low-detail model for other characters. Geometry is shared between copies. */
export function buildThirdPersonGun(id: WeaponId): Group {
  let proto = thirdCache.get(id);
  if (!proto) {
    const k = new Kit(false);
    BUILDERS[id](k);
    proto = k.body.build(thirdPersonMaterials(), id);
    thirdCache.set(id, proto);
  }
  return proto.clone(true);
}
