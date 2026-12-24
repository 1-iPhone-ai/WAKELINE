/**
 * The launch rail: a cable across the sky with chevrons running the way it travels, a marker at
 * each end (red where the ride stops) and a trolley over every rider. It fades once it is empty.
 */
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, Group, InstancedMesh, Matrix4,
  Mesh, MeshBasicMaterial, OctahedronGeometry, Quaternion, ShaderMaterial, Sprite, SpriteMaterial, Vector3,
} from 'three';
import type { Material, Texture } from 'three';
import type { FrameContext } from './context';
import { GeoBuilder, lin } from './geometry';

const SEGMENTS = 64;
const FADE = 1.5;
const RIDERS = 64;
/** Screen height the minimum line width is measured against. */
const REFERENCE_HEIGHT = 720;

const p = (x: number, y: number, z: number) => ({ x, y, z });

function ribbon(): BufferGeometry {
  const along = new Float32Array((SEGMENTS + 1) * 2);
  const side = new Float32Array((SEGMENTS + 1) * 2);
  const index: number[] = [];
  for (let i = 0; i <= SEGMENTS; i++) {
    along.set([i / SEGMENTS, i / SEGMENTS], i * 2);
    side.set([-1, 1], i * 2);
    if (i < SEGMENTS) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array((SEGMENTS + 1) * 6), 3));
  g.setAttribute('along', new BufferAttribute(along, 1));
  g.setAttribute('side', new BufferAttribute(side, 1));
  g.setIndex(index);
  return g;
}

function cableMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uA: { value: new Vector3() },
      uB: { value: new Vector3() },
      uPixel: { value: 0.002 },
      uFlow: { value: 0 },
      uOpacity: { value: 1 },
    },
    transparent: true,
    side: DoubleSide,
    vertexShader: /* glsl */ `
      uniform vec3 uA;
      uniform vec3 uB;
      uniform float uPixel;
      attribute float along;
      attribute float side;
      varying float vMetres;
      varying float vSide;
      void main() {
        vec3 p = mix(uA, uB, along);
        vec3 toCamera = cameraPosition - p;
        vec3 across = normalize(cross(uB - uA, toCamera));
        // Slim at arm's length, and still a few pixels wide from across the map.
        p += across * side * 0.5 * max(0.05, length(toCamera) * uPixel * 3.0);
        vMetres = along * distance(uA, uB);
        vSide = side;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uFlow;
      uniform float uOpacity;
      varying float vMetres;
      varying float vSide;
      void main() {
        float edge = abs(vSide);
        float chevron = step(fract((vMetres + edge * 2.2 - uFlow) / 12.0), 0.3);
        vec3 core = mix(vec3(1.0, 0.5, 0.05), vec3(1.0, 0.92, 0.66), chevron);
        vec3 color = mix(core, vec3(0.02, 0.05, 0.12), smoothstep(0.55, 0.7, edge));
        gl_FragColor = vec4(color, uOpacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

function trolley(): BufferGeometry {
  const g = new GeoBuilder();
  g.box(0, 0.1, 0, 0.16, 0.12, 0.34, lin('#f4a235'), 0.35);
  for (const z of [-0.11, 0.11]) g.cylinder(p(-0.1, 0.02, z), p(0.1, 0.02, z), 0.06, 0.06, 10, lin('#27395c'));
  g.cylinder(p(0, -0.14, 0), p(0, 0.05, 0), 0.025, 0.025, 6, lin('#e6e0d3'));
  return g.build({ glow: true });
}

export class LaunchRailView {
  readonly group = new Group();
  private readonly cable: Mesh;
  private readonly material = cableMaterial();
  private readonly marker = new OctahedronGeometry(1.6);
  private readonly ends: { root: Group; mesh: MeshBasicMaterial; glow: SpriteMaterial }[] = [];
  private readonly trolleys: InstancedMesh;
  private readonly matrix = new Matrix4();
  private readonly turn = new Quaternion();
  private readonly at = new Vector3();
  private readonly one = new Vector3(1, 1, 1);
  private readonly up = new Vector3(0, 1, 0);
  private opacity = 0;

  constructor(trim: Material, textures: { get(key: 'soft'): Texture }) {
    this.cable = new Mesh(ribbon(), this.material);
    this.cable.frustumCulled = false;
    this.cable.renderOrder = 5;
    this.trolleys = new InstancedMesh(trolley(), trim, RIDERS);
    this.trolleys.instanceMatrix.setUsage(DynamicDrawUsage);
    this.trolleys.frustumCulled = false;
    this.group.add(this.cable, this.trolleys);
    for (const color of ['#ffd27a', '#ff4d33']) {
      const root = new Group();
      const mesh = new MeshBasicMaterial({ color, transparent: true, fog: false });
      const glow = new SpriteMaterial({ map: textures.get('soft'), color, transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false });
      const halo = new Sprite(glow);
      halo.scale.set(11, 11, 1);
      root.add(new Mesh(this.marker, mesh), halo);
      this.group.add(root);
      this.ends.push({ root, mesh, glow });
    }
    this.group.visible = false;
  }

  reset(): void {
    this.opacity = 0;
    this.group.visible = false;
  }

  update(ctx: FrameContext): void {
    const { sim, camera, dt, alpha, settings } = ctx;
    const rail = sim.rail;
    const uniforms = this.material.uniforms;
    if (rail) {
      (uniforms.uA!.value as Vector3).set(rail.a.x, rail.a.y, rail.a.z);
      (uniforms.uB!.value as Vector3).set(rail.b.x, rail.b.y, rail.b.z);
      this.ends[0]!.root.position.set(rail.a.x, rail.a.y, rail.a.z);
      this.ends[1]!.root.position.set(rail.b.x, rail.b.y, rail.b.z);
      this.turn.setFromAxisAngle(this.up, Math.atan2(rail.b.x - rail.a.x, rail.b.z - rail.a.z));
      this.opacity = 1;
    } else this.opacity = Math.max(0, this.opacity - dt / FADE);
    this.group.visible = this.opacity > 0;
    if (!this.group.visible) return;

    uniforms.uOpacity!.value = this.opacity;
    uniforms.uPixel!.value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / REFERENCE_HEIGHT;
    if (!settings.access.reducedMotion) uniforms.uFlow!.value = (uniforms.uFlow!.value + dt * 34) % 1200;
    for (const e of this.ends) e.mesh.opacity = e.glow.opacity = this.opacity;

    let count = 0;
    for (const a of sim.actors) {
      if (a.dive?.phase !== 'rail' || a.id === ctx.hiddenId || count >= RIDERS) continue;
      this.at.set(
        a.prevPos.x + (a.pos.x - a.prevPos.x) * alpha,
        (rail?.a.y ?? 0) + 0.02,
        a.prevPos.z + (a.pos.z - a.prevPos.z) * alpha,
      );
      this.trolleys.setMatrixAt(count++, this.matrix.compose(this.at, this.turn, this.one));
    }
    this.trolleys.count = count;
    this.trolleys.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.cable.geometry.dispose();
    this.material.dispose();
    this.marker.dispose();
    this.trolleys.geometry.dispose();
    this.trolleys.dispose();
    for (const e of this.ends) {
      e.mesh.dispose();
      e.glow.dispose();
    }
  }
}
