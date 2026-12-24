/**
 * Deployed specialist devices and the local player's placement guides: Dry Dock spindle, Echo Yard
 * sensors and their footprints, Trip Thread, Crosswind gust lane, tow tether, ability ghosts,
 * the throw arc and the Skiff and Spool passive markers.
 */
import {
  AdditiveBlending, BoxGeometry, CircleGeometry, CylinderGeometry, DoubleSide, DynamicDrawUsage, Group, InstancedMesh,
  Matrix4, Mesh, MeshBasicMaterial, OctahedronGeometry, PlaneGeometry, Quaternion, RingGeometry, ShaderMaterial,
  Vector3, Color,
} from 'three';
import type { BufferGeometry, Material } from 'three';
import { ABILITY } from '../config/abilities';
import { DT } from '../config/game';
import { squadStyle } from '../config/teams';
import { CLOUD, FRAG } from '../config/tuning';
import type { Vec3 } from '../core/math';
import { clamp, forwardFromAngles } from '../core/math';
import { abilityPreview } from '../sim/abilities/preview';
import { predictLanding, safeReviveSpots } from '../sim/abilities';
import type { Actor, Device } from '../sim/types';
import { GUST_LENGTH, GUST_RADIUS } from '../sim/wake';
import { Flag } from '../world/brush';
import type { FrameContext } from './context';
import { GeoBuilder, lin } from './geometry';
import { PATTERN } from './ribbons';
import type { RibbonStyle, Ribbons } from './ribbons';
import { Shape } from './particles';
import type { ParticlePool } from './particles';
import type { TextureLibrary } from './textures';

const p = (x: number, y: number, z: number) => ({ x, y, z });
const BAD = '#ff5a45';
/** Opacity of a live sensor's range marker, and the seconds its idle pulse takes to reach it. */
const SENSOR_EDGE = 0.22;
const SENSOR_SWEEP = 2.2;

interface DeviceView {
  group: Group;
  spinner: Mesh | null;
  ring: Mesh | null;
  ringMaterial: MeshBasicMaterial | null;
  /** A sensor's pulse, running out to its range marker. */
  sweep: Mesh | null;
  sweepMaterial: MeshBasicMaterial | null;
  filament: Mesh | null;
  born: number;
  seen: boolean;
  /** Render time of the last sensor detection, for its pulse. */
  pulseAt: number;
}

// ---------------------------------------------------------------- models (origin at device.pos)

function spindleBase(color: string): [BufferGeometry, BufferGeometry] {
  const g = new GeoBuilder();
  const navy = lin('#27395c');
  const ceramic = lin('#e6e0d3');
  const c = lin(color);
  const ground = -0.5;
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    g.cylinder(p(Math.cos(a) * 0.42, ground, Math.sin(a) * 0.42), p(Math.cos(a) * 0.06, -0.08, Math.sin(a) * 0.06), 0.03, 0.045, 6, navy);
    g.box(Math.cos(a) * 0.43, ground + 0.025, Math.sin(a) * 0.43, 0.12, 0.05, 0.12, ceramic);
  }
  g.cylinder(p(0, -0.2, 0), p(0, 0.45, 0), 0.075, 0.05, 8, ceramic);
  g.cylinder(p(0, -0.03, 0), p(0, 0.09, 0), 0.14, 0.14, 12, navy);
  g.cylinder(p(0, 0.09, 0), p(0, 0.13, 0), 0.142, 0.142, 12, c, 0.9);
  g.ellipsoid(0, 0.5, 0, 0.075, 0.085, 0.075, c, 1, 10, 6);
  const rotor = new GeoBuilder();
  rotor.cylinder(p(0, 0, 0), p(0, 0.06, 0), 0.08, 0.08, 8, navy);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const tip = p(Math.cos(a) * 0.5, 0.03, Math.sin(a) * 0.5);
    rotor.cylinder(p(0, 0.03, 0), tip, 0.018, 0.012, 5, navy);
    const b = a + 0.55;
    const corner = p(Math.cos(b) * 0.4, 0.03, Math.sin(b) * 0.4);
    const inner = p(Math.cos(b) * 0.14, 0.03, Math.sin(b) * 0.14);
    rotor.quad(p(Math.cos(a) * 0.14, 0.03, Math.sin(a) * 0.14), tip, corner, inner, lin('#f4a235'), 0.25);
    rotor.quad(inner, corner, tip, p(Math.cos(a) * 0.14, 0.03, Math.sin(a) * 0.14), lin('#f4a235'), 0.25);
    rotor.box(tip.x, tip.y, tip.z, 0.05, 0.05, 0.05, c, 1);
  }
  return [g.build({ glow: true }), rotor.build({ glow: true })];
}

function sensorModel(color: string): BufferGeometry {
  const g = new GeoBuilder();
  const navy = lin('#27395c');
  const c = lin(color);
  const ground = -0.25;
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.4;
    g.cylinder(p(Math.cos(a) * 0.24, ground, Math.sin(a) * 0.24), p(0, 0.02, 0), 0.018, 0.03, 5, navy);
  }
  g.cylinder(p(0, -0.02, 0), p(0, 0.1, 0), 0.085, 0.085, 10, lin('#e6e0d3'));
  g.ellipsoid(0, 0.1, 0, 0.085, 0.07, 0.085, navy, 0, 10, 4, 'top');
  g.cylinder(p(0, 0.02, 0), p(0, 0.055, 0), 0.09, 0.09, 12, c, 1);
  g.cylinder(p(0, 0.16, 0), p(0, 0.5, 0), 0.007, 0.004, 4, navy);
  g.ellipsoid(0, 0.52, 0, 0.03, 0.03, 0.03, c, 1, 8, 5);
  return g.build({ glow: true });
}

/** A sensor's listening head: two vanes on a bar, turning about the antenna. */
function sensorEars(color: string): BufferGeometry {
  const g = new GeoBuilder();
  const c = lin(color);
  g.cylinder(p(-0.15, 0, 0), p(0.15, 0, 0), 0.007, 0.007, 4, lin('#27395c'));
  for (const side of [-1, 1]) {
    // Swept back a little, and wound both ways so each vane shows from either face.
    const x = side * 0.15;
    const back = x + side * 0.035;
    g.quad(p(x, -0.06, -0.045), p(x, 0.06, -0.045), p(back, 0.06, 0.045), p(back, -0.06, 0.045), c, 0.9);
    g.quad(p(back, -0.06, 0.045), p(back, 0.06, 0.045), p(x, 0.06, -0.045), p(x, -0.06, -0.045), c, 0.9);
  }
  return g.build({ glow: true });
}

function stakeModel(color: string): BufferGeometry {
  const g = new GeoBuilder();
  const c = lin(color);
  g.cylinder(p(0, -0.5, 0), p(0, 0.02, 0), 0.028, 0.022, 6, lin('#39465c'));
  g.cylinder(p(0, -0.5, 0), p(0, -0.46, 0), 0.08, 0.07, 8, lin('#27395c'));
  g.ellipsoid(0, 0.035, 0, 0.034, 0.042, 0.034, c, 1, 8, 5);
  return g.build({ glow: true });
}

function postModel(color: string): BufferGeometry {
  const g = new GeoBuilder();
  const c = lin(color);
  const navy = lin('#27395c');
  g.cylinder(p(0, 0, 0), p(0, 1.15, 0), 0.05, 0.035, 8, navy);
  g.cylinder(p(0, 0, 0), p(0, 0.07, 0), 0.19, 0.16, 10, lin('#e6e0d3'));
  g.ellipsoid(0, 1.2, 0, 0.065, 0.08, 0.065, c, 1, 8, 6);
  g.extrude([[0, 0.55], [0.34, 0.8], [0, 1.05]], -0.012, 0.012, lin('#f4a235'), 0.3);
  return g.build({ glow: true });
}

/** A soft-edged ground circle of unit radius. */
function ringGeometry(inner: number): BufferGeometry {
  return new RingGeometry(inner, 1, 56).rotateX(-Math.PI / 2);
}

function threadMaterial(time: { value: number }): ShaderMaterial {
  const m = new ShaderMaterial({
    uniforms: { uColor: { value: new Color('#ffffff') }, uStrength: { value: 1 } },
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 vPos;
      void main() {
        vPos = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uStrength;
      uniform float uTime;
      varying vec3 vPos;
      void main() {
        float glint = smoothstep(0.75, 1.0, sin((vPos.x + vPos.z) * 9.0 - uTime * 6.0));
        gl_FragColor = vec4(mix(uColor, vec3(1.0), glint * 0.8), uStrength * (0.55 + glint * 0.45));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  m.uniforms.uTime = time;
  return m;
}

const DOTS = 90;
const PRINTS = 64;

export class Devices {
  readonly group = new Group();
  private readonly views = new Map<number, DeviceView>();
  private readonly geometries = new Map<string, BufferGeometry[]>();
  private readonly ringGeo = ringGeometry(0.94);
  private readonly edgeGeo = ringGeometry(0.975);
  private readonly discGeo = new CircleGeometry(1, 40).rotateX(-Math.PI / 2);
  private readonly filamentGeo = new BoxGeometry(1, 0.014, 0.014);
  private readonly tubeGeo = new CylinderGeometry(1, 1, 1, 6, 1, true);
  private readonly threadMaterials: ShaderMaterial[] = [];
  private readonly prints: InstancedMesh;
  private readonly printGeo = new PlaneGeometry(0.22, 0.34).rotateX(-Math.PI / 2);
  private readonly printMaterial: MeshBasicMaterial;
  private readonly dots: InstancedMesh;
  private readonly dotGeo = new OctahedronGeometry(0.035);
  private readonly dotMaterial = new MeshBasicMaterial({ transparent: true, opacity: 0.85, depthWrite: false });
  private readonly guideRings: { mesh: Mesh; material: MeshBasicMaterial }[] = [];
  private readonly guideLines: { mesh: Mesh; material: MeshBasicMaterial }[] = [];
  private usedRings = 0;
  private usedLines = 0;
  private usedDots = 0;
  private safeAt = -1;
  private safeSpots: Vec3[] = [];
  private landing: Vec3 | null = null;
  private landingAt = -1;
  private readonly gustStyle: RibbonStyle = {
    color: lin('#ffffff'), pattern: 0, alpha: 1, tailCut: -2, halfWidth: 1, lift: 0.05, air: false,
  };
  private readonly lane = new Float32Array(6);
  private streakClock = 0;
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly a = new Vector3();
  private readonly b = new Vector3();
  private readonly s = new Vector3(1, 1, 1);

  constructor(
    private readonly trim: Material, textures: TextureLibrary, private readonly time: { value: number },
    private readonly ribbons: Ribbons, private readonly motes: ParticlePool,
  ) {
    this.printMaterial = new MeshBasicMaterial({
      map: textures.get('footprint'), transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    });
    this.prints = new InstancedMesh(this.printGeo, this.printMaterial, PRINTS);
    this.prints.instanceMatrix.setUsage(DynamicDrawUsage);
    this.prints.frustumCulled = false;
    this.prints.setColorAt(0, new Color());
    this.prints.count = 0;
    this.dots = new InstancedMesh(this.dotGeo, this.dotMaterial, DOTS);
    this.dots.instanceMatrix.setUsage(DynamicDrawUsage);
    this.dots.frustumCulled = false;
    this.dots.count = 0;
    this.dots.renderOrder = 6;
    this.group.add(this.prints, this.dots);
  }

  reset(): void {
    for (const v of this.views.values()) this.drop(v);
    this.views.clear();
    this.safeSpots = [];
    this.safeAt = -1;
    this.landing = null;
    this.landingAt = -1;
  }

  private drop(v: DeviceView): void {
    this.group.remove(v.group);
    v.ringMaterial?.dispose();
    v.sweepMaterial?.dispose();
    if (v.filament) {
      const m = v.filament.material as ShaderMaterial;
      this.threadMaterials.splice(this.threadMaterials.indexOf(m), 1);
      m.dispose();
    }
  }

  private model(key: string, make: () => BufferGeometry[]): BufferGeometry[] {
    let g = this.geometries.get(key);
    if (!g) this.geometries.set(key, (g = make()));
    return g;
  }

  private create(d: Device, color: string, mine: boolean, time: number): DeviceView {
    const group = new Group();
    group.position.set(d.pos.x, d.pos.y, d.pos.z);
    const v: DeviceView = {
      group, spinner: null, ring: null, ringMaterial: null, sweep: null, sweepMaterial: null, filament: null,
      born: time, seen: true, pulseAt: -10,
    };
    const addMesh = (geometry: BufferGeometry, parent: Group = group): Mesh => {
      const mesh = new Mesh(geometry, this.trim);
      mesh.castShadow = true;
      parent.add(mesh);
      return mesh;
    };
    /** A flat ring on the ground, depth tested: walls hide it like anything else. */
    const ringMesh = (radius: number, y: number, opacity: number, geometry = this.ringGeo): [Mesh, MeshBasicMaterial] => {
      const material = new MeshBasicMaterial({
        color, transparent: true, opacity, depthWrite: false, side: DoubleSide, polygonOffset: true,
        polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      });
      const mesh = new Mesh(geometry, material);
      mesh.position.y = y;
      mesh.scale.set(radius, 1, radius);
      mesh.renderOrder = 2;
      group.add(mesh);
      return [mesh, material];
    };
    const addRing = (radius: number, y: number, opacity: number, geometry?: BufferGeometry): void => {
      [v.ring, v.ringMaterial] = ringMesh(radius, y, opacity, geometry);
    };
    if (d.kind === 'spindle') {
      const [base, rotor] = this.model(`spindle:${color}`, () => spindleBase(color));
      addMesh(base!);
      v.spinner = addMesh(rotor!);
      v.spinner.position.y = 0.3;
      addRing(ABILITY.spindleRadius, -0.47, 0.6);
    } else if (d.kind === 'sensor') {
      addMesh(this.model(`sensor:${color}`, () => [sensorModel(color)])[0]!);
      v.spinner = addMesh(this.model(`ears:${color}`, () => [sensorEars(color)])[0]!);
      v.spinner.position.y = 0.38;
      addRing(ABILITY.sensorRadius, -0.22, SENSOR_EDGE, this.edgeGeo);
      [v.sweep, v.sweepMaterial] = ringMesh(ABILITY.sensorRadius, -0.215, 0);
    } else if (d.kind === 'thread') {
      const stake = this.model(`stake:${color}`, () => [stakeModel(color)])[0]!;
      addMesh(stake);
      if (d.end) {
        const other = addMesh(stake);
        other.position.set(d.end.x - d.pos.x, d.end.y - d.pos.y, d.end.z - d.pos.z);
        const material = threadMaterial(this.time);
        (material.uniforms.uColor!.value as Color).set(color);
        material.uniforms.uStrength!.value = mine ? 0.95 : 0.6;
        this.threadMaterials.push(material);
        v.filament = new Mesh(this.filamentGeo, material);
        v.filament.position.set((d.end.x - d.pos.x) / 2, (d.end.y - d.pos.y) / 2, (d.end.z - d.pos.z) / 2);
        const len = Math.hypot(d.end.x - d.pos.x, d.end.y - d.pos.y, d.end.z - d.pos.z);
        v.filament.scale.x = len;
        v.filament.quaternion.setFromUnitVectors(this.a.set(1, 0, 0), this.b.set(d.end.x - d.pos.x, d.end.y - d.pos.y, d.end.z - d.pos.z).normalize());
        group.add(v.filament);
      }
    } else {
      const post = this.model(`post:${color}`, () => [postModel(color)])[0]!;
      const dir = d.dir ?? { x: 0, y: 0, z: -1 };
      for (const side of [-1, 1]) {
        const mesh = addMesh(post);
        mesh.position.set(-dir.z * GUST_RADIUS * side, 0, dir.x * GUST_RADIUS * side);
        mesh.rotation.y = Math.atan2(-dir.z, dir.x);
      }
    }
    this.group.add(group);
    return v;
  }

  /** A sensor heard something. */
  pulse(device: number, time: number): void {
    const v = this.views.get(device);
    if (v) v.pulseAt = time;
  }

  // ------------------------------------------------------------ guides

  private ring(x: number, y: number, z: number, radius: number, color: string, opacity: number, filled = false): void {
    let r = this.guideRings[this.usedRings];
    if (!r) {
      const material = new MeshBasicMaterial({
        transparent: true, depthWrite: false, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -3,
        polygonOffsetUnits: -6,
      });
      const mesh = new Mesh(this.ringGeo, material);
      mesh.renderOrder = 3;
      r = { mesh, material };
      this.guideRings.push(r);
      this.group.add(mesh);
    }
    this.usedRings++;
    r.mesh.geometry = filled ? this.discGeo : this.ringGeo;
    r.mesh.position.set(x, y + 0.03, z);
    r.mesh.scale.set(radius, 1, radius);
    r.material.color.set(color);
    r.material.opacity = opacity;
    r.mesh.visible = true;
  }

  private line(ax: number, ay: number, az: number, bx: number, by: number, bz: number, radius: number, color: string, opacity: number): void {
    let l = this.guideLines[this.usedLines];
    if (!l) {
      const material = new MeshBasicMaterial({ transparent: true, depthWrite: false });
      const mesh = new Mesh(this.tubeGeo, material);
      mesh.renderOrder = 6;
      l = { mesh, material };
      this.guideLines.push(l);
      this.group.add(mesh);
    }
    this.usedLines++;
    this.a.set(bx - ax, by - ay, bz - az);
    const len = this.a.length();
    l.mesh.position.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
    l.mesh.scale.set(radius, Math.max(0.001, len), radius);
    if (len > 1e-4) l.mesh.quaternion.setFromUnitVectors(this.b.set(0, 1, 0), this.a.divideScalar(len));
    l.material.color.set(color);
    l.material.opacity = opacity;
    l.mesh.visible = true;
  }

  private dot(x: number, y: number, z: number, size: number): void {
    if (this.usedDots >= DOTS) return;
    this.m.compose(this.a.set(x, y, z), this.q.identity(), this.s.set(size, size, size));
    this.dots.setMatrixAt(this.usedDots++, this.m);
  }

  /** The path a primed throwable would take, matching the simulation's flight. */
  private throwArc(ctx: FrameContext, me: Actor): void {
    const { sim } = ctx;
    const kind = me.throwable;
    const eye = { x: ctx.camera.position.x, y: ctx.camera.position.y, z: ctx.camera.position.z };
    const dir = forwardFromAngles(me.yaw, clamp(me.pitch + (kind === 'frag' ? FRAG.upBias : 0.15), -1.5, 1.5));
    const speed = kind === 'frag' ? FRAG.speed : CLOUD.speed;
    const gravity = kind === 'frag' ? FRAG.gravity : CLOUD.gravity;
    let pos = { x: eye.x + dir.x * 0.45, y: eye.y + dir.y * 0.45, z: eye.z + dir.z * 0.45 };
    if (!sim.world.lineClear(eye, pos, Flag.Shot)) pos = eye;
    let vx = dir.x * speed + me.vel.x * 0.4;
    let vy = dir.y * speed;
    let vz = dir.z * speed + me.vel.z * 0.4;
    const fuse = kind === 'frag' ? FRAG.fuse : CLOUD.deployDelay;
    const color = squadStyle(me.squad, ctx.viewerSquad).color;
    this.dotMaterial.color.set(kind === 'frag' ? '#ffb13d' : '#e6f6f4');
    const steps = Math.ceil(fuse / DT);
    let resting = false;
    let since = 0;
    for (let i = 0; i < steps && !resting; i++) {
      vy -= gravity * DT;
      const to = { x: pos.x + vx * DT, y: pos.y + vy * DT, z: pos.z + vz * DT };
      const hit = sim.world.trace(pos, to, 0.08, 0.08, Flag.Shot);
      if (hit.fraction >= 1) pos = to;
      else {
        pos = hit.point;
        const n = hit.normal;
        const vn = vx * n.x + vy * n.y + vz * n.z;
        vx = (vx - 2 * vn * n.x) * FRAG.bounce;
        vy = (vy - 2 * vn * n.y) * FRAG.bounce;
        vz = (vz - 2 * vn * n.z) * FRAG.bounce;
        if (n.y > 0.7) {
          vx *= FRAG.friction;
          vz *= FRAG.friction;
          if (Math.abs(vy) < 1.2 && Math.hypot(vx, vz) < 1) resting = true;
        }
      }
      since += Math.hypot(vx, vy, vz) * DT;
      if (since > 0.55 && i > 4) {
        since = 0;
        this.dot(pos.x, pos.y, pos.z, 1);
      }
    }
    const ground = sim.world.groundAt(pos.x, pos.y + 0.2, pos.z, 4);
    const y = ground ? ground.y : pos.y;
    this.ring(pos.x, y, pos.z, 0.35, color, 0.9);
    this.ring(pos.x, y, pos.z, kind === 'frag' ? FRAG.radius : CLOUD.radius, kind === 'frag' ? '#ff7a45' : '#dff4f2', 0.45);
    this.line(pos.x, y, pos.z, pos.x, y + 0.9, pos.z, 0.015, kind === 'frag' ? '#ffb13d' : '#e6f6f4', 0.8);
  }

  private guides(ctx: FrameContext, me: Actor): void {
    const { sim } = ctx;
    const color = squadStyle(me.squad, ctx.viewerSquad).color;
    const preview = abilityPreview(sim, me);
    if (preview) {
      const c = preview.valid ? color : BAD;
      const pts = preview.points;
      if (preview.kind === 'gust' && pts.length >= 2) {
        this.addLane(pts[0]!, pts[1]!, c, PATTERN.solid, 0.5);
        this.ring(pts[1]!.x, pts[1]!.y, pts[1]!.z, GUST_RADIUS, c, 0.7);
      } else if (preview.kind === 'spindle' && pts[0]) {
        const g = pts[0];
        this.ring(g.x, g.y, g.z, ABILITY.spindleRadius, c, 0.55);
        this.ring(g.x, g.y, g.z, 0.45, c, 0.5, true);
        this.line(g.x, g.y, g.z, g.x, g.y + 1, g.z, 0.02, c, 0.8);
      } else if (preview.kind === 'thread') {
        for (const q of pts) this.line(q.x, q.y - 0.5, q.z, q.x, q.y + 0.06, q.z, 0.025, c, 0.9);
        if (pts.length >= 2) this.line(pts[0]!.x, pts[0]!.y, pts[0]!.z, pts[1]!.x, pts[1]!.y, pts[1]!.z, 0.012, c, 0.85);
      } else if (preview.kind === 'yard') {
        for (const q of pts) {
          this.ring(q.x, q.y, q.z, 0.3, c, 0.8, true);
          this.ring(q.x, q.y, q.z, ABILITY.sensorRadius, c, 0.22);
          this.line(q.x, q.y, q.z, q.x, q.y + 0.75, q.z, 0.015, c, 0.8);
        }
      } else if (preview.kind === 'tow' && pts[0]) {
        const from = pts[0];
        const dest = pts[1] ?? from;
        this.ring(from.x, from.y, from.z, 0.55, c, 0.85);
        if (pts[1]) {
          this.ring(dest.x, dest.y, dest.z, 0.45, c, 0.6, true);
          for (let i = 0; i < 6; i++) {
            const t0 = i / 6;
            const t1 = (i + 0.6) / 6;
            this.line(
              from.x + (dest.x - from.x) * t0, from.y + 0.25, from.z + (dest.z - from.z) * t0,
              from.x + (dest.x - from.x) * t1, from.y + 0.25, from.z + (dest.z - from.z) * t1, 0.02, c, 0.85,
            );
          }
        }
      }
    }
    if (me.ability.preview === 'throwable') this.throwArc(ctx, me);
    if (me.specialist === 'skiff') {
      if (ctx.time - this.landingAt > 0.05 || ctx.time < this.landingAt) {
        this.landingAt = ctx.time;
        this.landing = predictLanding(sim, me);
      }
      const l = this.landing;
      if (l) {
        // Fainter while the jump is still only being lined up.
        const k = me.move.grounded ? 0.45 : 1;
        this.ring(l.x, l.y, l.z, 0.5, color, 0.75 * k);
        this.ring(l.x, l.y, l.z, 0.16, color, 0.55 * k, true);
      }
    } else if (me.specialist === 'spool') {
      if (ctx.time - this.safeAt > 0.3 || ctx.time < this.safeAt) {
        this.safeAt = ctx.time;
        this.safeSpots = [];
        for (const ally of sim.actors) {
          if (ally.squad !== me.squad || ally.id === me.id || ally.life !== 'downed') continue;
          if (Math.hypot(ally.pos.x - me.pos.x, ally.pos.z - me.pos.z) > 14) continue;
          this.safeSpots.push(...safeReviveSpots(sim, me, ally));
        }
      }
      for (const s of this.safeSpots) {
        this.ring(s.x, s.y, s.z, 0.22, '#9ff5da', 0.8);
        this.ring(s.x, s.y, s.z, 0.07, '#9ff5da', 0.8, true);
      }
    }
  }

  private addLane(a: Vec3, b: Vec3, color: string, pattern: number, alpha: number): void {
    this.lane[0] = a.x;
    this.lane[1] = a.y;
    this.lane[2] = a.z;
    this.lane[3] = b.x;
    this.lane[4] = b.y;
    this.lane[5] = b.z;
    this.ribbons.resample(this.lane, 2);
    const s = this.gustStyle;
    s.color = lin(color);
    s.pattern = pattern;
    s.alpha = alpha;
    s.tailCut = -2;
    s.halfWidth = GUST_RADIUS * 0.82;
    s.lift = 0.05;
    s.air = false;
    this.ribbons.add(s);
    s.halfWidth = GUST_RADIUS * 0.6;
    s.lift = 0.8;
    s.air = true;
    this.ribbons.add(s);
  }

  // ------------------------------------------------------------ per frame

  update(ctx: FrameContext): void {
    const { sim, time } = ctx;
    this.usedRings = 0;
    this.usedLines = 0;
    this.usedDots = 0;
    let prints = 0;
    this.streakClock += ctx.dt;
    const streak = this.streakClock > 0.04;
    if (streak) this.streakClock = 0;

    for (const v of this.views.values()) v.seen = false;
    for (const d of sim.devices) {
      const style = squadStyle(d.squad, ctx.viewerSquad);
      const mine = d.squad === ctx.viewerSquad;
      let v = this.views.get(d.id);
      if (!v) {
        v = this.create(d, style.color, mine, time);
        this.views.set(d.id, v);
      }
      v.seen = true;
      // Unfold on deployment.
      const grow = Math.min(1, (time - v.born) / 0.3);
      if (d.kind !== 'thread') v.group.scale.setScalar(0.3 + 0.7 * grow);
      if (d.kind === 'spindle') {
        v.spinner!.rotation.y = time * 2.6;
        v.ringMaterial!.opacity = 0.42 + Math.sin(time * 3) * 0.16;
        if (streak && ctx.quality.motes > 0 && ctx.dt > 0) {
          const a = Math.random() * Math.PI * 2;
          const r = Math.random() * ABILITY.spindleRadius;
          this.motes.spawn({
            x: d.pos.x + Math.cos(a) * r, y: d.pos.y - 0.4, z: d.pos.z + Math.sin(a) * r, vy: 0.9,
            color: lin(style.color), alpha: 0.6, life: 0.9, size: 0.06, size1: 0.01, shape: Shape.Glow,
          });
        }
      } else if (d.kind === 'sensor') {
        // Live for everyone to see: the head turns and the edge of its hearing is marked.
        v.spinner!.rotation.y = time * 3.2 + d.id;
        const strong = ctx.settings.access.highContrast ? 1.5 : 1;
        v.ringMaterial!.opacity = (SENSOR_EDGE + Math.sin(time * 4 + d.id) * 0.04) * strong;
        // A slow pulse runs out to that edge. Only the owner is told when something was heard,
        // by a quicker, brighter one.
        const heard = mine ? (time - v.pulseAt) / 0.8 : 1;
        const alert = heard >= 0 && heard < 1;
        const t = alert ? heard : ((time + d.id * 0.41) / SENSOR_SWEEP) % 1;
        const reach = ABILITY.sensorRadius * Math.max(0.02, t);
        v.sweep!.visible = alert || !ctx.settings.access.reducedMotion;
        v.sweep!.scale.set(reach, 1, reach);
        v.sweepMaterial!.opacity = (1 - t) * (alert ? 0.7 : 0.28) * strong;
        if (mine) {
          for (let i = 0; i < d.footprints.length && prints < PRINTS; i++) {
            const f = d.footprints[i]!;
            const age = sim.time - f.at;
            const fade = clamp(1 - age / ABILITY.footprintLife, 0, 1);
            if (fade <= 0) continue;
            const next = d.footprints[i + 1] ?? f;
            const prev = d.footprints[i - 1] ?? f;
            const yaw = Math.atan2(-(next.pos.x - prev.pos.x), -(next.pos.z - prev.pos.z));
            const side = i % 2 ? 0.12 : -0.12;
            this.q.setFromAxisAngle(this.a.set(0, 1, 0), yaw);
            this.b.set(side, 0.025, 0).applyQuaternion(this.q);
            this.a.set(f.pos.x + this.b.x, f.pos.y + this.b.y, f.pos.z + this.b.z);
            const size = 1.1 + (1 - fade) * 0.25;
            this.m.compose(this.a, this.q, this.s.set(size, size, size));
            this.prints.setMatrixAt(prints, this.m);
            this.prints.setColorAt(prints, this.printColor.set('#ffb13d').multiplyScalar(0.25 + fade * 1.1));
            prints++;
          }
        }
      } else if (d.kind === 'gust' && d.dir) {
        const end = d.end ?? { x: d.pos.x + d.dir.x * GUST_LENGTH, y: d.pos.y, z: d.pos.z + d.dir.z * GUST_LENGTH };
        const fade = Math.min(1, (d.until - ctx.simTime) / 0.6) * grow;
        this.addLane(d.pos, end, style.color, PATTERN[style.pattern], Math.max(0, fade));
        if (streak && ctx.settings.access.extraEffects && ctx.dt > 0) {
          const len = Math.hypot(end.x - d.pos.x, end.z - d.pos.z);
          const t = Math.random() * 0.8;
          const off = (Math.random() - 0.5) * GUST_RADIUS * 1.8;
          this.motes.spawn({
            x: d.pos.x + d.dir.x * len * t - d.dir.z * off, y: d.pos.y + 0.2 + Math.random() * 1.6, z: d.pos.z + d.dir.z * len * t + d.dir.x * off,
            vx: d.dir.x * 11, vz: d.dir.z * 11, color: lin(style.color), alpha: 0.75 * fade, life: 0.45, size: 0.07, shape: Shape.Spark,
          });
        }
      }
    }
    for (const [id, v] of this.views) {
      if (v.seen) continue;
      this.drop(v);
      this.views.delete(id);
    }

    // Tow tethers.
    for (const t of sim.actors) {
      const f = t.move.forced;
      if (!f || t.life === 'out') continue;
      const rigger = sim.actor(f.source);
      if (!rigger) continue;
      const ax = rigger.prevPos.x + (rigger.pos.x - rigger.prevPos.x) * ctx.alpha;
      const ay = rigger.prevPos.y + (rigger.pos.y - rigger.prevPos.y) * ctx.alpha + 1.15;
      const az = rigger.prevPos.z + (rigger.pos.z - rigger.prevPos.z) * ctx.alpha;
      const bx = t.prevPos.x + (t.pos.x - t.prevPos.x) * ctx.alpha;
      const by = t.prevPos.y + (t.pos.y - t.prevPos.y) * ctx.alpha + 0.45;
      const bz = t.prevPos.z + (t.pos.z - t.prevPos.z) * ctx.alpha;
      const ry = rigger.id === ctx.hiddenId ? ay - 0.25 : ay;
      this.line(ax, ry, az, bx, by, bz, 0.018, '#8ff3d2', 0.95);
    }

    const me = ctx.viewer;
    if (me && !ctx.spectating && me.life === 'alive' && me.id === ctx.hiddenId) this.guides(ctx, me);

    for (let i = this.usedRings; i < this.guideRings.length; i++) this.guideRings[i]!.mesh.visible = false;
    for (let i = this.usedLines; i < this.guideLines.length; i++) this.guideLines[i]!.mesh.visible = false;
    this.dots.count = this.usedDots;
    this.dots.visible = this.usedDots > 0;
    if (this.usedDots) this.dots.instanceMatrix.needsUpdate = true;
    this.prints.count = prints;
    this.prints.visible = prints > 0;
    if (prints) {
      this.prints.instanceMatrix.needsUpdate = true;
      this.prints.instanceColor!.needsUpdate = true;
    }
  }

  private readonly printColor = new Color();

  dispose(): void {
    this.reset();
    for (const list of this.geometries.values()) for (const g of list) g.dispose();
    this.geometries.clear();
    for (const r of this.guideRings) r.material.dispose();
    for (const l of this.guideLines) l.material.dispose();
    for (const g of [this.ringGeo, this.edgeGeo, this.discGeo, this.filamentGeo, this.tubeGeo, this.printGeo, this.dotGeo]) g.dispose();
    this.printMaterial.dispose();
    this.dotMaterial.dispose();
    this.prints.dispose();
    this.dots.dispose();
  }
}
