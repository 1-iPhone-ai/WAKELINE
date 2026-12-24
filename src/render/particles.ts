/**
 * Pooled GPU particles. Spawning writes one slot of a ring buffer; motion, growth and fading are
 * computed in the vertex shader, so live particles cost nothing on the CPU.
 */
import {
  AdditiveBlending, BufferAttribute, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh,
  NormalBlending, ShaderMaterial, UniformsLib, UniformsUtils,
} from 'three';
import type { Color } from 'three';

export const Shape = { Puff: 0, Glow: 1, Spark: 2, Shard: 3, Hex: 4, Ring: 5, Chip: 6 } as const;

export interface Particle {
  x: number;
  y: number;
  z: number;
  vx?: number;
  vy?: number;
  vz?: number;
  color: Color;
  alpha?: number;
  life: number;
  /** Width in meters at birth and death. */
  size: number;
  size1?: number;
  gravity?: number;
  drag?: number;
  shape?: number;
  spin?: number;
  delay?: number;
  /** Ground height: the billboard fades out toward it instead of being cut in a hard line. */
  floor?: number;
}

const VERTEX = /* glsl */ `
  uniform float uTime;
  attribute vec2 corner;
  attribute vec3 aStart;
  attribute vec3 aVel;
  attribute vec4 aColor;
  attribute vec4 aTime;
  attribute vec4 aMisc;
  attribute float aFloor;
  varying float vSeed;
  varying float vHeight;
  varying vec2 vUv;
  varying vec4 vColor;
  varying float vShape;
  varying float vT;
  #include <fog_pars_vertex>
  void main() {
    float age = uTime - aTime.x;
    float life = aTime.y;
    if (age < 0.0 || age >= life) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    float t = age / life;
    float drag = aMisc.y;
    float damp = exp(-drag * age);
    vec3 world = aStart + (drag > 0.001 ? aVel * (1.0 - damp) / drag : aVel * age);
    world.y += 0.5 * aMisc.x * age * age;
    float size = mix(aTime.z, aTime.w, t);
    vec4 mvPosition = viewMatrix * vec4(world, 1.0);
    float shape = aMisc.z;
    vec2 c = corner;
    if (shape > 1.5 && shape < 2.5) {
      vec3 vel = aVel * damp;
      vel.y += aMisc.x * age;
      vec3 vv = mat3(viewMatrix) * vel;
      vec2 dir = length(vv.xy) > 0.0001 ? normalize(vv.xy) : vec2(1.0, 0.0);
      float len = clamp(length(vel) * 0.045, size, size * 9.0);
      mvPosition.xy += dir * c.x * len + vec2(-dir.y, dir.x) * c.y * size * 0.3;
    } else {
      float angle = aMisc.w * age + aTime.x * 37.0;
      float s = sin(angle);
      float k = cos(angle);
      if (aMisc.w != 0.0) c = vec2(k * c.x - s * c.y, s * c.x + k * c.y);
      mvPosition.xy += c * size;
    }
    // World height of this corner above the particle's ground, in units of its softness.
    vec3 worldUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec3 offset = mvPosition.xyz - (viewMatrix * vec4(world, 1.0)).xyz;
    vHeight = (world.y + dot(offset, worldUp) - aFloor) / max(size * 0.3, 0.02);
    gl_Position = projectionMatrix * mvPosition;
    vUv = corner * 2.0;
    vSeed = fract(aStart.x * 0.37 + aStart.z * 0.71 + aTime.x * 3.1) * 31.0;
    vColor = aColor;
    vShape = shape;
    vT = t;
    #include <fog_vertex>
  }`;

const FRAGMENT = /* glsl */ `
  varying vec2 vUv;
  varying vec4 vColor;
  varying float vShape;
  varying float vT;
  varying float vHeight;
  varying float vSeed;
  #include <fog_pars_fragment>
  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  void main() {
    float r = length(vUv);
    float a;
    float shade = 1.0;
    if (vShape < 0.5) {
      // Lumpy smoke and dust rather than a flat disc.
      float n = noise(vUv * 2.6 + vSeed) * 0.65 + noise(vUv * 5.5 - vSeed) * 0.35;
      a = smoothstep(1.0, 0.3, r + (n - 0.5) * 0.9);
      shade = 0.82 + n * 0.3 + vUv.y * 0.08;
    }
    else if (vShape < 1.5) a = exp(-r * r * 4.0) * smoothstep(1.0, 0.7, r);
    else if (vShape < 2.5) a = smoothstep(1.0, 0.1, abs(vUv.y)) * smoothstep(1.0, 0.35, abs(vUv.x));
    else if (vShape < 3.5) a = 1.0 - step(1.0, abs(vUv.x) * 1.8 + abs(vUv.y));
    else if (vShape < 4.5) {
      vec2 q = abs(vUv);
      float h = max(q.x * 0.866 + q.y * 0.5, q.y);
      a = step(h, 0.92) * (0.3 + 0.7 * step(0.68, h));
    } else if (vShape < 5.5) a = smoothstep(0.16, 0.02, abs(r - 0.82));
    else a = step(max(abs(vUv.x) * 1.25 + vUv.y * 0.65, -vUv.y * 1.3), 0.8); // ragged chip
    float fade = 1.0 - smoothstep(0.55, 1.0, vT);
    if (vShape < 0.5) fade *= smoothstep(0.0, 0.1, vT);
    a *= vColor.a * fade * clamp(vHeight, 0.0, 1.0);
    if (a < 0.004) discard;
    gl_FragColor = vec4(vColor.rgb * shade, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

const SIZES = { aStart: 3, aVel: 3, aColor: 4, aTime: 4, aMisc: 4, aFloor: 1 } as const;
type Name = keyof typeof SIZES;

export class ParticlePool {
  readonly mesh: Mesh;
  private readonly geometry = new InstancedBufferGeometry();
  private readonly material: ShaderMaterial;
  private readonly data: Record<Name, InstancedBufferAttribute>;
  private head = 0;
  private dirtyStart = 0;
  private dirtyCount = 0;
  private lastDeath = 0;

  constructor(private readonly capacity: number, additive: boolean, private readonly clock: { value: number }) {
    const corner = new Float32Array([-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5]);
    this.geometry.setAttribute('corner', new BufferAttribute(corner, 2));
    this.geometry.setAttribute('position', new BufferAttribute(new Float32Array(12), 3));
    this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    const make = (name: Name): InstancedBufferAttribute => {
      const a = new InstancedBufferAttribute(new Float32Array(capacity * SIZES[name]), SIZES[name]);
      a.setUsage(DynamicDrawUsage);
      this.geometry.setAttribute(name, a);
      return a;
    };
    this.data = { aStart: make('aStart'), aVel: make('aVel'), aColor: make('aColor'), aTime: make('aTime'), aMisc: make('aMisc'), aFloor: make('aFloor') };
    this.geometry.instanceCount = capacity;
    const uniforms = UniformsUtils.merge([UniformsLib.fog, {}]);
    uniforms.uTime = clock;
    this.material = new ShaderMaterial({
      uniforms,
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: additive ? AdditiveBlending : NormalBlending,
      fog: !additive,
    });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 6 : 5;
    this.clear();
  }

  spawn(p: Particle): void {
    const i = this.head;
    this.head = (i + 1) % this.capacity;
    const birth = this.clock.value + (p.delay ?? 0);
    this.data.aStart.setXYZ(i, p.x, p.y, p.z);
    this.data.aVel.setXYZ(i, p.vx ?? 0, p.vy ?? 0, p.vz ?? 0);
    this.data.aColor.setXYZW(i, p.color.r, p.color.g, p.color.b, p.alpha ?? 1);
    this.data.aTime.setXYZW(i, birth, p.life, p.size, p.size1 ?? p.size);
    this.data.aMisc.setXYZW(i, p.gravity ?? 0, p.drag ?? 0, p.shape ?? Shape.Puff, p.spin ?? 0);
    this.data.aFloor.setX(i, p.floor ?? -1e4);
    if (this.dirtyCount === 0) this.dirtyStart = i;
    this.dirtyCount = Math.min(this.capacity, this.dirtyCount + 1);
    this.lastDeath = Math.max(this.lastDeath, birth + p.life);
  }

  /** Upload newly written slots; hide the draw call when nothing is alive. */
  flush(): void {
    if (this.dirtyCount > 0) {
      for (const [name, attribute] of Object.entries(this.data) as [Name, InstancedBufferAttribute][]) {
        const size = SIZES[name];
        if (this.dirtyCount >= this.capacity) attribute.addUpdateRange(0, this.capacity * size);
        else {
          const first = Math.min(this.dirtyCount, this.capacity - this.dirtyStart);
          attribute.addUpdateRange(this.dirtyStart * size, first * size);
          if (first < this.dirtyCount) attribute.addUpdateRange(0, (this.dirtyCount - first) * size);
        }
        attribute.needsUpdate = true;
      }
      this.dirtyCount = 0;
    }
    this.mesh.visible = this.clock.value < this.lastDeath;
  }

  clear(): void {
    const time = this.data.aTime;
    for (let i = 0; i < this.capacity; i++) time.setXYZW(i, -1000, 0.001, 0, 0);
    time.needsUpdate = true;
    this.head = 0;
    this.dirtyCount = 0;
    this.lastDeath = 0;
    this.mesh.visible = false;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}

/** Two pools: opaque-looking dust and debris, and additive light. */
export class Particles {
  readonly dust: ParticlePool;
  readonly light: ParticlePool;

  constructor(capacity: number, clock: { value: number }) {
    this.dust = new ParticlePool(capacity, false, clock);
    this.light = new ParticlePool(capacity, true, clock);
  }

  flush(): void {
    this.dust.flush();
    this.light.flush();
  }

  clear(): void {
    this.dust.clear();
    this.light.clear();
  }

  dispose(): void {
    this.dust.dispose();
    this.light.dispose();
  }
}
