/** Screen haze while the eye is inside a smoke cloud or beyond the salt front. */
import { Mesh, PlaneGeometry, ShaderMaterial } from 'three';
import type { Texture } from 'three';

export class ScreenHaze {
  readonly mesh: Mesh;
  private readonly geometry = new PlaneGeometry(2, 2);
  private readonly material: ShaderMaterial;

  constructor(noise: Texture) {
    this.material = new ShaderMaterial({
      uniforms: { uNoise: { value: noise }, uCloud: { value: 0 }, uSalt: { value: 0 }, uTime: { value: 0 } },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uNoise;
        uniform float uCloud;
        uniform float uSalt;
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          float edge = smoothstep(0.15, 0.75, length(vUv - 0.5));
          float n = texture2D(uNoise, vUv * vec2(1.6, 0.9) + vec2(uTime * 0.02, uTime * 0.008)).r;
          float m = texture2D(uNoise, vUv * vec2(2.9, 1.7) - vec2(uTime * 0.013, uTime * 0.021)).r;
          // Cloud: thick grey-white with slow billows.
          float cloudA = uCloud * clamp(0.85 + edge * 0.12 + (n - 0.5) * 0.12, 0.0, 0.97);
          vec3 cloudC = vec3(0.66, 0.74, 0.74) + (n + m - 1.0) * 0.22;
          // Salt: cool violet veil, strongest at the edges, with drifting grains.
          // Two scales multiplied so the grains do not repeat on a visible grid.
          float grain = smoothstep(0.44, 0.58, texture2D(uNoise, vUv * vec2(7.0, 4.0) + vec2(uTime * 0.21, -uTime * 0.05)).r
            * texture2D(uNoise, vUv * vec2(2.3, 1.6) + vec2(uTime * 0.09, uTime * 0.03)).r);
          float saltA = uSalt * (0.15 + edge * 0.34 + grain * 0.2);
          vec3 saltC = mix(vec3(0.34, 0.36, 0.85), vec3(0.92, 0.97, 1.0), grain);
          float a = cloudA + saltA * (1.0 - cloudA);
          if (a < 0.004) discard;
          vec3 col = (cloudC * cloudA + saltC * saltA * (1.0 - cloudA)) / a;
          gl_FragColor = vec4(col, a);
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 40;
    this.mesh.visible = false;
  }

  update(cloud: number, salt: number, time: number): void {
    this.mesh.visible = cloud > 0.001 || salt > 0.001;
    const u = this.material.uniforms;
    u.uCloud!.value = cloud;
    u.uSalt!.value = salt;
    u.uTime!.value = time;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
