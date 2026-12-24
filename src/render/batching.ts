/**
 * Draw-call reduction for large maps. Parts sharing a material go into one BatchedMesh, which
 * still culls every part against the view and the shadow camera; lamp glows become one instanced
 * billboard field.
 */
import {
  AdditiveBlending, BatchedMesh, BufferAttribute, BufferGeometry, InstancedBufferAttribute,
  InstancedBufferGeometry, Mesh, ShaderMaterial, UniformsLib, UniformsUtils,
} from 'three';
import type { Color, Material, Matrix4, Texture } from 'three';

export interface BatchPart {
  geometry: BufferGeometry;
  /** Where the part sits. */
  matrix: Matrix4;
}

export interface Batched {
  mesh: BatchedMesh;
  /** Instance ids, in the order the parts were given. */
  ids: number[];
}

/** One draw call for every part; geometries used more than once are stored once. */
export function batchParts(parts: readonly BatchPart[], material: Material): Batched {
  const unique = new Set(parts.map((p) => p.geometry));
  let vertices = 0;
  let indices = 0;
  for (const g of unique) {
    vertices += g.getAttribute('position').count;
    indices += g.getIndex()?.count ?? 0;
  }
  const mesh = new BatchedMesh(parts.length, vertices, Math.max(1, indices), material);
  // Sorting is only needed to blend see-through surfaces in order.
  mesh.sortObjects = material.transparent;
  mesh.frustumCulled = false;
  const stored = new Map<BufferGeometry, number>();
  const ids = parts.map((p) => {
    let geometry = stored.get(p.geometry);
    if (geometry === undefined) stored.set(p.geometry, (geometry = mesh.addGeometry(p.geometry)));
    const id = mesh.addInstance(geometry);
    mesh.setMatrixAt(id, p.matrix);
    return id;
  });
  return { mesh, ids };
}

/** Static meshes (which share a vertex layout) joined into one geometry in world space. */
export function mergeWorld(meshes: readonly Mesh[]): BufferGeometry {
  const parts = meshes.map((m) => (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()).applyMatrix4(m.matrixWorld));
  const out = new BufferGeometry();
  for (const name of Object.keys(parts[0]!.attributes)) {
    const size = parts[0]!.getAttribute(name).itemSize;
    const data = new Float32Array(parts.reduce((n, g) => n + g.getAttribute(name).count * size, 0));
    let at = 0;
    for (const g of parts) {
      const a = g.getAttribute(name).array as Float32Array;
      data.set(a, at);
      at += a.length;
    }
    out.setAttribute(name, new BufferAttribute(data, size));
  }
  for (const g of parts) g.dispose();
  return out;
}

// ---------------------------------------------------------------- lamp glows

export interface LampGlow {
  x: number;
  y: number;
  z: number;
  color: Color;
  size: number;
  phase: number;
}

export interface LampField {
  mesh: Mesh;
  update(time: number): void;
  dispose(): void;
}

const LAMP_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float fogNear;
  uniform float fogFar;
  attribute vec3 aPos;
  attribute vec3 aColor;
  attribute vec2 aSize;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vFade;
  void main() {
    float size = aSize.x * (1.0 + sin(uTime * 2.2 + aSize.y) * 0.07);
    vec4 mvPosition = modelViewMatrix * vec4(aPos, 1.0);
    // Fade with the fog, and drop small glows that would only shimmer far away.
    vFade = (1.0 - smoothstep(fogNear, fogFar, -mvPosition.z)) * (1.0 - smoothstep(170.0, 240.0, -mvPosition.z));
    mvPosition.xy += position.xy * size;
    gl_Position = vFade > 0.0 ? projectionMatrix * mvPosition : vec4(2.0, 2.0, 2.0, 1.0);
    vUv = uv;
    vColor = aColor;
  }`;

const LAMP_FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vFade;
  void main() {
    vec4 tex = texture2D(uMap, vUv);
    gl_FragColor = vec4(vColor * tex.rgb, 0.55 * tex.a * vFade);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

/** The same soft additive glow as a lamp sprite, for hundreds of lamps in one draw call. */
export function lampField(lamps: readonly LampGlow[], map: Texture): LampField {
  const quad = new InstancedBufferGeometry();
  quad.setAttribute('position', new BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
  quad.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
  quad.setIndex([0, 1, 2, 0, 2, 3]);
  const pos = new Float32Array(lamps.length * 3);
  const color = new Float32Array(lamps.length * 3);
  const size = new Float32Array(lamps.length * 2);
  lamps.forEach((l, i) => {
    pos.set([l.x, l.y, l.z], i * 3);
    color.set([l.color.r, l.color.g, l.color.b], i * 3);
    size.set([l.size, l.phase], i * 2);
  });
  quad.setAttribute('aPos', new InstancedBufferAttribute(pos, 3));
  quad.setAttribute('aColor', new InstancedBufferAttribute(color, 3));
  quad.setAttribute('aSize', new InstancedBufferAttribute(size, 2));
  quad.instanceCount = lamps.length;
  const material = new ShaderMaterial({
    uniforms: UniformsUtils.merge([UniformsLib.fog, { uTime: { value: 0 }, uMap: { value: null } }]),
    vertexShader: LAMP_VERTEX, fragmentShader: LAMP_FRAGMENT, transparent: true, depthWrite: false, blending: AdditiveBlending,
    // Only so the renderer keeps fogNear and fogFar current.
    fog: true,
  });
  material.uniforms.uMap!.value = map;
  const mesh = new Mesh(quad, material);
  mesh.frustumCulled = false;
  return {
    mesh,
    update(time) {
      material.uniforms.uTime!.value = time;
    },
    dispose() {
      quad.dispose();
      material.dispose();
    },
  };
}
