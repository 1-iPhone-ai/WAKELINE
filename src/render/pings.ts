/** Squad ping marks: a distinct icon per meaning, a ground ring and a thin locator beam. */
import {
  AdditiveBlending, CanvasTexture, CylinderGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, RingGeometry,
  Sprite, SpriteMaterial, SRGBColorSpace,
} from 'three';
import type { PingMark, PingMarkKind } from '../sim/types';
import type { FrameContext } from './context';

const COLOR: Record<PingMarkKind, string> = {
  route: '#6fe8ff', item: '#ffd23f', door: '#9fd0ff', enemy: '#ff4d3d', ally: '#38e0c0', danger: '#ff9a2e',
  regroup: '#38e0c0', hold: '#a9c1ff', push: '#ff8fd0', ammo: '#ffd23f', defend: '#8fb6ff', revive: '#7dff9b',
};

/** Draw a white-outlined glyph on a 128px canvas, one shape per meaning. */
function icon(kind: PingMarkKind, hollow: boolean): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const g = canvas.getContext('2d')!;
  g.translate(64, 64);
  g.lineJoin = 'round';
  g.lineCap = 'round';
  const color = COLOR[kind];
  const paint = () => {
    g.lineWidth = 16;
    g.strokeStyle = 'rgba(12,22,40,0.85)';
    g.stroke();
    if (hollow) {
      g.setLineDash([11, 9]);
      g.lineWidth = 7;
      g.strokeStyle = color;
      g.stroke();
      g.setLineDash([]);
    } else {
      g.fillStyle = color;
      g.fill();
      g.lineWidth = 4;
      g.strokeStyle = '#ffffff';
      g.stroke();
    }
  };
  const poly = (points: number[][]) => {
    g.beginPath();
    points.forEach(([x, y], i) => (i ? g.lineTo(x!, y!) : g.moveTo(x!, y!)));
    g.closePath();
    paint();
  };
  const ngon = (n: number, r: number, turn: number) =>
    poly(Array.from({ length: n }, (_, i) => [Math.cos(turn + (i / n) * Math.PI * 2) * r, Math.sin(turn + (i / n) * Math.PI * 2) * r]));
  const mark = (draw: () => void) => {
    g.strokeStyle = '#ffffff';
    g.fillStyle = '#ffffff';
    g.lineWidth = 9;
    draw();
  };
  const line = (x0: number, y0: number, x1: number, y1: number) => {
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
    g.stroke();
  };
  switch (kind) {
    case 'enemy':
      poly([[-42, -30], [42, -30], [0, 44]]);
      if (!hollow) mark(() => { g.beginPath(); g.arc(0, -8, 9, 0, 7); g.fill(); });
      break;
    case 'danger':
      ngon(8, 44, Math.PI / 8);
      mark(() => { line(0, -20, 0, 6); g.beginPath(); g.arc(0, 22, 6, 0, 7); g.fill(); });
      break;
    case 'route':
      poly([[0, -44], [38, -4], [18, -4], [0, -23], [-18, -4], [-38, -4]]);
      poly([[0, -6], [38, 34], [18, 34], [0, 15], [-18, 34], [-38, 34]]);
      break;
    case 'item':
      ngon(4, 44, -Math.PI / 2);
      mark(() => { g.fillRect(-9, -9, 18, 18); });
      break;
    case 'door':
      poly([[-28, 42], [-28, -40], [28, -40], [28, 42]]);
      mark(() => { line(0, -28, 0, 30); line(-12, 2, -12, 8); line(12, 2, 12, 8); });
      break;
    case 'ally':
      ngon(24, 38, 0);
      mark(() => { g.beginPath(); g.arc(0, 0, 11, 0, 7); g.fill(); });
      break;
    case 'revive':
      poly([[-14, -42], [14, -42], [14, -14], [42, -14], [42, 14], [14, 14], [14, 42], [-14, 42], [-14, 14], [-42, 14], [-42, -14], [-14, -14]]);
      break;
    case 'regroup':
      ngon(24, 42, 0);
      mark(() => {
        for (let i = 0; i < 4; i++) {
          g.save();
          g.rotate((i * Math.PI) / 2);
          line(0, -30, 0, -13);
          line(-8, -20, 0, -12);
          line(8, -20, 0, -12);
          g.restore();
        }
      });
      break;
    case 'hold':
      ngon(6, 44, 0);
      mark(() => { line(-10, -16, -10, 16); line(10, -16, 10, 16); });
      break;
    case 'push':
      poly([[-40, -32], [0, 0], [-40, 32], [-40, 12], [-24, 0], [-40, -12]]);
      poly([[0, -32], [42, 0], [0, 32], [0, 12], [18, 0], [0, -12]]);
      break;
    case 'ammo':
      for (const x of [-26, 0, 26]) poly([[x - 9, 38], [x - 9, -16], [x, -38], [x + 9, -16], [x + 9, 38]]);
      break;
    case 'defend':
      poly([[0, -44], [38, -28], [30, 20], [0, 44], [-30, 20], [-38, -28]]);
      mark(() => { line(0, -22, 0, 18); });
      break;
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

interface PingView {
  root: Group;
  sprite: Sprite;
  spriteMaterial: SpriteMaterial;
  ring: Mesh;
  beam: Mesh;
  materials: MeshBasicMaterial[];
  style: string;
  seen: boolean;
}

export class Pings {
  readonly group = new Group();
  private readonly views = new Map<number, PingView>();
  private readonly textures = new Map<string, CanvasTexture>();
  private readonly ringGeometry = new RingGeometry(0.34, 0.46, 28).rotateX(-Math.PI / 2);
  private readonly beamGeometry = new CylinderGeometry(0.022, 0.022, 1, 5, 1, true).translate(0, 0.5, 0);

  reset(): void {
    for (const v of this.views.values()) this.drop(v);
    this.views.clear();
  }

  private drop(v: PingView): void {
    this.group.remove(v.root);
    v.spriteMaterial.dispose();
    for (const m of v.materials) m.dispose();
  }

  private texture(kind: PingMarkKind, hollow: boolean): CanvasTexture {
    const key = `${kind}:${hollow ? 1 : 0}`;
    let t = this.textures.get(key);
    if (!t) this.textures.set(key, (t = icon(kind, hollow)));
    return t;
  }

  private create(ping: PingMark): PingView {
    const color = COLOR[ping.kind];
    const root = new Group();
    const spriteMaterial = new SpriteMaterial({
      map: this.texture(ping.kind, ping.lastKnown), transparent: true, depthTest: false, depthWrite: false,
      sizeAttenuation: false, fog: false,
    });
    const sprite = new Sprite(spriteMaterial);
    sprite.renderOrder = 50;
    sprite.center.set(0.5, 0);
    const ringMaterial = new MeshBasicMaterial({
      color, transparent: true, depthWrite: false, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -3,
      polygonOffsetUnits: -6,
    });
    const beamMaterial = new MeshBasicMaterial({ color, transparent: true, depthWrite: false, blending: AdditiveBlending });
    const ring = new Mesh(this.ringGeometry, ringMaterial);
    const beam = new Mesh(this.beamGeometry, beamMaterial);
    root.add(sprite, ring, beam);
    this.group.add(root);
    return { root, sprite, spriteMaterial, ring, beam, materials: [ringMaterial, beamMaterial], style: `${ping.kind}:${ping.lastKnown}`, seen: true };
  }

  update(ctx: FrameContext): void {
    const { sim, simTime, time, camera } = ctx;
    // Reduced motion holds the pop and the pulsing ring still; reduced flashing also stops the flicker.
    const still = ctx.settings.access.reducedMotion;
    const steady = still || ctx.settings.access.reducedFlash;
    for (const v of this.views.values()) v.seen = false;
    for (const ping of sim.pings) {
      if (ping.squad !== ctx.viewerSquad || simTime >= ping.until) continue;
      let v = this.views.get(ping.id);
      if (!v) {
        v = this.create(ping);
        this.views.set(ping.id, v);
      }
      v.seen = true;
      const style = `${ping.kind}:${ping.lastKnown}`;
      if (v.style !== style) {
        v.style = style;
        v.spriteMaterial.map = this.texture(ping.kind, ping.lastKnown);
      }
      v.root.position.set(ping.pos.x, ping.pos.y, ping.pos.z);
      const age = Math.max(0, simTime - ping.born);
      const fade = Math.min(1, (ping.until - simTime) / 0.8) * (ping.lastKnown ? 0.65 : 1);
      const pop = still ? 1 : 1 + Math.max(0, 1 - age / 0.22) * 0.8;
      const distance = camera.position.distanceTo(v.root.position);
      // Icons hover above the spot; fixed screen size, lifted a little more when close.
      const lift = ping.kind === 'enemy' || ping.kind === 'ally' || ping.kind === 'revive' ? 2.15 : 1.15;
      v.sprite.position.y = lift;
      const size = 0.055 * pop;
      v.sprite.scale.set(size, size, 1);
      v.spriteMaterial.opacity = fade * (distance < 2.5 ? 0.45 : 1);
      const pulse = still ? 0.35 : (age * 1.1) % 1;
      const ringSize = ping.lastKnown ? 1 : 0.8 + pulse * 0.7;
      v.ring.scale.set(ringSize, 1, ringSize);
      v.ring.position.y = 0.04;
      v.ring.visible = ping.kind !== 'ally';
      v.materials[0]!.opacity = fade * (ping.lastKnown ? 0.6 : 1 - pulse * 0.6);
      v.beam.scale.y = lift - 0.08;
      v.materials[1]!.opacity = fade * (0.55 + (steady ? 0 : Math.sin(time * 6) * 0.12));
      v.beam.visible = !ping.lastKnown;
    }
    for (const [id, v] of this.views) {
      if (v.seen) continue;
      this.drop(v);
      this.views.delete(id);
    }
  }

  dispose(): void {
    this.reset();
    for (const t of this.textures.values()) t.dispose();
    this.textures.clear();
    this.ringGeometry.dispose();
    this.beamGeometry.dispose();
  }
}
