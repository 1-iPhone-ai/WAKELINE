/**
 * Launch stations: a pad with a quiet marker light and, while someone is calling a squadmate
 * back, a tall beacon nearby squads can see, a progress ring and pulses; a burst on the return.
 */
import {
  AdditiveBlending, Color, CylinderGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, RingGeometry, ShaderMaterial,
  Sprite, SpriteMaterial,
} from 'three';
import type { BufferGeometry, Material, Texture } from 'three';
import type { Vec3 } from '../core/math';
import type { GameEvent } from '../sim/events';
import type { MapDef } from '../world/map';
import type { FrameContext } from './context';
import { fadingTube, GeoBuilder, lin } from './geometry';
import { Shape } from './particles';
import type { Particles } from './particles';

const IDLE_HEIGHT = 10;
const CALL_HEIGHT = 110;
/** A channel announced but never closed is dropped after this long. */
const CALL_TIMEOUT = 7;
const FLASH_TIME = 1.6;
const RINGS = 3;

const p = (x: number, y: number, z: number) => ({ x, y, z });

function padModel(): BufferGeometry {
  const g = new GeoBuilder();
  const navy = lin('#27395c');
  const ceramic = lin('#e6e0d3');
  g.cylinder(p(0, 0, 0), p(0, 0.18, 0), 0.75, 0.66, 8, navy);
  g.cylinder(p(0, 0.18, 0), p(0, 0.24, 0), 0.6, 0.6, 16, ceramic);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const x = Math.cos(a) * 0.5;
    const z = Math.sin(a) * 0.5;
    g.cylinder(p(x, 0.2, z), p(x * 0.55, 1.9, z * 0.55), 0.07, 0.04, 6, ceramic);
    g.cylinder(p(x * 0.62, 1.66, z * 0.62), p(x * 0.55, 1.9, z * 0.55), 0.06, 0.05, 6, lin('#f4a235'), 0.5);
  }
  g.cylinder(p(0, 0.2, 0), p(0, 1.2, 0), 0.14, 0.1, 8, navy);
  g.ellipsoid(0, 1.35, 0, 0.13, 0.17, 0.13, lin('#ffd27a'), 1, 10, 7);
  return g.build({ glow: true });
}

/** A light column: soft-edged, fading with height, and never fogged so far squads can see it. */
function beamMaterial(color: string): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { uColor: { value: new Color(color) }, uOpacity: { value: 1 } },
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      varying vec2 vNormal;
      varying float vHeight;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        vNormal = (mat3(modelMatrix) * normal).xz;
        vHeight = position.y + 0.5;
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec3 vWorld;
      varying vec2 vNormal;
      varying float vHeight;
      void main() {
        float facing = abs(dot(normalize(vNormal), normalize(cameraPosition.xz - vWorld.xz)));
        float a = uOpacity * pow(max(0.0, 1.0 - vHeight), 0.5) * smoothstep(0.0, 0.75, facing);
        gl_FragColor = vec4(uColor, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/** A flat ring on the pad that fills clockwise with the channel. */
function progressMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { uProgress: { value: 0 } },
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    vertexShader: /* glsl */ `
      varying vec3 vPos;
      void main() {
        vPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uProgress;
      varying vec3 vPos;
      void main() {
        float turn = fract(atan(vPos.x, -vPos.z) / 6.28318);
        float on = step(turn, uProgress);
        gl_FragColor = vec4(mix(vec3(0.15, 0.22, 0.36), vec3(1.0, 0.82, 0.35), on), mix(0.55, 1.0, on));
        #include <colorspace_fragment>
      }`,
  });
}

interface Pad {
  id: number;
  pos: Vec3;
  root: Group;
  idle: Mesh;
  beam: Mesh;
  core: Mesh;
  beamMaterial: ShaderMaterial;
  coreMaterial: ShaderMaterial;
  arc: Mesh;
  arcMaterial: ShaderMaterial;
  rings: Mesh[];
  pulse: Mesh;
  ringMaterial: MeshBasicMaterial;
  pulseMaterial: MeshBasicMaterial;
  burst: Sprite;
  /** Render time of a call still open, or -1. */
  calledAt: number;
  level: number;
  flash: number;
}

export class Stations {
  readonly group = new Group();
  private readonly pads: Pad[] = [];
  private pad: BufferGeometry | null = null;
  private readonly idleTube = fadingTube();
  private readonly callTube = new CylinderGeometry(0.09, 0.09, 1, 16, 1, true);
  private readonly ring = new RingGeometry(0.82, 1, 40).rotateX(-Math.PI / 2);
  private readonly arcRing = new RingGeometry(0.62, 0.78, 48).rotateX(-Math.PI / 2);
  private readonly idleMaterial = new MeshBasicMaterial({ color: '#ffb83d', vertexColors: true, transparent: true, opacity: 0.4, depthWrite: false });

  constructor(private readonly material: Material, private readonly particles: Particles, private readonly textures: { get(key: 'soft'): Texture }) {}

  loadMap(map: MapDef): void {
    this.clear();
    if (!map.stations.length) return;
    this.pad = padModel();
    for (const st of map.stations) {
      const root = new Group();
      root.position.set(st.pos.x, st.pos.y, st.pos.z);
      const pad = new Mesh(this.pad, this.material);
      pad.castShadow = true;
      pad.receiveShadow = true;
      const idle = new Mesh(this.idleTube, this.idleMaterial);
      idle.position.y = 1.4 + IDLE_HEIGHT / 2;
      idle.scale.set(1, IDLE_HEIGHT, 1);
      const beamColumn = beamMaterial('#ff9410');
      const coreColumn = beamMaterial('#fff1c4');
      const beam = new Mesh(this.callTube, beamColumn);
      const core = new Mesh(this.callTube, coreColumn);
      beam.renderOrder = core.renderOrder = 6;
      const arcMaterial = progressMaterial();
      const arc = new Mesh(this.arcRing, arcMaterial);
      arc.position.y = 0.27;
      const ringMaterial = new MeshBasicMaterial({ color: '#ffc14d', transparent: true, depthWrite: false, side: DoubleSide, fog: false });
      const rings = Array.from({ length: RINGS }, () => new Mesh(this.ring, ringMaterial));
      const pulseMaterial = ringMaterial.clone();
      const pulse = new Mesh(this.ring, pulseMaterial);
      pulse.name = 'ground-ring';
      const burst = new Sprite(new SpriteMaterial({ map: this.textures.get('soft'), color: '#ffe3a1', transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false }));
      burst.position.y = 2.2;
      root.add(pad, idle, beam, core, arc, pulse, burst, ...rings);
      this.group.add(root);
      this.pads.push({
        id: st.id, pos: st.pos, root, idle, beam, core, beamMaterial: beamColumn, coreMaterial: coreColumn, arc, arcMaterial, rings, pulse,
        ringMaterial, pulseMaterial, burst, calledAt: -1, level: 0, flash: 0,
      });
    }
    this.reset();
  }

  reset(): void {
    for (const s of this.pads) {
      s.calledAt = -1;
      s.level = 0;
      s.flash = 0;
      for (const m of [s.beam, s.core, s.arc, s.pulse, s.burst, ...s.rings]) m.visible = false;
      s.idle.visible = true;
    }
  }

  handle(events: readonly GameEvent[], ctx: FrameContext): void {
    for (const e of events) {
      if (e.t === 'station') {
        const s = this.pads.find((x) => x.id === e.station);
        if (s) s.calledAt = e.phase === 'start' ? ctx.time : -1;
      } else if (e.t === 'returned') {
        const s = this.nearest(e.pos);
        if (!s) continue;
        s.flash = 1;
        const calm = ctx.settings.access.reducedFlash;
        const count = Math.round((calm ? 10 : 36) * ctx.quality.density);
        for (let i = 0; i < count; i++) {
          const a = Math.random() * Math.PI * 2;
          const r = Math.random() * 0.6;
          this.particles.light.spawn({
            x: s.pos.x + Math.cos(a) * r, y: s.pos.y + 0.4 + Math.random() * 1.6, z: s.pos.z + Math.sin(a) * r,
            vx: Math.cos(a) * 2.2, vy: 7 + Math.random() * 9, vz: Math.sin(a) * 2.2, color: lin(i % 3 ? '#ffc14d' : '#fff1cf'),
            alpha: calm ? 0.6 : 1, life: 0.7 + Math.random() * 0.8, size: 0.14, size1: 0.02, drag: 1.2, gravity: -4, shape: Shape.Glow,
          });
        }
      }
    }
  }

  update(ctx: FrameContext): void {
    if (!this.pads.length) return;
    const { sim, dt, time, settings } = ctx;
    const calmMotion = settings.access.reducedMotion;
    const calmFlash = settings.access.reducedFlash;
    const strong = settings.access.highContrast ? 1.15 : 1;
    for (const s of this.pads) {
      const caller = sim.actors.find((a) => a.life === 'alive' && a.interaction?.kind === 'station' && a.interaction.targetId === s.id);
      const called = s.calledAt >= 0 && time - s.calledAt < CALL_TIMEOUT;
      const active = !!caller || called;
      const rate = active ? 9 : 3;
      s.level += ((active ? 1 : 0) - s.level) * (1 - Math.exp(-dt * rate));
      if (s.level < 0.01 && !active) s.level = 0;
      s.flash = Math.max(0, s.flash - dt / FLASH_TIME);
      const flash = s.flash * (calmFlash ? 0.35 : 1);
      const show = Math.max(s.level, s.flash > 0 ? 1 : 0);
      s.beam.visible = s.core.visible = show > 0;
      s.arc.visible = !!caller;
      s.pulse.visible = show > 0;
      for (const r of s.rings) r.visible = show > 0.05;
      s.idle.visible = show < 0.5;
      s.burst.visible = s.flash > 0 && !calmFlash;
      if (caller?.interaction) s.arcMaterial.uniforms.uProgress!.value = Math.min(1, caller.interaction.progress / Math.max(0.1, caller.interaction.duration));
      if (show <= 0) continue;

      const height = IDLE_HEIGHT + (CALL_HEIGHT - IDLE_HEIGHT) * show;
      const breathe = calmMotion || calmFlash ? 0 : Math.sin(time * 9) * 0.08;
      // Slim up close, wide enough to stay a few pixels across from the far side of the map.
      const distance = Math.hypot(ctx.camera.position.x - s.pos.x, ctx.camera.position.z - s.pos.z);
      const width = Math.min(9, Math.max(2.5, distance * 0.06));
      // The return flash swells the column and grows its burst; reduced motion holds both still.
      const swell = calmMotion ? 1 : 1 + flash;
      for (const [mesh, k] of [[s.beam, 1], [s.core, 0.35]] as const) {
        const w = width * k * swell * show;
        mesh.position.y = 1.4 + height / 2;
        mesh.scale.set(w, height, w);
      }
      s.beamMaterial.uniforms.uOpacity!.value = Math.min(1, (0.85 + breathe + flash * 0.15) * strong) * show;
      s.coreMaterial.uniforms.uOpacity!.value = show;
      s.ringMaterial.opacity = 0.8 * show;
      s.pulseMaterial.opacity = 0.4 * show * (s.flash > 0 ? s.flash : 1);
      for (let i = 0; i < s.rings.length; i++) {
        const u = calmMotion ? (i + 0.5) / RINGS : (time * 0.45 + i / RINGS) % 1;
        const ring = s.rings[i]!;
        ring.position.y = 2 + u * 34;
        const k = (1.4 + u * 0.8) * (1 - u * 0.35);
        ring.scale.set(k, 1, k);
      }
      // A widening ring on the ground, or a steady one with reduced motion (the flash only fades).
      const u = calmMotion ? 0.35 : (time * 0.8) % 1;
      const spread = calmMotion ? 0.5 : 1 - s.flash;
      const radius = s.flash > 0 ? 1 + spread * 9 : 1.2 + u * 5;
      s.pulse.position.y = 0.08;
      s.pulse.scale.set(radius, 1, radius);
      if (s.burst.visible) {
        const grow = 2 + spread * 9;
        s.burst.scale.set(grow, grow, 1);
        s.burst.material.opacity = s.flash * s.flash;
      }
    }
  }

  private nearest(at: Vec3): Pad | null {
    let best: Pad | null = null;
    let bestD = 6;
    for (const s of this.pads) {
      const d = Math.hypot(at.x - s.pos.x, at.z - s.pos.z);
      if (d < bestD) {
        best = s;
        bestD = d;
      }
    }
    return best;
  }

  private clear(): void {
    for (const s of this.pads) {
      this.group.remove(s.root);
      for (const m of [s.beamMaterial, s.coreMaterial, s.arcMaterial, s.ringMaterial, s.pulseMaterial, s.burst.material]) m.dispose();
    }
    this.pads.length = 0;
    this.pad?.dispose();
    this.pad = null;
  }

  dispose(): void {
    this.clear();
    for (const g of [this.idleTube, this.callTube, this.ring, this.arcRing]) g.dispose();
    this.idleMaterial.dispose();
  }
}
