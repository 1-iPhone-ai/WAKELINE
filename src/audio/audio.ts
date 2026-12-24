/**
 * Event-driven audio hooks. Only locally supplied, cleared files are played: add them under
 * public/audio/ and list them in public/audio/manifest.json ({ "cue.id": "file.ogg" }).
 * With no manifest the game stays silent and the HUD shows directional indicators instead.
 */
import type { AudioSystem } from '../app/contracts';
import type { Settings } from '../config/settings';
import type { Vec3 } from '../core/math';
import { WEAPON_IDS } from '../config/weapons';
import type { GameEvent } from '../sim/events';
import type { Sim } from '../sim/sim';

export const CUES: string[] = [
  'step.run', 'step.sprint', 'step.crouch', 'move.jump', 'move.land', 'move.slide', 'move.mantle', 'move.vault',
  'move.rebound', 'move.cable', 'wake.launch', 'wake.ride',
  ...WEAPON_IDS.map((w) => `shot.${w}`), 'weapon.reload', 'weapon.dry', 'weapon.swap', 'weapon.melee',
  'hit.flesh', 'hit.shield', 'hit.head', 'shield.break', 'down', 'elim', 'revive.start', 'revive.done',
  'heal.start', 'heal.done', 'throw', 'explosion', 'cloud', 'device.deploy', 'device.destroyed', 'device.trip',
  'sensor.ping', 'ping', 'door', 'pickup', 'station.start', 'station.cancel', 'station.done', 'station.return',
  'salt.front', 'round.start', 'round.end',
];

interface Positional {
  cue: string;
  pos?: Vec3;
  gain: number;
  /** Only this squad hears it: its marks and device reports, not something in the world. */
  squad?: number;
}

export function cuesFor(e: GameEvent, sim: Sim | null): Positional[] {
  switch (e.t) {
    case 'footstep':
      return [{ cue: e.loud >= 20 ? 'step.sprint' : e.loud <= 5 ? 'step.crouch' : 'step.run', pos: e.pos, gain: Math.min(1, e.loud / 24) }];
    case 'sound': {
      const map: Record<string, string> = {
        jump: 'move.jump', land: 'move.land', slide: 'move.slide', mantle: 'move.mantle', vault: 'move.vault',
        rebound: 'move.rebound', cableOn: 'move.cable', cableOff: 'move.cable', melee: 'weapon.melee', throw: 'throw',
        draw: 'weapon.swap', holster: 'weapon.swap', climb: 'move.mantle',
      };
      return [{ cue: map[e.kind] ?? 'move.jump', pos: e.pos, gain: 0.6 }];
    }
    case 'shot':
      return [{ cue: `shot.${e.weapon}`, pos: e.pos, gain: 1 }];
    case 'shieldBreak':
      return [{ cue: 'shield.break', pos: e.pos, gain: 1 }];
    case 'hit':
      return [{ cue: e.part === 'head' ? 'hit.head' : e.shield > 0 ? 'hit.shield' : 'hit.flesh', pos: e.pos, gain: 0.7 }];
    case 'down':
      return [{ cue: 'down', pos: e.pos, gain: 1 }];
    case 'elim':
      return [{ cue: 'elim', pos: e.pos, gain: 0.8 }];
    case 'reviveStart':
      return [{ cue: 'revive.start', pos: e.pos, gain: 0.8 }];
    case 'revived':
      return [{ cue: 'revive.done', pos: e.pos, gain: 0.8 }];
    case 'explosion':
      return [{ cue: 'explosion', pos: e.pos, gain: 1 }];
    case 'cloud':
      return [{ cue: 'cloud', pos: e.pos, gain: 0.7 }];
    case 'device':
      return e.phase === 'deploy' || e.phase === 'destroyed'
        ? [{ cue: e.phase === 'deploy' ? 'device.deploy' : 'device.destroyed', pos: e.pos, gain: 0.7 }]
        : [];
    case 'trip':
      return [{ cue: 'device.trip', pos: e.pos, gain: 1 }];
    case 'wakeStart':
      return [{ cue: 'wake.launch', pos: e.pos, gain: 0.8 }];
    case 'zone':
      return [{ cue: 'salt.front', gain: 0.9 }];
    case 'door':
      return [{ cue: 'door', pos: e.pos, gain: 0.7 }];
    // What is heard of a call-back is also shown: the feed line, the station's beam and the map mark.
    case 'station':
      return [{ cue: `station.${e.phase}`, pos: e.pos, gain: e.phase === 'cancel' ? 0.7 : 1 }];
    case 'returned':
      return [{ cue: 'station.return', pos: e.pos, gain: 0.9 }];
    case 'heal':
      return e.phase === 'start' ? [{ cue: 'heal.start', pos: e.pos, gain: 0.5 }] : e.phase === 'done' ? [{ cue: 'heal.done', pos: e.pos, gain: 0.5 }] : [];
    case 'round':
      return [{ cue: e.phase === 'start' ? 'round.start' : 'round.end', gain: 0.8 }];
    case 'reload': {
      const a = sim?.actor(e.actor);
      return e.phase === 'start' && a ? [{ cue: 'weapon.reload', pos: a.pos, gain: 0.5 }] : [];
    }
    case 'dryFire': {
      const a = sim?.actor(e.actor);
      return a ? [{ cue: 'weapon.dry', pos: a.pos, gain: 0.5 }] : [];
    }
    case 'wakeRide': {
      const a = sim?.actor(e.rider);
      return a ? [{ cue: 'wake.ride', pos: a.pos, gain: 0.6 }] : [];
    }
    case 'pickup':
      return [{ cue: 'pickup', pos: e.pos, gain: 0.5 }];
    case 'sensor':
      return [{ cue: 'sensor.ping', pos: e.pos, gain: 0.6, squad: e.squad }];
    case 'ping':
      return [{ cue: 'ping', gain: 0.6, squad: e.squad }];
    default:
      return [];
  }
}

export function createAudio(baseUrl: string = './audio/'): AudioSystem {
  let ctx: AudioContext | null = null;
  const buffers = new Map<string, AudioBuffer>();
  let manifest: Record<string, string> = {};
  let loading: Promise<void> | null = null;
  let volume = 1;

  const load = async () => {
    try {
      const res = await fetch(`${baseUrl}manifest.json`);
      if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return;
      manifest = (await res.json()) as Record<string, string>;
      ctx = new AudioContext();
      for (const [cue, file] of Object.entries(manifest)) {
        const data = await (await fetch(`${baseUrl}${file}`)).arrayBuffer();
        buffers.set(cue, await ctx.decodeAudioData(data));
      }
    } catch {
      manifest = {};
    }
  };

  return {
    handle(events, sim, listener) {
      loading ??= typeof window === 'undefined' ? Promise.resolve() : load();
      if (!ctx || buffers.size === 0) return;
      const me = sim?.actor(listener);
      if (me) {
        const l = ctx.listener;
        l.positionX.value = me.pos.x;
        l.positionY.value = me.pos.y + 1.6;
        l.positionZ.value = me.pos.z;
        l.forwardX.value = -Math.sin(me.yaw);
        l.forwardZ.value = -Math.cos(me.yaw);
      }
      for (const e of events) {
        for (const c of cuesFor(e, sim)) {
          const buffer = buffers.get(c.cue);
          if (!buffer || (c.squad !== undefined && c.squad !== me?.squad)) continue;
          const src = ctx.createBufferSource();
          src.buffer = buffer;
          const gain = ctx.createGain();
          gain.gain.value = c.gain * volume;
          src.connect(gain);
          if (c.pos) {
            const pan = new PannerNode(ctx, { distanceModel: 'inverse', refDistance: 4, maxDistance: 120, rolloffFactor: 1.2 });
            pan.positionX.value = c.pos.x;
            pan.positionY.value = c.pos.y;
            pan.positionZ.value = c.pos.z;
            gain.connect(pan).connect(ctx.destination);
          } else gain.connect(ctx.destination);
          src.start();
        }
      }
    },
    applySettings(_s: Settings) {
      volume = 1;
    },
    missingCues: () => CUES.filter((c) => !manifest[c]),
    dispose() {
      void ctx?.close();
      ctx = null;
    },
  };
}
