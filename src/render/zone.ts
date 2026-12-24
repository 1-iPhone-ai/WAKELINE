/** The advancing salt front: a tall luminous cylinder wall with rising crystal streaks. */
import { Color, CylinderGeometry, DoubleSide, Group, Mesh, ShaderMaterial } from 'three';
import type { Texture } from 'three';
import type { FrameContext } from './context';

const HEIGHT = 46;
const BELOW = 6;

export class SaltFront {
  readonly group = new Group();
  private readonly geometry = new CylinderGeometry(1, 1, HEIGHT + BELOW, 160, 1, true).translate(0, (HEIGHT - BELOW) / 2, 0);
  private readonly material: ShaderMaterial;
  private readonly wall: Mesh;
  private groundY = 0;

  constructor(noise: Texture) {
    this.material = new ShaderMaterial({
      uniforms: {
        uNoise: { value: noise },
        uTime: { value: 0 },
        uRadius: { value: 100 },
        uColor: { value: new Color('#3fbcff') },
        uDeep: { value: new Color('#6a4cff') },
        uStrength: { value: 1 },
        uWorld: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      vertexShader: /* glsl */ `
        uniform float uRadius;
        varying vec2 vUv;
        varying float vHeight;
        varying float vDistance;
        varying vec2 vPlan;
        varying float vSide;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          vUv = vec2(uv.x * uRadius * 6.2832, position.y);
          vPlan = world.xz;
          vSide = smoothstep(0.6, 0.8, abs(position.x));
          vHeight = position.y;
          vDistance = distance(cameraPosition.xz, world.xz);
          gl_Position = projectionMatrix * viewMatrix * world;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uNoise;
        uniform float uTime;
        uniform float uStrength;
        uniform vec3 uColor;
        uniform vec3 uDeep;
        uniform float uWorld;
        varying vec2 vUv;
        varying float vHeight;
        varying float vDistance;
        varying vec2 vPlan;
        varying float vSide;
        // Small circles wrap the noise round the wall. A circle hundreds of metres across samples it
        // from the world instead, one projection per heading, so there is no join to see.
        float veil(vec2 scale, vec2 drift) {
          if (uWorld < 0.5) return texture2D(uNoise, vUv * scale + drift).r;
          float alongX = texture2D(uNoise, vec2(vPlan.x, vUv.y) * scale + drift).r;
          float alongZ = texture2D(uNoise, vec2(vPlan.y, vUv.y) * scale + drift).r;
          return mix(alongX, alongZ, vSide);
        }
        void main() {
          float n1 = veil(vec2(0.045, 0.03), vec2(uTime * 0.015, -uTime * 0.06));
          float n2 = veil(vec2(0.17, 0.08), vec2(-uTime * 0.03, -uTime * 0.22));
          float streak = smoothstep(0.62, 0.86, n1 * 0.55 + n2 * 0.55);
          float crystal = smoothstep(0.78, 0.9, n2) * smoothstep(0.55, 0.8, n1);
          // Far away the veil is denser and its foot wider, so the front still reads across a large map.
          float distant = smoothstep(30.0, 110.0, vDistance);
          float fall = exp(-max(vHeight, 0.0) * 0.085);
          float ground = exp(-abs(vHeight - 0.25) * mix(2.2, 0.6, distant));
          // Rising bands read up close; far away they would stripe the whole sky.
          float band = smoothstep(0.86, 1.0, sin(vHeight * 1.4 - uTime * 2.4 + n1 * 5.0)) * exp(-vDistance * 0.05);
          float a = (0.22 + streak * 0.26 + band * 0.14) * (0.3 + fall * 0.9) + ground * 0.7 + crystal * 0.45 * fall;
          a *= (1.0 + distant * 0.7) * (1.0 - smoothstep(12.0, 36.0, vHeight));
          // Thin out right in front of the lens so the crossing does not blind.
          a *= 0.45 + 0.55 * smoothstep(0.5, 9.0, vDistance);
          vec3 col = mix(uColor, uDeep, clamp(vHeight / 24.0 + (n1 - 0.5), 0.0, 1.0));
          col = mix(col, vec3(1.0), clamp(ground * (0.75 - distant * 0.35) + crystal + streak * 0.25, 0.0, 1.0));
          gl_FragColor = vec4(col, min(a * uStrength, 0.8));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.wall = new Mesh(this.geometry, this.material);
    this.wall.frustumCulled = false;
    this.wall.renderOrder = 10;
    this.wall.visible = false;
    this.group.add(this.wall);
  }

  setGround(y: number, wide: boolean): void {
    this.groundY = y;
    this.material.uniforms.uWorld!.value = wide ? 1 : 0;
  }

  update(ctx: FrameContext): void {
    const z = ctx.sim.zone;
    this.wall.visible = !!z && z.active && z.current.r > 0.1;
    if (!z || !this.wall.visible) return;
    this.wall.position.set(z.current.x, this.groundY, z.current.z);
    this.wall.scale.set(z.current.r, 1, z.current.r);
    this.material.uniforms.uRadius!.value = z.current.r;
    this.material.uniforms.uTime!.value = ctx.time;
    this.material.uniforms.uStrength!.value = ctx.settings.access.highContrast ? 1.3 : 1;
  }

  /** How far outside the front a point is, mapped to a 0..1 haze strength. */
  exposure(ctx: FrameContext, x: number, z: number): number {
    const zone = ctx.sim.zone;
    if (!zone || !zone.active) return 0;
    const out = Math.hypot(x - zone.current.x, z - zone.current.z) - zone.current.r;
    return Math.max(0, Math.min(1, out / 2.5));
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
