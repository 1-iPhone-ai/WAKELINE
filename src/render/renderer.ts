/**
 * The 3D world renderer. Owns the WebGL context, the static world built from a map, everything
 * driven by simulation state and events, the camera, and hosts the first-person viewmodel pass.
 */
import {
  BatchedMesh, BufferAttribute, BufferGeometry, DirectionalLight, Fog, Group, HemisphereLight, NeutralToneMapping,
  PCFShadowMap, Points, Scene, ShaderMaterial, Vector3, WebGLRenderer,
} from 'three';
import type { Mesh } from 'three';
import type { GameRenderer, ViewState } from '../app/contracts';
import { DT } from '../config/game';
import { defaultSettings } from '../config/settings';
import type { Settings } from '../config/settings';
import type { GameEvent } from '../sim/events';
import type { Sim } from '../sim/sim';
import type { MapDef } from '../world/map';
import { CameraRig } from './camera';
import { Characters } from './characters';
import { Clouds } from './clouds';
import { QUALITY } from './context';
import type { FrameContext, QualityPreset } from './context';
import { createDecor } from './decor';
import type { DecorView } from './decor';
import { Devices } from './devices';
import { DiveEffects } from './dive';
import { createDoors } from './doors';
import type { DoorView } from './doors';
import { Effects } from './effects';
import { addBrushes, analyzeMap, MeshBuckets } from './map-mesh';
import type { MapInfo } from './map-mesh';
import { MaterialLibrary } from './materials';
import { ScreenHaze } from './overlay';
import { Pickups } from './pickups';
import { Pings } from './pings';
import { Ribbons } from './ribbons';
import { LaunchRailView } from './rail';
import { createSigns } from './signs';
import type { SignView } from './signs';
import { createSky, SUN_DIRECTION } from './sky';
import type { SkyView } from './sky';
import { Stations } from './stations';
import { TextureLibrary } from './textures';
import { createViewModel } from './viewmodel';
import { Wakes } from './wakes';
import { SaltFront } from './zone';

/** Maps wider than this are chunked, batched and given their own fog and shadow handling. */
const LARGE_MAP = 220;
/** Half-size of the sun shadow window on maps too large to cover at once. */
const SHADOW_SPAN = 48;
/** Eye heights above which a large map is shadowed whole, and below which it goes back to a window. */
const AIR_SHADOW_UP = 40;
const AIR_SHADOW_DOWN = 28;
const MOTES = 320;

/** Round, soft salt grains that fade out before they get close enough to read as blobs. */
const MOTE_VERTEX = /* glsl */ `
  uniform float uScale;
  varying float vFade;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float d = -mv.z;
    vFade = smoothstep(1.2, 3.0, d) * (1.0 - smoothstep(8.0, 12.0, d));
    gl_PointSize = clamp(uScale * 0.022 / max(d, 0.1), 1.0, 6.0);
    gl_Position = projectionMatrix * mv;
  }`;

const MOTE_FRAGMENT = /* glsl */ `
  varying float vFade;
  void main() {
    float a = (1.0 - smoothstep(0.2, 0.5, length(gl_PointCoord - 0.5))) * vFade * 0.7;
    if (a < 0.01) discard;
    gl_FragColor = vec4(1.0, 0.96, 0.87, a);
    #include <colorspace_fragment>
  }`;

interface World {
  map: MapDef;
  info: MapInfo;
  root: Group;
  meshes: Mesh[];
  decor: DecorView;
  doors: DoorView;
  signs: SignView;
  sky: SkyView;
}

class WorldRenderer implements GameRenderer {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly rig = new CameraRig();
  private readonly textures: TextureLibrary;
  private readonly materials: MaterialLibrary;
  private readonly hemi = new HemisphereLight('#d6ebff', '#c3ab88', 1.75);
  private readonly sun = new DirectionalLight('#ffefd2', 2.3);
  private readonly ribbons: Ribbons;
  private readonly effects: Effects;
  private readonly characters: Characters;
  private readonly wakes: Wakes;
  private readonly devices: Devices;
  private readonly pickups: Pickups;
  private readonly stations: Stations;
  private readonly rail: LaunchRailView;
  private readonly dive = new DiveEffects();
  private airShadow = false;
  private readonly clouds: Clouds;
  private readonly front: SaltFront;
  private readonly pings = new Pings();
  private readonly haze: ScreenHaze;
  private readonly viewmodel = createViewModel();
  private readonly motes: Points;
  private readonly moteMaterial = new ShaderMaterial({
    uniforms: { uScale: { value: 600 } }, vertexShader: MOTE_VERTEX, fragmentShader: MOTE_FRAGMENT, transparent: true, depthWrite: false,
  });
  private settings: Settings = defaultSettings();
  private quality: QualityPreset = QUALITY.medium;
  private world: World | null = null;
  private sim: Sim | null = null;
  private clock = 0;
  private width = 1;
  private height = 1;
  private readonly shadowCenter = new Vector3(Infinity, 0, 0);
  private readonly probe = new Vector3();
  private shadowStale = false;
  private lost = false;
  private readonly canvas: HTMLCanvasElement;
  private readonly onContextLost = (e: Event): void => {
    e.preventDefault();
    this.lost = true;
  };
  private readonly onContextRestored = (): void => {
    this.lost = false;
    this.shadowCenter.x = Infinity;
  };
  private frameStats = { drawCalls: 0, triangles: 0 };
  /** Reused every frame; `sim` is assigned before the first read. */
  private readonly frame: FrameContext;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.autoClear = false;
    this.renderer.info.autoReset = false;
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.textures = new TextureLibrary(Math.min(8, this.renderer.capabilities.getMaxAnisotropy()));
    this.materials = new MaterialLibrary(this.textures);

    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.035;
    this.sun.shadow.radius = 2.5;
    this.scene.add(this.hemi, this.sun, this.sun.target);

    this.ribbons = new Ribbons(this.materials.time);
    this.effects = new Effects(this.textures, this.materials.time);
    this.characters = new Characters(this.textures);
    this.wakes = new Wakes(this.ribbons, this.effects.particles.light);
    this.devices = new Devices(this.materials.trim, this.textures, this.materials.time, this.ribbons, this.effects.particles.light);
    this.pickups = new Pickups(this.materials.trim, this.effects.particles);
    this.stations = new Stations(this.materials.trim, this.effects.particles, this.textures);
    this.rail = new LaunchRailView(this.materials.trim, this.textures);
    this.clouds = new Clouds(this.textures.get('smoke'));
    this.front = new SaltFront(this.textures.get('smoke'));
    this.haze = new ScreenHaze(this.textures.get('smoke'));
    this.frame = {
      sim: null as unknown as Sim, viewer: null, hiddenId: -1, viewerSquad: 0, homeSquad: 0, spectating: false, camera: this.rig.camera,
      alpha: 0, dt: 0, time: 0, simTime: 0, settings: this.settings, quality: this.quality,
    };
    this.motes = this.createMotes();
    this.scene.add(
      this.effects.group, this.characters.group, this.ribbons.mesh, this.devices.group, this.pickups.group,
      this.stations.group, this.rail.group, this.dive.group, this.clouds.group, this.front.group, this.pings.group,
      this.haze.mesh, this.motes,
    );

    canvas.addEventListener('webglcontextlost', this.onContextLost);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored);
    this.applyQuality();
    this.resize(canvas.clientWidth || canvas.width || 1280, canvas.clientHeight || canvas.height || 720);
  }

  /** Salt grains drifting in a box that wraps around the camera. */
  private createMotes(): Points {
    const geometry = new BufferGeometry();
    const positions = new Float32Array(MOTES * 3);
    for (let i = 0; i < positions.length; i++) positions[i] = (Math.random() - 0.5) * 24;
    geometry.setAttribute('position', new BufferAttribute(positions, 3));
    const points = new Points(geometry, this.moteMaterial);
    points.frustumCulled = false;
    return points;
  }

  private updateMotes(dt: number): void {
    const count = this.settings.access.extraEffects ? this.quality.motes : 0;
    this.motes.visible = count > 0;
    if (!count) return;
    const geometry = this.motes.geometry;
    geometry.setDrawRange(0, count);
    if (dt <= 0) return;
    const attribute = geometry.getAttribute('position') as BufferAttribute;
    const a = attribute.array as Float32Array;
    const c = this.rig.camera.position;
    const t = this.clock;
    for (let i = 0; i < count; i++) {
      const k = i * 3;
      let x = a[k]! + (0.55 + Math.sin(t * 0.7 + i) * 0.2) * dt;
      let y = a[k + 1]! + Math.sin(t * 0.9 + i * 2.7) * 0.12 * dt - 0.03 * dt;
      let z = a[k + 2]! + (0.2 + Math.cos(t * 0.5 + i) * 0.2) * dt;
      // Keep each grain within 12 m of the eye.
      x = c.x + ((((x - c.x + 12) % 24) + 24) % 24) - 12;
      y = c.y + ((((y - c.y + 6) % 12) + 12) % 12) - 6;
      z = c.z + ((((z - c.z + 12) % 24) + 24) % 24) - 12;
      a[k] = x;
      a[k + 1] = y;
      a[k + 2] = z;
    }
    attribute.needsUpdate = true;
  }

  // ------------------------------------------------------------ map

  private unloadWorld(): void {
    const w = this.world;
    if (!w) return;
    this.scene.remove(w.root);
    for (const m of w.meshes) {
      if (m instanceof BatchedMesh) m.dispose();
      else m.geometry.dispose();
    }
    w.decor.dispose();
    w.doors.dispose();
    w.signs.dispose();
    w.sky.dispose();
    this.world = null;
  }

  loadMap(map: MapDef): void {
    this.unloadWorld();
    const info = analyzeMap(map);
    const large = info.extent > LARGE_MAP;
    const buckets = new MeshBuckets(large ? 110 : 0);
    addBrushes(map, buckets);
    const decor = createDecor(map, buckets, this.materials, large);
    const meshes = buckets.finalize(this.materials);
    const doors = createDoors(map, this.materials);
    const signs = createSigns(map, Math.min(8, this.renderer.capabilities.getMaxAnisotropy()));
    const sky = createSky(map, info, this.textures);
    const root = new Group();
    root.add(sky.group, ...meshes, decor.group, doors.group, signs.group);
    this.scene.add(root);
    this.scene.fog = new Fog(map.sky.horizon, map.sky.fogNear, map.sky.fogFar);
    this.renderer.setClearColor(map.sky.horizon);
    this.world = { map, info, root, meshes, decor, doors, signs, sky };
    this.rig.setWorld(info, large);
    this.stations.loadMap(map);
    this.front.setGround(info.groundY, large);
    this.airShadow = false;
    this.setupShadow();
    this.resetEffects();
    this.renderer.compile(this.scene, this.rig.camera);
  }

  private setupShadow(): void {
    const info = this.world?.info;
    if (!info) return;
    const air = this.airShadow;
    const span = air ? info.extent * 0.71 : info.extent <= 130 ? info.extent * 0.62 + 4 : SHADOW_SPAN;
    const camera = this.sun.shadow.camera;
    camera.left = camera.bottom = -span;
    camera.right = camera.top = span;
    camera.near = 1;
    camera.far = air ? info.extent * 1.6 : 260;
    camera.updateProjectionMatrix();
    // Coarser texels need more bias to stay clean.
    this.sun.shadow.normalBias = air ? 0.35 : 0.035;
    this.sun.shadow.bias = air ? -0.0003 : -0.0006;
    this.shadowCenter.x = Infinity;
  }

  /** How far the sun sits from the middle of the shadow window. */
  private get sunDistance(): number {
    return this.airShadow ? this.world!.info.extent * 0.8 : 120;
  }

  /** Keep the shadow window over the view; 'static' quality redraws only when it moves. */
  private updateShadow(): void {
    const info = this.world?.info;
    if (!info || this.quality.shadows === 'none') return;
    const camera = this.rig.camera;
    const target = this.probe;
    // From high over a large map one bake covers everything, instead of a window chasing the dive.
    const air = info.extent > LARGE_MAP && camera.position.y - info.groundY > (this.airShadow ? AIR_SHADOW_DOWN : AIR_SHADOW_UP);
    if (air !== this.airShadow) {
      this.airShadow = air;
      this.setupShadow();
    }
    if (info.extent <= 130 || air) target.copy(info.center);
    else if (this.quality.shadows === 'static') {
      // Centred on the eye and moved only once it has travelled well away, so redraws stay rare.
      const c = this.shadowCenter;
      if (Math.hypot(camera.position.x - c.x, camera.position.z - c.z) < 16) return;
      target.set(camera.position.x, info.groundY, camera.position.z);
    } else {
      camera.getWorldDirection(target);
      target.multiplyScalar(SHADOW_SPAN * 0.55).add(camera.position);
      // Snap so shadows do not shimmer as the window moves.
      target.set(Math.round(target.x / 14) * 14, info.groundY, Math.round(target.z / 14) * 14);
    }
    if (target.distanceToSquared(this.shadowCenter) > 0.25) {
      this.shadowCenter.copy(target);
      this.sun.target.position.copy(target);
      this.sun.position.copy(SUN_DIRECTION).multiplyScalar(this.sunDistance).add(target);
      this.sun.target.updateMatrixWorld();
      this.shadowStale = this.quality.shadows === 'static';
    }
  }

  /**
   * Draw a static shadow map with everything that moves hidden, so nothing leaves a ghost
   * behind. The colour pass it triggers is clipped to one pixel and overwritten right after.
   */
  private bakeShadows(world: World): void {
    const moving = [this.characters.group, this.devices.group, this.pickups.group, world.doors.group, ...world.decor.moving];
    for (const o of moving) o.visible = false;
    const renderer = this.renderer;
    renderer.shadowMap.needsUpdate = true;
    renderer.setScissor(0, 0, 1, 1);
    renderer.setScissorTest(true);
    renderer.render(this.scene, this.rig.camera);
    renderer.setScissorTest(false);
    for (const o of moving) o.visible = true;
    this.shadowStale = false;
  }

  // ------------------------------------------------------------ settings

  applySettings(settings: Settings): void {
    this.settings = settings;
    this.applyQuality();
  }

  private applyQuality(): void {
    const quality = QUALITY[this.settings.video.quality];
    const changed = quality !== this.quality;
    this.quality = quality;
    this.effects.setQuality(quality);
    const casts = quality.shadows !== 'none';
    this.sun.castShadow = casts;
    this.renderer.shadowMap.autoUpdate = quality.shadows === 'dynamic';
    if (changed || this.sun.shadow.mapSize.width !== quality.shadowSize) {
      this.sun.shadow.mapSize.set(quality.shadowSize, quality.shadowSize);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    // Characters and loose gear only cast when shadows are redrawn every frame.
    this.shadowCenter.x = Infinity;
    this.updateSize();
  }

  private updateSize(): void {
    const scale = Math.max(0.35, Math.min(1, this.settings.video.resolutionScale));
    const ratio = Math.min(typeof devicePixelRatio === 'number' ? devicePixelRatio : 1, this.quality.pixelRatio) * scale;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(this.width, this.height, false);
    this.rig.setSize(this.width, this.height);
    this.moteMaterial.uniforms.uScale!.value = this.height * ratio;
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.updateSize();
  }

  // ------------------------------------------------------------ frame

  render(sim: Sim, view: ViewState, events: readonly GameEvent[], dt: number): void {
    if (this.lost) return;
    // Every round builds a fresh MapDef, so compare ids rather than objects to avoid rebuilding.
    if (this.world?.map.id !== sim.map.id) this.loadMap(sim.map);
    if (sim !== this.sim) {
      this.sim = sim;
      this.resetEffects();
    }
    const world = this.world!;
    const settings = this.settings;
    this.clock += dt;
    this.materials.time.value = this.clock;

    const actor = sim.actor(view.actorId) ?? null;
    const viewer = view.cinematic ? null : actor;
    if (viewer) this.rig.follow(sim, viewer, view, settings, dt, this.clock);
    else this.rig.cinematic(world.info, view.cinematic?.t ?? this.clock);
    const camera = this.rig.camera;

    const ctx = this.frame;
    ctx.sim = sim;
    ctx.viewer = viewer;
    ctx.hiddenId = viewer ? viewer.id : -1;
    ctx.viewerSquad = actor?.squad ?? 0;
    ctx.homeSquad = sim.actors.find((a) => a.human)?.squad ?? ctx.viewerSquad;
    ctx.spectating = view.spectating;
    ctx.alpha = view.alpha;
    ctx.dt = dt;
    ctx.time = this.clock;
    ctx.simTime = Math.max(0, sim.time - (1 - view.alpha) * DT);
    ctx.settings = settings;
    ctx.quality = this.quality;

    // Events first so this frame's poses and particles include them.
    this.effects.handle(events, ctx);
    this.characters.handle(events, settings.access.reducedFlash);
    this.stations.handle(events, ctx);
    for (const e of events) if (e.t === 'sensor') this.devices.pulse(e.device, this.clock);
    if (this.effects.shake > 0) {
      this.rig.addShake(this.effects.shake);
      this.effects.shake = 0;
    }

    world.doors.update(sim, dt);
    world.decor.update(this.clock);
    world.signs.update(camera);
    this.characters.update(ctx);
    this.ribbons.begin(settings.access.highContrast);
    this.wakes.update(ctx);
    this.devices.update(ctx);
    this.ribbons.end();
    this.pickups.update(ctx);
    this.stations.update(ctx);
    this.rail.update(ctx);
    this.dive.update(ctx);
    this.clouds.update(ctx);
    this.front.update(ctx);
    this.pings.update(ctx);
    this.effects.update(ctx);
    this.effects.particles.flush();
    this.updateMotes(dt);
    const p = camera.position;
    this.haze.update(
      view.cinematic ? 0 : this.clouds.immersion(sim, p.x, p.y, p.z, ctx.simTime),
      view.cinematic ? 0 : this.front.exposure(ctx, p.x, p.z),
      settings.access.reducedMotion ? 0 : this.clock,
    );
    this.updateFog(world);
    this.updateShadow();
    if (this.shadowStale) this.bakeShadows(world);

    const renderer = this.renderer;
    renderer.info.reset();
    renderer.clear();
    renderer.render(this.scene, camera);

    const show = !view.cinematic && !view.spectating && !!viewer && (viewer.life === 'alive' || viewer.life === 'downed');
    this.viewmodel.setVisible(show);
    if (show) this.viewmodel.update(sim, viewer, events, dt, settings);
    renderer.clearDepth();
    this.viewmodel.render(renderer, camera.aspect);
    this.frameStats.drawCalls = renderer.info.render.calls;
    this.frameStats.triangles = renderer.info.render.triangles;
  }

  /** On a large map the haze draws back as the eye climbs, so districts read from the air. */
  private updateFog(world: World): void {
    const fog = this.scene.fog;
    if (!(fog instanceof Fog) || world.info.extent <= LARGE_MAP) return;
    const k = Math.max(0, Math.min(1, (this.rig.camera.position.y - world.info.groundY - 12) / 70));
    fog.near = world.map.sky.fogNear * (1 + 0.9 * k);
    fog.far = world.map.sky.fogFar * (1 + 0.6 * k);
  }

  // ------------------------------------------------------------ rest of the contract

  project(x: number, y: number, z: number): { x: number; y: number; visible: boolean; behind: boolean } {
    return this.rig.project(x, y, z);
  }

  stats(): { drawCalls: number; triangles: number } {
    return { drawCalls: this.frameStats.drawCalls, triangles: this.frameStats.triangles };
  }

  resetEffects(): void {
    this.effects.reset();
    this.characters.reset();
    this.devices.reset();
    this.pickups.reset();
    this.stations.reset();
    this.rail.reset();
    this.dive.reset();
    this.clouds.reset();
    this.pings.reset();
    this.world?.doors.reset();
    this.rig.reset();
  }

  dispose(): void {
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.unloadWorld();
    this.viewmodel.dispose();
    this.effects.dispose();
    this.characters.dispose();
    this.devices.dispose();
    this.pickups.dispose();
    this.stations.dispose();
    this.rail.dispose();
    this.dive.dispose();
    this.clouds.dispose();
    this.pings.dispose();
    this.ribbons.dispose();
    this.front.dispose();
    this.haze.dispose();
    this.motes.geometry.dispose();
    this.moteMaterial.dispose();
    this.materials.dispose();
    this.textures.dispose();
    this.sun.shadow.map?.dispose();
    this.renderer.dispose();
  }
}

export function createRenderer(canvas: HTMLCanvasElement): GameRenderer {
  return new WorldRenderer(canvas);
}
