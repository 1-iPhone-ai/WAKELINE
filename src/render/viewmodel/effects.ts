/** Muzzle flash, ejected casings, handheld items, the downed guard barrier and the scope view. */
import {
  BufferAttribute, CircleGeometry, CylinderGeometry, DataTexture, DoubleSide, Group, LinearFilter, Mesh,
  MeshBasicMaterial, PlaneGeometry, PointLight, RGBAFormat, RingGeometry, UnsignedByteType, Vector3,
} from 'three';
import type { BufferGeometry, Material } from 'three';
import { Part } from './geo';
import type { LayerMaterials } from './geo';
import { additiveMaterial, COL, flashTexture } from './materials';

function softTexture(w: number, h: number, alpha: (u: number, v: number) => number): DataTexture {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 255;
      data[i + 3] = Math.max(0, Math.min(255, alpha((x + 0.5) / w, (y + 0.5) / h) * 255));
    }
  }
  const t = new DataTexture(data, w, h, RGBAFormat, UnsignedByteType);
  t.magFilter = LinearFilter;
  t.minFilter = LinearFilter;
  t.needsUpdate = true;
  return t;
}

// ---------------------------------------------------------------- muzzle flash

const FLASH_TIME = 0.055;

export class MuzzleFlash {
  readonly group = new Group();
  readonly light = new PointLight('#ffb46a', 0, 1.6, 2);
  private readonly texture = flashTexture();
  private readonly material = additiveMaterial(this.texture);
  private age = 1;
  private size = 0.1;
  private dim = 1;
  private readonly star: Mesh;
  private readonly tongue = new Group();

  constructor() {
    this.star = new Mesh(new PlaneGeometry(1, 1), this.material);
    const side = new PlaneGeometry(1.7, 0.55);
    side.rotateY(Math.PI / 2);
    side.translate(0, 0, -0.55);
    const top = side.clone();
    top.rotateZ(Math.PI / 2);
    this.tongue.add(new Mesh(side, this.material), new Mesh(top, this.material));
    this.group.add(this.star, this.tongue);
    this.group.visible = false;
    this.group.renderOrder = 5;
  }

  trigger(size: number, reducedFlash: boolean): void {
    this.age = 0;
    this.size = size * (reducedFlash ? 0.55 : 1);
    this.dim = reducedFlash ? 0.3 : 1;
    this.group.visible = true;
    this.group.rotation.z = Math.random() * Math.PI * 2;
    const s = this.size * (0.85 + Math.random() * 0.3);
    this.star.scale.setScalar(s * 1.15);
    this.tongue.scale.set(s * 0.75, s * 0.75, s * (0.8 + Math.random() * 0.5));
  }

  update(dt: number): void {
    if (this.age >= FLASH_TIME) {
      this.group.visible = false;
      this.light.intensity = 0;
      return;
    }
    const k = 1 - this.age / FLASH_TIME;
    this.material.opacity = this.dim * (0.35 + 0.65 * k);
    this.light.intensity = this.dim < 1 ? 0.12 * k : 1.1 * k * (this.size / 0.1);
    this.age += dt;
  }

  reset(): void {
    this.age = 1;
    this.group.visible = false;
    this.light.intensity = 0;
  }

  dispose(): void {
    this.texture.dispose();
    this.material.dispose();
    this.group.traverse((o) => {
      if (o instanceof Mesh) (o.geometry as BufferGeometry).dispose();
    });
  }
}

// ---------------------------------------------------------------- casings

export type CasingKind = 'light' | 'heavy' | 'shell';

interface Casing {
  mesh: Group;
  vel: Vector3;
  spin: Vector3;
  life: number;
}

export class Casings {
  readonly group = new Group();
  private readonly pool: Record<CasingKind, Casing[]> = { light: [], heavy: [], shell: [] };
  private readonly all: Casing[] = [];
  private cursor: Record<CasingKind, number> = { light: 0, heavy: 0, shell: 0 };

  constructor(mats: LayerMaterials) {
    const make = (kind: CasingKind, r: number, len: number, body: string, count: number) => {
      const p = new Part(true);
      p.cyl(r, r, len, 0, 0, 0, body, kind === 'shell' ? 'matte' : 'metal', 'x', 8);
      p.cyl(r * 1.08, r * 1.08, len * 0.28, -len * 0.38, 0, 0, COL.brass, 'metal', 'x', 8);
      const proto = p.build(mats, kind);
      for (let i = 0; i < count; i++) {
        const mesh = proto.clone(true);
        mesh.visible = false;
        this.group.add(mesh);
        const casing = { mesh, vel: new Vector3(), spin: new Vector3(), life: 0 };
        this.pool[kind].push(casing);
        this.all.push(casing);
      }
    };
    make('light', 0.0042, 0.019, COL.brass, 10);
    make('heavy', 0.0052, 0.028, COL.brass, 8);
    make('shell', 0.0092, 0.034, COL.shell, 4);
  }

  /** Spawn at `pos` with velocity `vel`, both in view space. */
  spawn(kind: CasingKind, pos: Vector3, vel: Vector3): void {
    const list = this.pool[kind];
    const c = list[this.cursor[kind]++ % list.length]!;
    c.mesh.position.copy(pos);
    c.mesh.rotation.set(Math.random() * 0.5, Math.random() * 0.5, Math.random() * 0.5);
    c.mesh.visible = true;
    c.vel.copy(vel);
    c.spin.set(6 + Math.random() * 10, 10 + Math.random() * 14, Math.random() * 8);
    c.life = 0.55;
  }

  /** `down` is world gravity expressed in view space. */
  update(dt: number, down: Vector3): void {
    for (const c of this.all) {
      if (c.life <= 0) continue;
      c.life -= dt;
      if (c.life <= 0) {
        c.mesh.visible = false;
        continue;
      }
      c.vel.addScaledVector(down, 5.5 * dt);
      c.mesh.position.addScaledVector(c.vel, dt);
      c.mesh.rotation.x += c.spin.x * dt;
      c.mesh.rotation.y += c.spin.y * dt;
      c.mesh.rotation.z += c.spin.z * dt;
    }
  }

  reset(): void {
    for (const c of this.all) {
      c.life = 0;
      c.mesh.visible = false;
    }
  }
}

// ---------------------------------------------------------------- handheld items

export interface Items {
  cell: Group;
  pack: Group;
  roll: Group;
  /** Bandage wound around the left forearm; scale.z is how far along it is. */
  wrap: Group;
  /** Charge socket on the left bracer. */
  port: Group;
  portGlow: MeshBasicMaterial;
  frag: Group;
  cloud: Group;
  paddleL: Group;
  paddleR: Group;
  paddleGlow: MeshBasicMaterial;
  trolley: Group;
  shell: Group;
}

export function buildItems(mats: LayerMaterials): Items {
  const make = (name: string, fill: (p: Part) => void, m: LayerMaterials = mats): Group => {
    const p = new Part(true);
    fill(p);
    const g = p.build(m, name);
    g.visible = false;
    return g;
  };
  const cell = make('cell', (p) => {
    p.cyl(0.017, 0.017, 0.052, 0, 0, 0, COL.ceramic, 'matte', 'y', 12);
    p.cyl(0.0182, 0.0182, 0.009, 0, 0.026, 0, COL.teal, 'glow', 'y', 12);
    p.cyl(0.0182, 0.0182, 0.009, 0, -0.026, 0, COL.navy, 'metal', 'y', 12);
    p.cyl(0.018, 0.018, 0.007, 0, -0.004, 0, COL.saffron, 'matte', 'y', 12);
    p.cyl(0.006, 0.006, 0.012, 0, 0.036, 0, COL.steelLight, 'metal', 'y', 8);
  });
  const pack = make('pack', (p) => {
    p.rbox(0.092, 0.05, 0.07, 0, 0, 0, COL.ceramic, 'matte', 0.012);
    p.rbox(0.096, 0.016, 0.074, 0, -0.008, 0, COL.navy, 'metal', 0.004);
    p.box(0.06, 0.004, 0.014, 0, 0.026, 0.012, COL.teal, 'glow');
    p.box(0.06, 0.004, 0.006, 0, 0.026, -0.012, COL.teal, 'glow');
    for (const x of [-0.04, 0.04]) p.rbox(0.014, 0.056, 0.02, x, 0, 0, COL.saffron, 'matte', 0.003);
  });
  const roll = make('roll', (p) => {
    p.cyl(0.026, 0.026, 0.038, 0, 0, 0, COL.bandage, 'matte', 'x', 16);
    p.cyl(0.009, 0.009, 0.04, 0, 0, 0, COL.navy, 'metal', 'x', 10);
    p.cyl(0.0265, 0.0265, 0.006, 0.01, 0, 0, COL.saffron, 'matte', 'x', 16);
  });
  const wrap = make('wrap', (p) => {
    // Unit length along -Z so scale.z grows it up the forearm.
    p.cyl(0.049, 0.049, 1, 0, 0, -0.5, COL.bandage, 'matte', 'z', 14, true);
  });
  const portGlow = new MeshBasicMaterial({ color: COL.teal, toneMapped: false });
  const port = make('port', (p) => {
    p.rbox(0.042, 0.018, 0.05, 0, 0.055, -0.15, COL.navy, 'metal', 0.004);
    p.torus(0.014, 0.0035, 0, 0.066, -0.15, '#ffffff', 'glow', 'y', 20);
  }, { ...mats, glow: portGlow });
  const frag = make('frag', (p) => {
    p.gem(0.033, 1, 0, 0, 0, COL.navy, 'metal');
    p.torus(0.0325, 0.0042, 0, 0, 0, COL.saffron, 'matte', 'y', 24);
    p.cyl(0.012, 0.012, 0.016, 0, 0.034, 0, COL.steelLight, 'metal', 'y', 10);
    p.box(0.007, 0.034, 0.01, 0.016, 0.022, 0, COL.steel, 'metal', { rz: -0.5 });
    p.torus(0.009, 0.0016, -0.012, 0.047, 0, COL.steelLight, 'metal', 'z', 14);
    p.sphere(0.0055, 0, 0.0, 0.0335, COL.amber, 'glow', 8);
  });
  const cloud = make('cloud', (p) => {
    p.cyl(0.027, 0.027, 0.086, 0, 0, 0, COL.ceramic, 'matte', 'y', 14);
    for (const y of [-0.026, 0.026]) p.cyl(0.0282, 0.0282, 0.009, 0, y, 0, COL.teal, 'glow', 'y', 14);
    p.cyl(0.0285, 0.0285, 0.012, 0, -0.046, 0, COL.navy, 'metal', 'y', 14);
    p.cyl(0.014, 0.019, 0.02, 0, 0.052, 0, COL.navy, 'metal', 'y', 10);
    p.box(0.007, 0.05, 0.008, 0.026, 0.028, 0, COL.steelLight, 'metal', { rz: -0.14 });
  });
  const paddleGlow = new MeshBasicMaterial({ color: COL.teal, toneMapped: false });
  const paddle = (name: string) => {
    const g = make(name, (p) => {
      p.rbox(0.086, 0.028, 0.07, 0, -0.03, 0, COL.ceramic, 'matte', 0.01);
      p.rbox(0.092, 0.012, 0.076, 0, -0.042, 0, COL.navy, 'metal', 0.004);
      p.box(0.07, 0.004, 0.056, 0, -0.0495, 0, '#ffffff', 'glow');
      p.rbox(0.026, 0.03, 0.072, 0, 0, 0, COL.polymer, 'matte', 0.008);
      p.box(0.05, 0.004, 0.008, 0, -0.0145, 0.028, '#ffffff', 'glow');
    }, { ...mats, glow: paddleGlow });
    return g;
  };
  const trolley = make('trolley', (p) => {
    p.cyl(0.0125, 0.0125, 0.12, 0, 0, 0, COL.polymer, 'matte', 'x', 12);
    for (const x of [-0.052, 0.052]) p.rbox(0.012, 0.085, 0.03, x, 0.032, 0, COL.navy, 'metal', 0.004);
    p.rbox(0.12, 0.022, 0.038, 0, 0.078, 0, COL.saffron, 'matte', 0.006);
    for (const x of [-0.028, 0.028]) {
      p.torus(0.02, 0.007, x, 0.106, 0, COL.steel, 'metal', 'x', 18);
      p.cyl(0.006, 0.006, 0.02, x, 0.106, 0, COL.steelLight, 'metal', 'x', 8);
    }
    p.box(0.014, 0.01, 0.012, 0, 0.07, 0.024, COL.teal, 'glow');
  });
  const shell = make('shell', (p) => {
    p.cyl(0.0095, 0.0095, 0.038, 0, 0, -0.006, COL.shell, 'matte', 'z', 10);
    p.cyl(0.0102, 0.0102, 0.012, 0, 0, 0.018, COL.brass, 'metal', 'z', 10);
  });
  return { cell, pack, roll, wrap, port, portGlow, frag, cloud, paddleL: paddle('paddleL'), paddleR: paddle('paddleR'), paddleGlow, trolley, shell };
}

// ---------------------------------------------------------------- downed guard barrier

const SEGMENTS = 5;
/** Panels drop out from the edges inward as the guard pool drains. */
const DROP_ORDER = [0, 4, 1, 3, 2];

export class GuardShield {
  readonly group = new Group();
  private readonly panels: Group[] = [];
  private readonly texture = softTexture(128, 128, (u, v) => {
    // Hexagonal lattice lines.
    const x = u * 6;
    const y = v * 3.46;
    const ax = (((x % 1.5) + 1.5) % 1.5) - 0.75;
    const ay = (((y % 0.866) + 0.866) % 0.866) - 0.433;
    const bx = ((((x + 0.75) % 1.5) + 1.5) % 1.5) - 0.75;
    const by = ((((y + 0.433) % 0.866) + 0.866) % 0.866) - 0.433;
    const hex = (hx: number, hy: number) => Math.max(Math.abs(hx) * 0.866 + Math.abs(hy) * 0.5, Math.abs(hy));
    const d = Math.min(hex(ax, ay), hex(bx, by));
    return d > 0.37 ? 0.85 : 0.14;
  });
  private readonly fill = new MeshBasicMaterial({ color: COL.teal, map: this.texture, transparent: true, depthWrite: false, side: DoubleSide, opacity: 0.3, toneMapped: false });
  private readonly edge = new MeshBasicMaterial({ color: '#b8fff0', transparent: true, depthWrite: false, side: DoubleSide, opacity: 0.8, toneMapped: false });

  constructor() {
    const radius = 0.62;
    const span = 1.3;
    const gap = 0.012;
    for (let i = 0; i < SEGMENTS; i++) {
      const start = Math.PI - span / 2 + (i * span) / SEGMENTS + gap;
      const len = span / SEGMENTS - gap * 2;
      const panel = new Group();
      const body = new Mesh(new CylinderGeometry(radius, radius, 0.3, 6, 1, true, start, len), this.fill);
      body.position.y = -0.22;
      const top = new Mesh(new CylinderGeometry(radius, radius, 0.006, 6, 1, true, start, len), this.edge);
      top.position.y = -0.067;
      const base = top.clone();
      base.position.y = -0.373;
      panel.add(body, top, base);
      panel.renderOrder = 4;
      this.panels.push(panel);
      this.group.add(panel);
    }
    this.group.visible = false;
  }

  /** `raise` 0..1 unfolds the barrier, `pool` is the remaining fraction, `flash` marks a recent hit. */
  update(raise: number, pool: number, flash: number): void {
    this.group.visible = raise > 0.02;
    if (!this.group.visible) return;
    const lit = Math.ceil(Math.max(0, pool) * SEGMENTS - 0.02);
    for (let i = 0; i < SEGMENTS; i++) this.panels[DROP_ORDER[i]!]!.visible = i >= SEGMENTS - lit;
    this.group.scale.set(1, 0.4 + 0.6 * raise, 1);
    this.group.position.y = -0.18 * (1 - raise);
    this.fill.opacity = (0.26 + flash * 0.5) * raise;
    this.edge.opacity = (0.75 + flash * 0.25) * raise;
    this.fill.color.set(pool < 0.35 ? COL.amber : COL.teal);
  }

  dispose(): void {
    this.texture.dispose();
    this.fill.dispose();
    this.edge.dispose();
    this.group.traverse((o) => {
      if (o instanceof Mesh) (o.geometry as BufferGeometry).dispose();
    });
  }
}

// ---------------------------------------------------------------- ability glow

export class CastGlow {
  readonly group = new Group();
  private readonly texture = softTexture(64, 64, (u, v) => {
    const r = Math.hypot(u - 0.5, v - 0.5) * 2;
    return Math.max(0, 1 - r) ** 1.6;
  });
  private readonly material = additiveMaterial(this.texture);
  private readonly ringMaterial = new MeshBasicMaterial({ transparent: true, depthWrite: false, side: DoubleSide, toneMapped: false });
  private readonly core: Mesh;
  private readonly ring: Mesh;

  constructor() {
    this.core = new Mesh(new PlaneGeometry(1, 1), this.material);
    this.ring = new Mesh(new RingGeometry(0.86, 1, 40), this.ringMaterial);
    this.core.renderOrder = 6;
    this.ring.renderOrder = 6;
    this.group.add(this.core, this.ring);
    this.group.visible = false;
  }

  /** charge 0..1 is the glow in the palm, burst 0..1 the expanding ring. */
  update(color: string, charge: number, burst: number): void {
    this.group.visible = charge > 0.01 || (burst > 0 && burst < 1);
    if (!this.group.visible) return;
    this.material.color.set(color);
    this.ringMaterial.color.set(color);
    this.core.scale.setScalar(0.04 + charge * 0.09);
    this.material.opacity = Math.min(1, charge * 1.2);
    this.ring.visible = burst > 0 && burst < 1;
    this.ring.scale.setScalar(0.02 + burst * 0.11);
    this.ringMaterial.opacity = (1 - burst) * 0.9;
  }

  dispose(): void {
    this.texture.dispose();
    this.material.dispose();
    this.ringMaterial.dispose();
    this.core.geometry.dispose();
    this.ring.geometry.dispose();
  }
}

// ---------------------------------------------------------------- marksman scope view

export const SCOPE_DISTANCE = 0.2;

/** Full-screen sight picture for the tube scope, sized from the aiming field of view. */
export class ScopeView {
  readonly group = new Group();
  private readonly materials: { material: MeshBasicMaterial; opacity: number }[] = [];

  constructor(fov: number) {
    const half = SCOPE_DISTANCE * Math.tan((fov * Math.PI) / 360);
    const r = half * 0.82;
    const mat = (color: string, opacity: number, vertexColors = false): MeshBasicMaterial => {
      const material = new MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false, toneMapped: false, vertexColors });
      this.materials.push({ material, opacity });
      return material;
    };
    const add = (geo: BufferGeometry, material: Material, x: number, y: number, order: number) => {
      const m = new Mesh(geo, material);
      m.position.set(x, y, 0);
      m.renderOrder = order;
      this.group.add(m);
    };
    // Surround, soft shadow inside the tube and the rim.
    add(new RingGeometry(r, 3, 72, 1), mat('#06090f', 0.965), 0, 0, 20);
    const shade = new RingGeometry(r * 0.76, r, 72, 4);
    const pos = shade.getAttribute('position');
    const rgba = new Float32Array(pos.count * 4);
    for (let i = 0; i < pos.count; i++) {
      const k = (Math.hypot(pos.getX(i), pos.getY(i)) - r * 0.76) / (r * 0.24);
      rgba.set([1, 1, 1, Math.max(0, Math.min(1, k)) ** 2], i * 4);
    }
    shade.setAttribute('color', new BufferAttribute(rgba, 4));
    add(shade, mat('#06090f', 0.9, true), 0, 0, 21);
    add(new RingGeometry(r, r * 1.035, 72), mat('#2b3650', 1), 0, 0, 22);
    add(new RingGeometry(r * 1.06, r * 1.075, 72), mat('#f2a23a', 0.55), 0, 0, 22);
    // Reticle: heavy posts, fine cross, holdover ticks and a red dot.
    const ink = mat('#0b0e14', 0.95);
    const line = (w: number, h: number, x: number, y: number) => add(new PlaneGeometry(w, h), ink, x, y, 23);
    for (const s of [-1, 1]) line(r * 0.56, r * 0.022, s * r * 0.72, 0);
    line(r * 0.022, r * 0.56, 0, -r * 0.72);
    for (const s of [-1, 1]) line(r * 0.4, r * 0.0055, s * r * 0.24, 0);
    line(r * 0.0055, r * 0.4, 0, -r * 0.24);
    line(r * 0.0055, r * 0.3, 0, r * 0.19);
    for (let i = 1; i <= 3; i++) line(r * (0.07 - i * 0.012), r * 0.0055, 0, -r * 0.085 * i);
    for (const s of [-1, 1]) for (let i = 1; i <= 2; i++) line(r * 0.0055, r * 0.03, s * r * 0.12 * i, 0);
    add(new CircleGeometry(r * 0.0085, 16), mat('#ff4a38', 1), 0, 0, 24);
    this.group.position.z = -SCOPE_DISTANCE;
    this.group.visible = false;
  }

  setOpacity(k: number): void {
    this.group.visible = k > 0.001;
    for (const m of this.materials) m.material.opacity = m.opacity * k;
  }

  dispose(): void {
    for (const m of this.materials) m.material.dispose();
    this.group.traverse((o) => {
      if (o instanceof Mesh) (o.geometry as BufferGeometry).dispose();
    });
  }
}
