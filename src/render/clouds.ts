/**
 * Sight-blocking clouds. A dense core sphere guarantees nothing shows through the part the
 * simulation treats as opaque, and drifting puffs give it a soft, readable edge.
 */
import {
  BufferAttribute, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, ShaderMaterial,
  SphereGeometry, UniformsLib, UniformsUtils,
} from 'three';
import type { Texture } from 'three';
import type { Sim } from '../sim/sim';
import type { Cloud } from '../sim/types';
import type { FrameContext } from './context';

const MAX_PUFFS = 720;

const PUFF_VERTEX = /* glsl */ `
  uniform float uTime;
  attribute vec2 corner;
  attribute vec4 aCenter; // xyz, ground height
  attribute vec4 aShape; // size, rotation, alpha, shade
  varying vec2 vUv;
  varying vec2 vNoise;
  varying float vAlpha;
  varying float vShade;
  varying float vHeight;
  #include <fog_pars_vertex>
  void main() {
    float angle = aShape.y + uTime * 0.14 * (mod(aShape.y * 7.0, 2.0) - 1.0);
    float s = sin(angle);
    float c = cos(angle);
    vec2 q = vec2(c * corner.x - s * corner.y, s * corner.x + c * corner.y) * aShape.x;
    vec4 mvPosition = viewMatrix * vec4(aCenter.xyz, 1.0);
    mvPosition.xy += q;
    // World height of this corner, for a soft meeting with the ground.
    vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vHeight = aCenter.y + dot(q, up.xy) - aCenter.w;
    gl_Position = projectionMatrix * mvPosition;
    vUv = corner * 2.0;
    vNoise = corner * 0.7 + vec2(aShape.y, aShape.y * 1.7) + uTime * 0.03;
    vAlpha = aShape.z;
    vShade = aShape.w;
    #include <fog_vertex>
  }`;

const PUFF_FRAGMENT = /* glsl */ `
  uniform sampler2D uNoise;
  varying vec2 vUv;
  varying vec2 vNoise;
  varying float vAlpha;
  varying float vShade;
  varying float vHeight;
  #include <fog_pars_fragment>
  void main() {
    float r = length(vUv);
    float n = texture2D(uNoise, vNoise).r;
    float a = smoothstep(1.0, 0.35, r + (n - 0.5) * 0.9) * vAlpha * smoothstep(-0.05, 0.9, vHeight);
    if (a < 0.02) discard;
    float light = vShade + (n - 0.5) * 0.35 + vUv.y * 0.07;
    vec3 col = mix(vec3(0.42, 0.55, 0.58), vec3(0.93, 0.96, 0.95), clamp(light, 0.0, 1.0));
    gl_FragColor = vec4(col, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

const CORE_VERTEX = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec3 vWorld;
  #include <fog_pars_vertex>
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    vView = cameraPosition - world.xyz;
    vec4 mvPosition = viewMatrix * world;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;

const CORE_FRAGMENT = /* glsl */ `
  uniform sampler2D uNoise;
  uniform float uTime;
  uniform float uAlpha;
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec3 vWorld;
  #include <fog_pars_fragment>
  void main() {
    float facing = abs(dot(normalize(vNormal), normalize(vView)));
    float n = texture2D(uNoise, vec2(vWorld.x + vWorld.z * 0.7, vWorld.y * 1.3 + vWorld.z * 0.4) * 0.11 + uTime * 0.02).r;
    float a = smoothstep(0.02, 0.5, facing + (n - 0.5) * 0.5) * uAlpha;
    float light = 0.55 + vNormal.y * 0.28 + (n - 0.5) * 0.6;
    vec3 col = mix(vec3(0.45, 0.58, 0.61), vec3(0.9, 0.94, 0.93), clamp(light, 0.0, 1.0));
    gl_FragColor = vec4(col, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

const hash = (a: number, b: number): number => {
  const s = Math.sin(a * 91.3 + b * 47.9) * 43758.5453;
  return s - Math.floor(s);
};

interface CoreView {
  mesh: Mesh;
  material: ShaderMaterial;
  ground: number;
}

export class Clouds {
  readonly group = new Group();
  private readonly geometry = new InstancedBufferGeometry();
  private readonly material: ShaderMaterial;
  private readonly center = new InstancedBufferAttribute(new Float32Array(MAX_PUFFS * 4), 4);
  private readonly shape = new InstancedBufferAttribute(new Float32Array(MAX_PUFFS * 4), 4);
  private readonly puffs: Mesh;
  private readonly coreGeometry = new SphereGeometry(1, 28, 18);
  private readonly cores = new Map<number, CoreView>();
  private readonly time = { value: 0 };

  constructor(private readonly noise: Texture) {
    this.geometry.setAttribute('corner', new BufferAttribute(new Float32Array([-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5]), 2));
    this.geometry.setAttribute('position', new BufferAttribute(new Float32Array(12), 3));
    this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    this.center.setUsage(DynamicDrawUsage);
    this.shape.setUsage(DynamicDrawUsage);
    this.geometry.setAttribute('aCenter', this.center);
    this.geometry.setAttribute('aShape', this.shape);
    const uniforms = UniformsUtils.merge([UniformsLib.fog, {}]);
    uniforms.uNoise = { value: noise };
    uniforms.uTime = this.time;
    this.material = new ShaderMaterial({
      uniforms, vertexShader: PUFF_VERTEX, fragmentShader: PUFF_FRAGMENT, transparent: true, depthWrite: false, fog: true,
    });
    this.puffs = new Mesh(this.geometry, this.material);
    this.puffs.frustumCulled = false;
    this.puffs.renderOrder = 9;
    this.puffs.visible = false;
    this.group.add(this.puffs);
  }

  reset(): void {
    for (const c of this.cores.values()) {
      this.group.remove(c.mesh);
      c.material.dispose();
    }
    this.cores.clear();
    this.puffs.visible = false;
  }

  /** Opacity envelope: quick bloom, slow thinning in the last second. */
  private strength(c: Cloud, now: number): { grow: number; alpha: number } {
    const age = Math.max(0, now - c.born);
    const grow = 1 - Math.pow(1 - Math.min(1, age / 0.35), 3);
    return { grow, alpha: Math.min(1, age / 0.15) * Math.max(0, Math.min(1, (c.until - now) / 1)) };
  }

  /** How deep inside a cloud the eye is, 0..1, for the screen haze. */
  immersion(sim: Sim, x: number, y: number, z: number, now: number): number {
    let best = 0;
    for (const c of sim.clouds) {
      const d = Math.hypot(x - c.pos.x, y - c.pos.y, z - c.pos.z);
      const { grow, alpha } = this.strength(c, now);
      best = Math.max(best, Math.max(0, Math.min(1, (c.radius * grow - d) / 0.9)) * alpha);
    }
    return best;
  }

  private core(c: Cloud, ground: number): CoreView {
    let v = this.cores.get(c.id);
    if (!v) {
      const uniforms = UniformsUtils.merge([UniformsLib.fog, {}]);
      uniforms.uNoise = { value: this.noise };
      uniforms.uTime = this.time;
      uniforms.uAlpha = { value: 1 };
      const material = new ShaderMaterial({
        uniforms, vertexShader: CORE_VERTEX, fragmentShader: CORE_FRAGMENT, transparent: true, depthWrite: false, fog: true,
      });
      const mesh = new Mesh(this.coreGeometry, material);
      mesh.renderOrder = 8;
      this.group.add(mesh);
      v = { mesh, material, ground };
      this.cores.set(c.id, v);
    }
    return v;
  }

  update(ctx: FrameContext): void {
    const { sim, simTime, time } = ctx;
    this.time.value = time;
    let n = 0;
    const budget = ctx.quality.cloudPuffs;
    for (const c of sim.clouds) {
      const { grow, alpha } = this.strength(c, simTime);
      let core = this.cores.get(c.id);
      if (!core) {
        const g = sim.world.groundAt(c.pos.x, c.pos.y, c.pos.z, 6);
        core = this.core(c, g ? g.y : c.pos.y - 1);
      }
      const r = c.radius * grow;
      core.mesh.position.set(c.pos.x, c.pos.y, c.pos.z);
      core.mesh.scale.set(r * 0.82, r * 0.7, r * 0.82);
      core.mesh.visible = alpha > 0.01;
      core.material.uniforms.uAlpha!.value = alpha * 0.985;
      for (let i = 0; i < budget && n < MAX_PUFFS; i++) {
        // Fibonacci shell with jitter, weighted toward the outside of the radius.
        const t = (i + 0.5) / budget;
        const y = 1 - t * 2;
        const ring = Math.sqrt(1 - y * y);
        const a = i * 2.399963 + hash(c.id, i) * 0.6;
        const depth = 0.5 + hash(i, c.id) * 0.34;
        const drift = Math.sin(time * 0.7 + i) * 0.14;
        const px = c.pos.x + Math.cos(a) * ring * r * depth + drift;
        const py = c.pos.y + y * r * depth * 0.72 + Math.sin(time * 0.5 + i * 2.1) * 0.08;
        const pz = c.pos.z + Math.sin(a) * ring * r * depth - drift;
        this.center.setXYZW(n, px, Math.max(py, core.ground + 0.35), pz, core.ground);
        const size = r * (0.42 + hash(c.id + 7, i) * 0.24);
        this.shape.setXYZW(n, size, hash(i, 3) * 6.283, alpha * 0.82, 0.5 + y * 0.28 + (hash(i, c.id + 3) - 0.5) * 0.3);
        n++;
      }
    }
    if (this.cores.size > sim.clouds.length) {
      for (const [id, v] of this.cores) {
        if (sim.clouds.some((c) => c.id === id)) continue;
        this.group.remove(v.mesh);
        v.material.dispose();
        this.cores.delete(id);
      }
    }
    this.geometry.instanceCount = n;
    this.puffs.visible = n > 0;
    if (n) {
      this.center.needsUpdate = true;
      this.shape.needsUpdate = true;
    }
  }

  dispose(): void {
    this.reset();
    this.geometry.dispose();
    this.material.dispose();
    this.coreGeometry.dispose();
  }
}
