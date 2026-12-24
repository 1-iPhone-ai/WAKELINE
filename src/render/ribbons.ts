/**
 * Air ribbons: squad wakes, gust lanes and their placement previews, rebuilt each frame into one
 * buffer. Chevrons always point and flow in the direction of travel; the rims carry the squad
 * pattern; the tail dissolves as the ribbon ages.
 */
import {
  BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, Mesh, ShaderMaterial, UniformsLib, UniformsUtils,
} from 'three';
import type { Color } from 'three';
import type { SquadPattern } from '../config/teams';

export const PATTERN: Record<SquadPattern, number> = { solid: 0, chevron: 1, dash: 2, dots: 3, bars: 4 };

const MAX_VERTICES = 9000;
const MAX_SAMPLES = 80;

export interface RibbonStyle {
  color: Color;
  pattern: number;
  /** Overall opacity. */
  alpha: number;
  /** Length from the tail that has already dissolved. */
  tailCut: number;
  halfWidth: number;
  /** Height above the sampled points. */
  lift: number;
  /** A floating streak layer instead of a ground band. */
  air: boolean;
}

const VERTEX = /* glsl */ `
  uniform float uTime;
  attribute vec3 aUv;
  attribute vec3 aColor;
  attribute vec4 aInfo;
  varying vec3 vUv;
  varying vec3 vColor;
  varying vec4 vInfo;
  #include <fog_pars_vertex>
  void main() {
    vec3 p = position;
    if (aUv.z > 0.5) p.y += sin(aUv.x * 2.3 - uTime * 7.5 + aUv.y * 1.4) * 0.07 * (0.6 + abs(aUv.y));
    vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    vUv = aUv;
    vColor = aColor;
    vInfo = aInfo;
    #include <fog_vertex>
  }`;

const FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uContrast;
  varying vec3 vUv;
  varying vec3 vColor;
  varying vec4 vInfo;
  #include <fog_pars_fragment>
  void main() {
    float u = vUv.x;
    float v = vUv.y;
    float av = abs(v);
    float air = vUv.z;
    float body = smoothstep(vInfo.z, vInfo.z + 1.8, u) * (1.0 - smoothstep(vInfo.y - 0.6, vInfo.y, u));
    // Direction chevrons: apex leads, flowing toward the head.
    float c = fract((u + av * 0.85 - uTime * 4.0) / 1.55);
    float chevron = smoothstep(0.0, 0.05, c) * (1.0 - smoothstep(0.17, 0.24, c)) * (1.0 - smoothstep(0.55, 0.68, av));
    float rimMask = smoothstep(0.7, 0.8, av) * (1.0 - smoothstep(0.95, 1.0, av));
    float rim = rimMask;
    int pattern = int(vInfo.x + 0.5);
    if (pattern == 1) {
      float tri = abs(fract(u * 1.5) * 2.0 - 1.0);
      rim = 1.0 - smoothstep(0.07, 0.12, abs(av - (0.73 + 0.2 * tri)));
    } else if (pattern == 2) {
      rim = rimMask * step(0.48, fract(u * 1.25));
    } else if (pattern == 3) {
      vec2 cell = vec2((fract(u * 2.4) - 0.5) / 2.4, (av - 0.84) * 0.75);
      rim = 1.0 - smoothstep(0.09, 0.13, length(cell));
    } else if (pattern == 4) {
      rim = rimMask * 0.55 + step(0.8, fract(u * 0.95)) * (1.0 - smoothstep(0.9, 1.0, av));
    }
    float ripple = smoothstep(0.55, 1.0, sin(u * 4.4 - uTime * 13.0 + sin(v * 4.0 + u) * 1.2));
    float a;
    vec3 col = vColor;
    if (air < 0.5) {
      float fill = 0.2 * (1.0 - av * av * 0.6);
      a = fill + rim * 0.82 + chevron * 0.7 + ripple * 0.12;
      col = mix(col, vec3(1.0), chevron * 0.62 + ripple * 0.25 + rim * uContrast * 0.4);
    } else {
      float streak = smoothstep(0.86, 1.0, sin(v * 9.0 + u * 0.7)) * smoothstep(0.1, 0.9, fract(u * 0.55 - uTime * 2.6 + v));
      a = (streak * 0.55 + chevron * 0.22 + ripple * 0.1) * (1.0 - av * 0.5);
      col = mix(col, vec3(1.0), 0.45);
    }
    a *= body * vInfo.w * (1.0 + uContrast * 0.35);
    if (a < 0.01) discard;
    gl_FragColor = vec4(col, min(a, 0.92));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

export class Ribbons {
  readonly mesh: Mesh;
  private readonly geometry = new BufferGeometry();
  private readonly material: ShaderMaterial;
  private readonly position = new BufferAttribute(new Float32Array(MAX_VERTICES * 3), 3);
  private readonly uv = new BufferAttribute(new Float32Array(MAX_VERTICES * 3), 3);
  private readonly color = new BufferAttribute(new Float32Array(MAX_VERTICES * 3), 3);
  private readonly info = new BufferAttribute(new Float32Array(MAX_VERTICES * 4), 4);
  private readonly index = new BufferAttribute(new Uint16Array(MAX_VERTICES * 3), 1);
  private vertices = 0;
  private indices = 0;
  private readonly samples = new Float32Array(MAX_SAMPLES * 4);
  private sampleCount = 0;

  constructor(time: { value: number }) {
    for (const [name, a] of [['position', this.position], ['aUv', this.uv], ['aColor', this.color], ['aInfo', this.info]] as const) {
      a.setUsage(DynamicDrawUsage);
      this.geometry.setAttribute(name, a);
    }
    this.index.setUsage(DynamicDrawUsage);
    this.geometry.setIndex(this.index);
    const uniforms = UniformsUtils.merge([UniformsLib.fog, { uContrast: { value: 0 } }]);
    uniforms.uTime = time;
    this.material = new ShaderMaterial({
      uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true, depthWrite: false, fog: true,
      side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
    });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  begin(highContrast: boolean): void {
    this.vertices = 0;
    this.indices = 0;
    this.material.uniforms.uContrast!.value = highContrast ? 1 : 0;
  }

  /** Smoothly resample a polyline (flat x,y,z triples, tail first); returns its length. */
  resample(points: ArrayLike<number>, count: number): number {
    const out = this.samples;
    let n = 0;
    let length = 0;
    const push = (x: number, y: number, z: number) => {
      if (n >= MAX_SAMPLES) return;
      if (n) {
        const i = (n - 1) * 4;
        const d = Math.hypot(x - out[i]!, y - out[i + 1]!, z - out[i + 2]!);
        if (d < 0.04) return;
        length += d;
      }
      out[n * 4] = x;
      out[n * 4 + 1] = y;
      out[n * 4 + 2] = z;
      out[n * 4 + 3] = length;
      n++;
    };
    const at = (i: number, k: number): number => points[Math.max(0, Math.min(count - 1, i)) * 3 + k]!;
    for (let i = 0; i + 1 < count; i++) {
      const segment = Math.hypot(at(i + 1, 0) - at(i, 0), at(i + 1, 2) - at(i, 2));
      const steps = Math.max(1, Math.min(24, Math.ceil(segment / 0.5)));
      for (let s = i === 0 ? 0 : 1; s <= steps; s++) {
        const t = s / steps;
        const t2 = t * t;
        const t3 = t2 * t;
        let x = 0;
        let y = 0;
        let z = 0;
        for (let k = 0; k < 3; k++) {
          const p0 = at(i - 1, k);
          const p1 = at(i, k);
          const p2 = at(i + 1, k);
          const p3 = at(i + 2, k);
          const value = 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (3 * p1 - p0 - 3 * p2 + p3) * t3);
          if (k === 0) x = value;
          else if (k === 1) y = value;
          else z = value;
        }
        push(x, y, z);
      }
    }
    this.sampleCount = n;
    return length;
  }

  /** Add one layer built over the most recently resampled polyline. */
  add(style: RibbonStyle): void {
    const n = this.sampleCount;
    if (n < 2 || this.vertices + n * 2 > MAX_VERTICES) return;
    const s = this.samples;
    const length = s[(n - 1) * 4 + 3]!;
    const base = this.vertices;
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1) * 4;
      const b = Math.min(n - 1, i + 1) * 4;
      let tx = s[b]! - s[a]!;
      let tz = s[b + 2]! - s[a + 2]!;
      const l = Math.hypot(tx, tz) || 1;
      tx /= l;
      tz /= l;
      const x = s[i * 4]!;
      const y = s[i * 4 + 1]! + style.lift;
      const z = s[i * 4 + 2]!;
      const u = s[i * 4 + 3]!;
      // Narrow toward both ends.
      const taper = Math.min(1, 0.35 + u * 0.5) * Math.min(1, 0.55 + (length - u) * 0.6);
      const w = style.halfWidth * taper;
      for (let side = -1; side <= 1; side += 2) {
        const v = this.vertices++;
        this.position.setXYZ(v, x - tz * w * side, y, z + tx * w * side);
        this.uv.setXYZ(v, u, side, style.air ? 1 : 0);
        this.color.setXYZ(v, style.color.r, style.color.g, style.color.b);
        this.info.setXYZW(v, style.pattern, length, style.tailCut, style.alpha);
      }
    }
    for (let i = 0; i + 1 < n; i++) {
      const v = base + i * 2;
      const idx = this.index.array as Uint16Array;
      if (this.indices + 6 > idx.length) return;
      idx[this.indices++] = v;
      idx[this.indices++] = v + 1;
      idx[this.indices++] = v + 3;
      idx[this.indices++] = v;
      idx[this.indices++] = v + 3;
      idx[this.indices++] = v + 2;
    }
  }

  end(): void {
    this.geometry.setDrawRange(0, this.indices);
    this.mesh.visible = this.indices > 0;
    if (!this.indices) return;
    for (const a of [this.position, this.uv, this.color, this.info]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.vertices * a.itemSize);
      a.needsUpdate = true;
    }
    this.index.clearUpdateRanges();
    this.index.addUpdateRange(0, this.indices);
    this.index.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
