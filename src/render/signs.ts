/** Map markers as floating, readable in-world signs that turn to face the camera. */
import {
  CanvasTexture, DoubleSide, Group, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace,
} from 'three';
import type { PerspectiveCamera } from 'three';
import type { MapDef, Marker } from '../world/map';

const LINE_HEIGHT = 0.24;
const PX_PER_LINE = 64;

/** Wrap on explicit newlines, then at about 26 characters. */
function lines(text: string): string[] {
  const clean = text.replace(/\{(\w+)\}/g, (_, k: string) => k.toUpperCase());
  const out: string[] = [];
  for (const raw of clean.split('\n')) {
    let line = '';
    for (const word of raw.split(/\s+/)) {
      if (line && line.length + word.length + 1 > 26) {
        out.push(line);
        line = word;
      } else line = line ? `${line} ${word}` : word;
    }
    if (line) out.push(line);
  }
  return out.length ? out : [''];
}

function signTexture(marker: Marker, anisotropy: number): { texture: CanvasTexture; w: number; h: number } {
  const rows = lines(marker.text);
  const canvas = document.createElement('canvas');
  const measure = canvas.getContext('2d')!;
  const font = (i: number) => `${i === 0 ? 700 : 500} ${i === 0 ? 40 : 34}px system-ui, "Segoe UI", sans-serif`;
  let widest = 120;
  rows.forEach((r, i) => {
    measure.font = font(i);
    widest = Math.max(widest, measure.measureText(r).width);
  });
  const w = Math.ceil(widest + 72);
  const h = rows.length * PX_PER_LINE + 28;
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d')!;
  const accent = marker.color ?? '#38e0c0';
  g.fillStyle = 'rgba(16,30,52,0.9)';
  g.beginPath();
  g.roundRect(3, 3, w - 6, h - 6, 14);
  g.fill();
  g.strokeStyle = 'rgba(232,226,214,0.55)';
  g.lineWidth = 2;
  g.stroke();
  g.fillStyle = accent;
  g.fillRect(14, 14, 7, h - 28);
  g.textBaseline = 'middle';
  g.textAlign = 'center';
  rows.forEach((r, i) => {
    g.font = font(i);
    g.fillStyle = i === 0 ? '#ffffff' : '#cfdbe8';
    g.fillText(r, w / 2 + 8, 14 + PX_PER_LINE * i + PX_PER_LINE / 2 + 1);
  });
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = anisotropy;
  return { texture, w: (w / PX_PER_LINE) * LINE_HEIGHT, h: (h / PX_PER_LINE) * LINE_HEIGHT };
}

interface Sign {
  root: Group;
  materials: MeshBasicMaterial[];
}

export interface SignView {
  group: Group;
  update(camera: PerspectiveCamera): void;
  dispose(): void;
}

export function createSigns(map: MapDef, anisotropy: number): SignView {
  const group = new Group();
  const signs: Sign[] = [];
  const geometries: PlaneGeometry[] = [];
  const textures: CanvasTexture[] = [];
  const diamond = new PlaneGeometry(0.11, 0.11);
  const stem = new PlaneGeometry(0.018, 0.34);
  geometries.push(diamond, stem);
  for (const marker of map.markers) {
    const { texture, w, h } = signTexture(marker, anisotropy);
    textures.push(texture);
    const board = new PlaneGeometry(w, h);
    geometries.push(board);
    const face = new MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, side: DoubleSide });
    const accent = new MeshBasicMaterial({ color: marker.color ?? '#38e0c0', transparent: true, depthWrite: false, side: DoubleSide });
    const root = new Group();
    root.position.set(marker.pos.x, marker.pos.y, marker.pos.z);
    const plate = new Mesh(board, face);
    plate.position.y = h / 2 + 0.12;
    const tip = new Mesh(diamond, accent);
    tip.rotation.z = Math.PI / 4;
    tip.position.y = -0.24;
    const pole = new Mesh(stem, accent);
    pole.position.y = -0.04;
    root.add(plate, tip, pole);
    for (const m of root.children) m.renderOrder = 3;
    group.add(root);
    signs.push({ root, materials: [face, accent] });
  }
  return {
    group,
    update(camera) {
      for (const s of signs) {
        const dx = camera.position.x - s.root.position.x;
        const dz = camera.position.z - s.root.position.z;
        const dist = Math.hypot(dx, dz, camera.position.y - s.root.position.y);
        const fade = Math.min(1, Math.max(0, (46 - dist) / 12)) * Math.min(1, Math.max(0.15, (dist - 0.6) / 1.6));
        s.root.visible = fade > 0.02;
        if (!s.root.visible) continue;
        s.root.rotation.y = Math.atan2(dx, dz);
        const scale = Math.min(2.1, Math.max(1, Math.sqrt(dist / 7)));
        s.root.scale.set(scale, scale, scale);
        for (const m of s.materials) m.opacity = fade;
      }
    },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const t of textures) t.dispose();
      for (const s of signs) for (const m of s.materials) m.dispose();
    },
  };
}
