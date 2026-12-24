/**
 * Code-built bodies for the three specialists and the practice target. Specialist geometry is
 * skinned one bone per vertex; each part is modelled in its bone's local space (limbs hang along
 * -Y from their upper joint, the front faces -Z).
 */
import { BufferGeometry, Color, Matrix4 } from 'three';
import type { SpecialistId } from '../config/specialists';
import { GeoBuilder, lin } from './geometry';
import type { P3 } from './geometry';

export const Bone = {
  Hips: 0, Torso: 1, Head: 2, UpperL: 3, ForeL: 4, UpperR: 5, ForeR: 6,
  ThighL: 7, ShinL: 8, FootL: 9, ThighR: 10, ShinR: 11, FootR: 12, GearA: 13, GearB: 14,
} as const;
export const BONE_COUNT = 15;

export const LIMB = { thigh: 0.43, shin: 0.43, upper: 0.3, fore: 0.29, ankle: 0.08 } as const;

/** Half the shoulder span per specialist. */
export const SHOULDER: Record<SpecialistId, number> = { skiff: 0.195, spool: 0.235, gauge: 0.205 };

const p = (x: number, y: number, z: number): P3 => ({ x, y, z });
/** Extrusions in the XY plane turned into the ZY plane (local x becomes +z, thickness becomes x). */
const SIDEWAYS = new Matrix4().makeRotationY(-Math.PI / 2);

interface Kit {
  g: GeoBuilder;
  squad: Color;
  /** Emissive strength of squad markings. */
  lit: number;
}

const C = {
  suit: '#2e4063', suitDark: '#1c2740', ceramic: '#e8e2d4', shade: '#c2b9a6', polymer: '#262c37',
  steel: '#6c788d', navy: '#253656', saffron: '#f4a235', mint: '#7fe6c6', blue: '#64a4ff', leather: '#8d6b45',
  coat: '#3a4c74', glass: '#aee8ff',
} as const;

function sidePlate(k: Kit, x: number, thickness: number, points: [number, number][], color: Color, glow = 0): void {
  k.g.setTransform(SIDEWAYS);
  // After the rotation the extrusion's z maps to -x.
  k.g.extrude(points, -x - thickness / 2, -x + thickness / 2, color, glow);
  k.g.setTransform(null);
}

// ---------------------------------------------------------------- shared body

function body(k: Kit, id: SpecialistId): void {
  const { g, squad, lit } = k;
  const wide = id === 'spool' ? 1.14 : id === 'skiff' ? 0.94 : 1;
  const shoulder = SHOULDER[id];
  const suit = lin(C.suit);
  const dark = lin(C.suitDark);
  const ceramic = lin(C.ceramic);
  const shadeC = lin(C.shade);
  const polymer = lin(C.polymer);

  g.bone = Bone.Hips;
  g.frustum(-0.1, 0.14 * wide, 0.1, 0.07, 0.165 * wide, 0.115, 8, dark);
  g.box(0, 0.045, 0, 0.335 * wide, 0.055, 0.235, polymer);
  g.box(0, 0.045, -0.122, 0.085, 0.05, 0.018, squad, lit);

  g.bone = Bone.Torso;
  g.frustum(0, 0.14 * wide, 0.1, 0.2, 0.19 * wide, 0.125, 8, suit);
  g.frustum(0.2, 0.19 * wide, 0.125, 0.4, (shoulder + 0.025) * 1.02, 0.14, 8, suit);
  g.frustum(0.4, (shoulder + 0.025) * 1.02, 0.14, 0.49, 0.1, 0.09, 8, dark);
  // Chest and back ceramic, squad sash across the chest and a marker on the back.
  g.extrude([[-0.13 * wide, 0.19], [0.13 * wide, 0.19], [0.18 * wide, 0.41], [-0.18 * wide, 0.41]], -0.165, -0.11, ceramic);
  g.extrude([[-0.155 * wide, 0.205], [-0.085 * wide, 0.205], [0.172 * wide, 0.385], [0.102 * wide, 0.385]], -0.172, -0.164, squad, lit);
  g.extrude([[-0.135 * wide, 0.16], [0.135 * wide, 0.16], [0.175 * wide, 0.42], [-0.175 * wide, 0.42]], 0.105, 0.158, shadeC);
  g.box(0, 0.355, 0.163, 0.24 * wide, 0.055, 0.012, squad, lit);
  g.box(0, 0.46, -0.075, 0.15, 0.06, 0.05, shadeC);

  g.bone = Bone.Head;
  g.cylinder(p(0, -0.21, 0.01), p(0, -0.1, 0.005), 0.058, 0.055, 7, dark);

  for (const [upper, fore, s] of [[Bone.UpperL, Bone.ForeL, -1], [Bone.UpperR, Bone.ForeR, 1]] as const) {
    g.bone = upper;
    g.frustum(-0.31, 0.048, 0.048, 0.02, 0.068 * wide, 0.068 * wide, 7, suit);
    const pad = id === 'spool' ? 1.3 : id === 'skiff' ? 0.92 : 1.04;
    g.ellipsoid(s * 0.02, -0.005, 0, 0.098 * pad, 0.088 * pad, 0.105 * pad, squad, lit, 10, 4, 'top');
    g.box(s * 0.02, -0.012, 0, 0.19 * pad, 0.024, 0.2 * pad, ceramic);
    g.box(s * 0.052, -0.13, 0, 0.035, 0.11, 0.085, ceramic);
    g.bone = fore;
    g.frustum(-0.27, 0.04, 0.04, 0.01, 0.054, 0.054, 7, suit);
    g.frustum(-0.245, 0.052, 0.052, -0.07, 0.064 * wide, 0.064 * wide, 6, ceramic);
    g.box(s * 0.055, -0.15, 0, 0.016, 0.11, 0.04, squad, lit);
    g.box(0, -0.3, -0.005, 0.068, 0.085, 0.074, polymer);
  }

  for (const [thigh, shin, foot, s] of [[Bone.ThighL, Bone.ShinL, Bone.FootL, -1], [Bone.ThighR, Bone.ShinR, Bone.FootR, 1]] as const) {
    g.bone = thigh;
    g.frustum(-0.44, 0.062, 0.065, 0.02, 0.092 * wide, 0.097, 7, suit);
    g.box(s * 0.077 * wide, -0.19, -0.015, 0.035, 0.2, 0.1, ceramic);
    g.box(s * 0.096 * wide, -0.19, -0.015, 0.008, 0.045, 0.102, squad, lit);
    g.bone = shin;
    g.frustum(-0.43, 0.05, 0.055, 0.01, 0.066, 0.072, 7, suit);
    g.frustum(-0.38, 0.058, 0.064, -0.09, 0.072, 0.08, 6, ceramic);
    g.box(0, -0.005, -0.068, 0.095, 0.105, 0.045, shadeC);
    g.box(0, -0.11, -0.078, 0.075, 0.035, 0.012, squad, lit);
    g.bone = foot;
    const heavy = id === 'spool' ? 1.12 : 1;
    g.box(0, -0.03, -0.045, 0.125 * heavy, 0.095, 0.245, polymer);
    g.box(0, -0.072, -0.048, 0.138 * heavy, 0.024, 0.27, dark);
    g.box(0, -0.035, -0.165, 0.11 * heavy, 0.065, 0.035, shadeC);
  }
}

/** Glowing visor strip wrapped around the front of a helmet. */
function visor(k: Kit, radius: number, y0: number, y1: number, half: number, color: Color, glow: number): void {
  const steps = 7;
  for (let i = 0; i < steps; i++) {
    const a0 = -half + (i / steps) * half * 2;
    const a1 = -half + ((i + 1) / steps) * half * 2;
    const at = (a: number, y: number): P3 => p(Math.sin(a) * radius, y, -Math.cos(a) * radius * 1.04);
    k.g.quad(at(a0, y0), at(a0, y1), at(a1, y1), at(a1, y0), color, glow);
  }
}

// ---------------------------------------------------------------- specialists

/** Sail racer: aero helmet with a saffron crest, finned boots and a small back sail. */
function skiff(k: Kit): void {
  const { g, squad, lit } = k;
  const saffron = lin(C.saffron);
  const navy = lin(C.navy);
  g.bone = Bone.Head;
  g.ellipsoid(0, 0.012, 0.012, 0.142, 0.155, 0.165, lin(C.ceramic), 0, 12, 8);
  g.ellipsoid(0, 0.0, 0.085, 0.1, 0.095, 0.14, lin(C.shade), 0, 10, 6);
  visor(k, 0.146, -0.032, 0.036, 1.25, squad, 0.85);
  g.box(0, -0.082, -0.105, 0.11, 0.05, 0.075, lin(C.polymer));
  sidePlate(k, 0, 0.022, [[-0.12, 0.128], [0.04, 0.2], [0.29, 0.115], [0.11, 0.095]], saffron, 0.2);

  for (const [shin, foot, upper, s] of [[Bone.ShinL, Bone.FootL, Bone.UpperL, -1], [Bone.ShinR, Bone.FootR, Bone.UpperR, 1]] as const) {
    g.bone = shin;
    sidePlate(k, s * 0.012, 0.016, [[0.055, -0.1], [0.215, -0.23], [0.052, -0.34]], saffron, 0.15);
    g.bone = foot;
    sidePlate(k, s * 0.062, 0.014, [[0.0, -0.05], [0.19, 0.075], [0.11, -0.055]], squad, lit);
    g.bone = upper;
    sidePlate(k, s * 0.105, 0.012, [[-0.02, 0.01], [0.17, 0.095], [0.1, -0.025]], saffron, 0.15);
  }

  g.bone = Bone.Torso;
  g.box(0, 0.3, 0.185, 0.14, 0.2, 0.06, navy);

  // Back sail on its own bone so it can flutter.
  g.bone = Bone.GearA;
  g.cylinder(p(0, -0.1, 0), p(0, 0.6, 0.075), 0.016, 0.01, 5, navy);
  g.cylinder(p(0, 0.04, 0.008), p(0, 0.0, 0.36), 0.011, 0.008, 5, navy);
  sidePlate(k, 0, 0.012, [[0.022, 0.05], [0.082, 0.58], [0.2, 0.36], [0.345, 0.015]], saffron, 0.18);
  sidePlate(k, 0, 0.018, [[0.085, 0.57], [0.21, 0.355], [0.355, 0.015], [0.3, 0.015], [0.17, 0.34]], squad, lit);
  g.box(0, 0.615, 0.077, 0.035, 0.035, 0.035, squad, 1);
}

/** Rescue rigger: hard hat, broad pads, a turning cable drum and tool pouches. */
function spool(k: Kit): void {
  const { g, squad, lit } = k;
  const mint = lin(C.mint);
  const navy = lin(C.navy);
  const steel = lin(C.steel);
  g.bone = Bone.Head;
  g.ellipsoid(0, -0.012, 0.005, 0.14, 0.145, 0.145, lin(C.suitDark), 0, 10, 7);
  g.ellipsoid(0, 0.035, 0.008, 0.165, 0.14, 0.175, lin(C.ceramic), 0, 12, 4, 'top');
  g.frustum(0.02, 0.205, 0.215, 0.052, 0.17, 0.18, 12, lin(C.shade));
  g.box(0, 0.165, 0.008, 0.05, 0.028, 0.25, mint, 0.3);
  visor(k, 0.147, -0.038, 0.012, 1.05, squad, 0.85);
  g.box(0, -0.085, -0.095, 0.15, 0.075, 0.08, lin(C.polymer));
  g.box(0, -0.085, -0.14, 0.07, 0.035, 0.012, mint, 0.5);
  g.box(0.115, 0.075, -0.13, 0.055, 0.045, 0.045, lin('#fff3cf'), 1);

  g.bone = Bone.UpperL;
  g.box(-0.04, 0.095, -0.02, 0.07, 0.055, 0.09, navy);
  g.box(-0.04, 0.095, -0.072, 0.045, 0.035, 0.016, lin('#ffd98a'), 1);

  g.bone = Bone.Torso;
  for (const s of [-1, 1]) {
    g.box(s * 0.175, 0.28, 0.185, 0.035, 0.26, 0.1, navy);
    g.extrude([[s * 0.06, 0.2], [s * 0.1, 0.2], [s * 0.12, 0.47], [s * 0.08, 0.47]], -0.176, -0.168, mint, 0.25);
  }

  g.bone = Bone.Hips;
  g.box(-0.2, -0.045, 0.02, 0.07, 0.13, 0.12, lin(C.leather));
  g.box(0.2, -0.045, 0.02, 0.07, 0.13, 0.12, lin(C.leather));
  g.box(-0.1, -0.04, 0.125, 0.11, 0.1, 0.06, navy);
  g.box(0.12, -0.075, -0.125, 0.03, 0.11, 0.03, steel);
  g.cylinder(p(0.215, -0.11, 0.03), p(0.225, -0.3, 0.07), 0.018, 0.018, 6, mint, 0.2);

  // The drum turns about its own X axis.
  g.bone = Bone.GearA;
  g.cylinder(p(-0.135, 0, 0), p(0.135, 0, 0), 0.098, 0.098, 12, lin('#2b3038'));
  for (let x = -0.11; x < 0.1; x += 0.052) g.cylinder(p(x, 0, 0), p(x + 0.026, 0, 0), 0.11, 0.11, 12, mint, 0.12, false);
  for (const s of [-1, 1]) {
    g.cylinder(p(s * 0.13, 0, 0), p(s * 0.165, 0, 0), 0.152, 0.152, 14, steel);
    g.cylinder(p(s * 0.165, 0, 0), p(s * 0.18, 0, 0), 0.055, 0.045, 10, squad, lit);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      g.box(s * 0.17, Math.cos(a) * 0.105, Math.sin(a) * 0.105, 0.018, 0.036, 0.036, lin(C.saffron), 0.3);
    }
  }
}

/** Surveyor: flat hood with a monocle, long coat tails, a satchel and a folding antenna. */
function gauge(k: Kit): void {
  const { g, squad } = k;
  const blue = lin(C.blue);
  const coat = lin(C.coat);
  const navy = lin(C.navy);
  const steel = lin(C.steel);
  g.bone = Bone.Head;
  g.ellipsoid(0, -0.008, 0.005, 0.136, 0.15, 0.145, lin(C.shade), 0, 10, 7);
  g.frustum(0.045, 0.18, 0.19, 0.115, 0.165, 0.17, 10, coat);
  g.frustum(0.115, 0.165, 0.17, 0.18, 0.085, 0.09, 10, coat);
  g.box(0, 0.075, -0.17, 0.2, 0.018, 0.05, navy);
  visor(k, 0.142, -0.02, 0.026, 0.85, squad, 0.85);
  g.cylinder(p(-0.062, 0.002, -0.128), p(-0.066, 0.002, -0.19), 0.048, 0.043, 10, steel);
  g.cylinder(p(-0.066, 0.002, -0.19), p(-0.066, 0.002, -0.194), 0.03, 0.03, 10, blue, 1);
  g.box(-0.138, 0.0, -0.06, 0.03, 0.06, 0.1, navy);
  g.box(0, -0.095, -0.095, 0.13, 0.05, 0.07, coat);

  g.bone = Bone.Torso;
  g.extrude([[-0.12, 0.4], [-0.045, 0.4], [-0.02, 0.12], [-0.11, 0.1]], -0.172, -0.152, coat);
  g.extrude([[0.045, 0.4], [0.12, 0.4], [0.11, 0.1], [0.02, 0.12]], -0.172, -0.152, coat);
  g.box(0, 0.29, 0.2, 0.22, 0.26, 0.09, navy);
  g.box(0, 0.39, 0.25, 0.09, 0.035, 0.012, blue, 0.7);
  g.extrude([[0.14, 0.47], [0.185, 0.45], [-0.135, 0.04], [-0.165, 0.07]], -0.178, -0.17, lin(C.leather));

  g.bone = Bone.Hips;
  g.box(0.215, -0.085, 0.01, 0.09, 0.17, 0.2, lin(C.leather));
  g.box(0.215, -0.005, 0.01, 0.1, 0.035, 0.21, navy);
  g.box(0.265, -0.07, 0.01, 0.014, 0.04, 0.06, blue, 0.6);

  // Coat tails.
  g.bone = Bone.GearB;
  for (const s of [-1, 1]) {
    g.extrude([[s * 0.015, 0.03], [s * 0.155, 0.03], [s * 0.2, -0.43], [s * 0.04, -0.47]], -0.012, 0.014, coat);
    g.extrude([[s * 0.045, -0.405], [s * 0.196, -0.385], [s * 0.2, -0.43], [s * 0.04, -0.47]], -0.018, 0.02, blue, 0.35);
  }

  // Folding antenna: the upper section hinges on the lower one.
  g.bone = Bone.GearA;
  g.cylinder(p(0, 0, 0), p(0, 0.34, 0), 0.016, 0.012, 6, steel);
  g.box(0, 0.34, 0, 0.045, 0.04, 0.04, navy);
  g.cylinder(p(0, 0.34, 0), p(0.015, 0.6, 0), 0.009, 0.006, 5, steel);
  g.cylinder(p(-0.085, 0.53, 0), p(0.115, 0.55, 0), 0.006, 0.006, 4, blue, 0.6);
  g.cylinder(p(-0.055, 0.46, 0), p(0.07, 0.47, 0), 0.006, 0.006, 4, blue, 0.6);
  g.box(0.016, 0.615, 0, 0.038, 0.038, 0.038, squad, 1);
}

export function buildSpecialist(id: SpecialistId, squadColor: string, highContrast: boolean): BufferGeometry {
  const k: Kit = { g: new GeoBuilder(), squad: lin(squadColor), lit: highContrast ? 0.75 : 0.3 };
  body(k, id);
  if (id === 'skiff') skiff(k);
  else if (id === 'spool') spool(k);
  else gauge(k);
  return k.g.build({ glow: true, skin: true });
}

// ---------------------------------------------------------------- practice target

/** A ceramic capsule and head sphere sized exactly to the hit volumes, standing on a base. */
export function buildTarget(height: number): BufferGeometry {
  const g = new GeoBuilder();
  const ceramic = lin('#ece7da');
  const navy = lin(C.navy);
  const saffron = lin(C.saffron);
  const red = lin('#e2533a');
  const headY = height - 0.17;
  const y0 = 0.28;
  const y1 = Math.max(0.3, headY - 0.36);
  const r = 0.3;
  g.ellipsoid(0, y0, 0, r, r, r, ceramic, 0, 16, 5, 'bottom');
  g.frustum(y0, r, r, y1, r, r, 16, ceramic, 0, { capTop: false, capBottom: false, phase: 0 });
  g.ellipsoid(0, y1, 0, r, r, r, ceramic, 0, 16, 5, 'top');
  g.ellipsoid(0, headY, 0, 0.17, 0.17, 0.17, ceramic, 0, 14, 10);
  g.frustum(headY - 0.035, 0.176, 0.176, headY + 0.015, 0.176, 0.176, 14, saffron, 0.25, { capTop: false, capBottom: false });
  for (const y of [y0 + 0.05, y1 - 0.01]) g.frustum(y - 0.035, r + 0.006, r + 0.006, y + 0.035, r + 0.006, r + 0.006, 16, navy, 0, { capTop: false, capBottom: false, phase: 0 });
  // Front bullseye plate.
  const cy = (y0 + y1) / 2 + 0.03;
  const size = Math.min(0.2, (y1 - y0) / 2 + 0.06);
  const disc = (radius: number, z: number, color: Color, glow: number) =>
    g.cylinder(p(0, cy, -0.25), p(0, cy, z), radius, radius, 20, color, glow);
  disc(size, -0.312, navy, 0);
  disc(size * 0.74, -0.318, ceramic, 0.1);
  disc(size * 0.5, -0.324, saffron, 0.35);
  disc(size * 0.22, -0.33, red, 0.45);
  // Face mark so the facing reads at a glance.
  g.box(0, headY + 0.02, -0.168, 0.13, 0.035, 0.02, navy);
  g.cylinder(p(0, 0, 0), p(0, 0.05, 0), 0.34, 0.3, 18, navy);
  g.cylinder(p(0, 0.05, 0), p(0, 0.065, 0), 0.24, 0.24, 18, saffron, 0.4);
  return g.build({ glow: true });
}
