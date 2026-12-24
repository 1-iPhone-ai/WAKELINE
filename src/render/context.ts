/** Per-frame data shared by the renderer's parts, and the quality presets. */
import type { PerspectiveCamera } from 'three';
import type { Settings, VideoSettings } from '../config/settings';
import type { Sim } from '../sim/sim';
import type { Actor } from '../sim/types';

export interface QualityPreset {
  /** Upper bound on the device pixel ratio. */
  pixelRatio: number;
  /** 'static': only the world casts, redrawn when the shadow window moves. */
  shadows: 'none' | 'static' | 'dynamic';
  shadowSize: number;
  /** Particle pool size (each of dust and light). */
  particles: number;
  /** Multiplier on decorative particle counts. */
  density: number;
  decals: number;
  itemDistance: number;
  flashLights: number;
  motes: number;
  cloudPuffs: number;
}

export const QUALITY: Record<VideoSettings['quality'], QualityPreset> = {
  low: {
    pixelRatio: 1, shadows: 'none', shadowSize: 512, particles: 700, density: 0.45, decals: 32, itemDistance: 45,
    flashLights: 0, motes: 0, cloudPuffs: 46,
  },
  medium: {
    pixelRatio: 1.5, shadows: 'static', shadowSize: 2048, particles: 1600, density: 1, decals: 96, itemDistance: 70,
    flashLights: 0, motes: 180, cloudPuffs: 80,
  },
  high: {
    pixelRatio: 2, shadows: 'dynamic', shadowSize: 2048, particles: 3200, density: 1.4, decals: 160, itemDistance: 110,
    flashLights: 2, motes: 320, cloudPuffs: 120,
  },
};

export interface FrameContext {
  sim: Sim;
  /** Actor whose eyes the camera uses, or null in the title orbit. */
  viewer: Actor | null;
  /** Actor whose body must not be drawn (-1 in the title orbit). */
  hiddenId: number;
  viewerSquad: number;
  /** The squad painted as yours: the local player's, also while you watch through someone else. */
  homeSquad: number;
  spectating: boolean;
  camera: PerspectiveCamera;
  alpha: number;
  dt: number;
  /** Render clock in seconds, drives purely visual animation. */
  time: number;
  /** Simulation time of the rendered moment. */
  simTime: number;
  settings: Settings;
  quality: QualityPreset;
}
