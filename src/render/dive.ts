/**
 * Dive dressing: speed streaks round the eye while falling (never with reduced motion) and short
 * squad-coloured trails behind everyone else in the air, so squads can see where others are heading.
 */
import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Group, InstancedBufferAttribute,
  InstancedBufferGeometry, Mesh, ShaderMaterial, Vector3,
} from 'three';
import { squadStyle } from '../config/teams';
import type { Actor } from '../sim/types';
import type { FrameContext } from './context';

const STREAKS = 56;
/** One for every contestant of the largest Trios match. */
const TRAILS = 60;
const POINTS = 16;
/** Seconds a trail point lasts, and between samples. */
const LIFE = 0.75;
const STEP = LIFE / (POINTS - 2);
/** Height above the feet a trail leaves from. */
const TRAIL_AT = 0.9;

interface Trail {
  /** Newest first: x, y, z, time. */
  points: number[][];
  color: Color;
  sampled: number;
}

function streakMesh(): { mesh: Mesh; material: ShaderMaterial } {
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(12), 3));
  geometry.setAttribute('corner', new BufferAttribute(new Float32Array([-1, 0, 1, 0, -1, 1, 1, 1]), 2));
  geometry.setIndex([0, 1, 2, 1, 3, 2]);
  const seed = new Float32Array(STREAKS * 3);
  for (let i = 0; i < STREAKS; i++) {
    // Evenly scattered without random numbers: angle, distance from the line of travel, phase.
    seed.set([(i * 2.39996) % (Math.PI * 2), 1.7 + ((i * 0.6180) % 1) * 4.6, (i * 0.7549) % 1], i * 3);
  }
  geometry.setAttribute('seed', new InstancedBufferAttribute(seed, 3));
  geometry.instanceCount = STREAKS;
  const material = new ShaderMaterial({
    uniforms: { uAxis: { value: new Vector3(0, -1, 0) }, uTravel: { value: 0 }, uLength: { value: 1 }, uOpacity: { value: 0 } },
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    vertexShader: /* glsl */ `
      uniform vec3 uAxis;
      uniform float uTravel;
      uniform float uLength;
      attribute vec2 corner;
      attribute vec3 seed;
      varying float vAlpha;
      void main() {
        vec3 u = normalize(cross(uAxis, abs(uAxis.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0)));
        vec3 v = cross(uAxis, u);
        // Metres ahead of the eye along the line of travel; streaks stream back past it.
        float ahead = mod(seed.z * 30.0 - uTravel, 30.0) - 10.0;
        vec3 p = cameraPosition + (u * cos(seed.x) + v * sin(seed.x)) * seed.y + uAxis * (ahead + corner.y * uLength);
        p += normalize(cross(uAxis, cameraPosition - p)) * corner.x * 0.013;
        vAlpha = smoothstep(-10.0, -4.0, ahead) * (1.0 - smoothstep(12.0, 20.0, ahead)) * (1.0 - corner.y * 0.75);
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying float vAlpha;
      void main() {
        // A cool grey reads against both the sky and the white salt.
        gl_FragColor = vec4(0.36, 0.5, 0.7, vAlpha * uOpacity);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 7;
  return { mesh, material };
}

export class DiveEffects {
  readonly group = new Group();
  private readonly streaks = streakMesh();
  private readonly trailGeometry = new BufferGeometry();
  private readonly trailMaterial: ShaderMaterial;
  private readonly trail: Mesh;
  private readonly position = new BufferAttribute(new Float32Array(TRAILS * POINTS * 6), 3).setUsage(DynamicDrawUsage);
  private readonly tangent = new BufferAttribute(new Float32Array(TRAILS * POINTS * 6), 3).setUsage(DynamicDrawUsage);
  private readonly rgba = new BufferAttribute(new Float32Array(TRAILS * POINTS * 8), 4).setUsage(DynamicDrawUsage);
  private readonly trails = new Map<number, Trail>();
  private readonly head = [0, 0, 0, 0];
  private intensity = 0;

  constructor() {
    const side = new Float32Array(TRAILS * POINTS * 2);
    const index: number[] = [];
    for (let t = 0; t < TRAILS; t++) {
      for (let i = 0; i < POINTS; i++) {
        const v = (t * POINTS + i) * 2;
        side.set([-1, 1], v);
        if (i < POINTS - 1) index.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
      }
    }
    this.trailGeometry.setAttribute('position', this.position);
    this.trailGeometry.setAttribute('tangent', this.tangent);
    this.trailGeometry.setAttribute('rgba', this.rgba);
    this.trailGeometry.setAttribute('side', new BufferAttribute(side, 1));
    this.trailGeometry.setIndex(index);
    this.trailMaterial = new ShaderMaterial({
      uniforms: { uPixel: { value: 0.002 } },
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      vertexShader: /* glsl */ `
        uniform float uPixel;
        attribute vec3 tangent;
        attribute vec4 rgba;
        attribute float side;
        varying vec4 vColor;
        void main() {
          vec3 toCamera = cameraPosition - position;
          vec3 across = cross(tangent, toCamera);
          float len = length(across);
          across = len > 0.0001 ? across / len : vec3(1.0, 0.0, 0.0);
          float range = length(toCamera);
          float width = max(0.12, range * uPixel * 2.6) * (0.35 + 0.65 * rgba.a);
          // Thin out close to the eye so a squadmate's trail never becomes a banner across the view.
          vColor = vec4(rgba.rgb, rgba.a * smoothstep(3.0, 16.0, range));
          gl_Position = projectionMatrix * viewMatrix * vec4(position + across * side * 0.5 * width, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec4 vColor;
        void main() {
          gl_FragColor = vec4(vColor.rgb, vColor.a * 0.75);
          #include <colorspace_fragment>
        }`,
    });
    this.trail = new Mesh(this.trailGeometry, this.trailMaterial);
    this.trail.frustumCulled = false;
    this.trail.renderOrder = 6;
    this.group.add(this.trail, this.streaks.mesh);
    this.reset();
  }

  reset(): void {
    this.trails.clear();
    this.intensity = 0;
    this.streaks.mesh.visible = false;
    this.trail.visible = false;
  }

  update(ctx: FrameContext): void {
    this.updateStreaks(ctx);
    this.updateTrails(ctx);
  }

  private updateStreaks(ctx: FrameContext): void {
    const { viewer, dt, settings } = ctx;
    const falling = viewer?.dive?.phase === 'fall' && !settings.access.reducedMotion;
    const speed = falling ? Math.hypot(viewer.vel.x, viewer.vel.y, viewer.vel.z) : 0;
    const want = Math.max(0, Math.min(1, (speed - 13) / 16));
    this.intensity += (want - this.intensity) * (1 - Math.exp(-dt * 5));
    const mesh = this.streaks.mesh;
    mesh.visible = !!viewer && this.intensity > 0.02 && !settings.access.reducedMotion;
    if (!mesh.visible || !viewer) return;
    const u = this.streaks.material.uniforms;
    if (speed > 1) (u.uAxis!.value as Vector3).set(viewer.vel.x, viewer.vel.y, viewer.vel.z).normalize();
    u.uTravel!.value = (u.uTravel!.value + Math.max(speed, 14) * dt * 1.3) % 30;
    u.uLength!.value = 0.5 + this.intensity * 1.6;
    u.uOpacity!.value = this.intensity * 0.65;
  }

  private updateTrails(ctx: FrameContext): void {
    const { sim, simTime, camera, homeSquad, alpha } = ctx;
    for (const a of sim.actors) {
      if (a.dive?.phase !== 'fall' || a.id === ctx.hiddenId) continue;
      let t = this.trails.get(a.id);
      if (!t) this.trails.set(a.id, (t = { points: [], color: new Color(), sampled: -1 }));
      t.color.set(squadStyle(a.squad, homeSquad).color);
    }

    let slot = 0;
    for (const [id, t] of this.trails) {
      const a = sim.actor(id);
      const diving = a?.dive?.phase === 'fall' && id !== ctx.hiddenId;
      // A trail jumping (a return, a new round) is dropped rather than stretched across the sky.
      if (a && t.points[0] && Math.hypot(a.pos.x - t.points[0][0]!, a.pos.z - t.points[0][2]!) > 12) t.points.length = 0;
      if (a && diving && (simTime - t.sampled >= STEP || simTime < t.sampled)) {
        t.points.unshift([a.pos.x, a.pos.y + TRAIL_AT, a.pos.z, simTime]);
        if (t.points.length > POINTS - 1) t.points.pop();
        t.sampled = simTime;
      }
      while (t.points.length && simTime - t.points[t.points.length - 1]![3]! > LIFE) t.points.pop();
      if (!t.points.length) {
        if (!diving) this.trails.delete(id);
        continue;
      }
      if (slot >= TRAILS) continue;
      this.write(slot++, t, diving ? a : null, simTime, alpha);
    }

    this.trail.visible = slot > 0;
    if (!slot) return;
    this.trailGeometry.setDrawRange(0, slot * (POINTS - 1) * 6);
    for (const attribute of [this.position, this.tangent, this.rgba]) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, slot * POINTS * 2 * attribute.itemSize);
      attribute.needsUpdate = true;
    }
    this.trailMaterial.uniforms.uPixel!.value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / 720;
  }

  private write(slot: number, t: Trail, diver: Actor | null | undefined, now: number, alpha: number): void {
    // A diver still in the air leads their own trail from where they are drawn this frame.
    const head = this.head;
    if (diver) {
      head[0] = diver.prevPos.x + (diver.pos.x - diver.prevPos.x) * alpha;
      head[1] = diver.prevPos.y + (diver.pos.y - diver.prevPos.y) * alpha + TRAIL_AT;
      head[2] = diver.prevPos.z + (diver.pos.z - diver.prevPos.z) * alpha;
      head[3] = now;
    }
    const lead = diver ? 1 : 0;
    const count = Math.min(POINTS, t.points.length + lead);
    const at = (i: number): number[] => (i < lead ? head : t.points[i - lead]!);
    for (let i = 0; i < POINTS; i++) {
      const j = Math.min(i, count - 1);
      const p = at(j);
      const ahead = at(Math.max(0, j - 1));
      const behind = at(Math.min(count - 1, j + 1));
      const fade = i < count ? Math.max(0, 1 - (now - p[3]!) / LIFE) : 0;
      const v = (slot * POINTS + i) * 2;
      for (let s = 0; s < 2; s++) {
        this.position.setXYZ(v + s, p[0]!, p[1]!, p[2]!);
        this.tangent.setXYZ(v + s, ahead[0]! - behind[0]!, ahead[1]! - behind[1]!, ahead[2]! - behind[2]!);
        this.rgba.setXYZW(v + s, t.color.r, t.color.g, t.color.b, fade);
      }
    }
  }

  dispose(): void {
    this.streaks.mesh.geometry.dispose();
    this.streaks.material.dispose();
    this.trailGeometry.dispose();
    this.trailMaterial.dispose();
  }
}
